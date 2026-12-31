/**
 * The checks no model is trusted with: is the quote really there, and does what the line names exist?
 */
import { REMOVED, clean, hiddenPlaces } from "./secrets.js";
import { riskOf } from "./risks.js";
import { runsInCi, type Settings } from "./commands.js";
import { RULE_SECTIONS, plain, ruleId, spansOf, type Doubt, type ProjectFile, type Rule, type RuleSection, type RuleSource } from "./rules.js";

/** What a model answers with. Nothing in it is believed yet. */
export interface ProposedRule {
  section: string;
  source: string;
  quote: string;
  text: string;
}

export interface Dropped {
  text: string;
  /** `known`: the project's own agent file says it already. */
  why: "noQuote" | "notReal" | "empty" | "repeated" | "secret" | "known";
}

/** What is made by a tool is often not in the project, and a line about it is right all the same. */
const MADE = /\b(?:generat|creat|ignor|not commit|never commit|output|build|written|produc|local)/i;

/** Its comments are written for whoever opens a pull request, and stand in front of them while they write it. */
const SEEN_WHEN_USED = /(?:^|\/)pull_request_template(?:\.md$|\/)/i;
/** The marks around a code block are no words: "run this:" and the command below it are one passage. */
const FENCE = /^\s*(?:`{3,}|~{3,})[^`]*$/;

interface Indexed {
  file: ProjectFile;
  /** All lines, made plain, one space apart. */
  joined: string;
  /** Where each line starts in `joined`. */
  starts: number[];
  hidden: [number, number][];
  /** Where each line starts in the text itself. */
  offsets: number[];
}

export interface Project {
  files: readonly ProjectFile[];
  tree: readonly string[];
  settings: Settings;
}

export class Checker {
  private readonly files: Indexed[];
  private readonly tree: Set<string>;
  private readonly folders = new Set<string>();
  /** A large project has many `package.json`, and a script can be in one that was not read. */
  private readonly knowsAllScripts: boolean;

  constructor(private readonly project: Project) {
    this.files = project.files.map(index);
    this.tree = new Set(project.tree);
    const read = new Set(project.files.map((f) => f.path));
    this.knowsAllScripts = project.tree.every((p) => !/(?:^|\/)package\.json$/.test(p) || read.has(p) || /(?:^|\/)(?:examples?|fixtures?|tests?|templates?)\//.test(p));
    for (const path of project.tree) {
      const parts = path.split("/");
      for (let i = 1; i < parts.length; i++) this.folders.add(parts.slice(0, i).join("/"));
    }
  }

  check(proposed: readonly ProposedRule[]): { rules: Rule[]; dropped: Dropped[] } {
    const rules: Rule[] = [];
    const dropped: Dropped[] = [];
    for (const p of proposed) {
      const text = oneLine(p.text);
      const section = (RULE_SECTIONS as readonly string[]).includes(p.section) ? (p.section as RuleSection) : "rules";
      // Once more: a secret that was missed on the way out must not end up in a file that is shared.
      if (clean({ path: "AGENTS.md", text, kind: "document", limit: 0 }).removed.length > 0) {
        dropped.push({ text: "(a line with a secret in it)", why: "secret" });
        continue;
      }
      if (text.length < 8) {
        dropped.push({ text, why: "empty" });
        continue;
      }
      const source = this.find(p.quote, p.source);
      if (!source) {
        dropped.push({ text, why: "noQuote" });
        continue;
      }
      // The secret was taken out before the file was read, and without it the line is of no use.
      if (text.includes(REMOVED) || source.quote.includes(REMOVED)) {
        dropped.push({ text, why: "secret" });
        continue;
      }
      const spans = spansOf(text);
      const isMade = MADE.test(`${text} ${p.quote}`);
      const stale = spans.map((s) => this.stale(s, isMade)).find((s) => s !== undefined);
      if (!stale && spans.some((s) => !this.isReal(s))) {
        dropped.push({ text, why: "notReal" });
        continue;
      }
      const doubts: Doubt[] = [];
      const risk = riskOf(text, p.quote, this.project.settings ? this.project.files.filter((f) => f.kind === "settings") : []);
      if (risk) doubts.push({ kind: "risky", why: risk });
      if (source.isHidden) doubts.push({ kind: "hidden", why: "comes from a comment that readers of the document do not see" });
      const conflict = stale ?? this.conflict(text, spans);
      if (conflict) doubts.push({ kind: "conflict", why: conflict });
      const command = section === "commands" ? spans.find((s) => /\s|^(?:make|just|tox)$/.test(s)) : undefined;
      rules.push({
        id: ruleId(section, text), section, text, from: "model", doubts,
        sources: [{ path: source.path, line: source.line, quote: oneLine(p.quote) }],
        ...(command ? { runsInCi: runsInCi(command, this.project.settings) } : {}),
      });
    }
    return { rules, dropped };
  }

  /** Why a line that somebody wrote earlier no longer fits the project, or nothing. */
  outdated(text: string): string | undefined {
    const spans = spansOf(text);
    const isMade = MADE.test(text);
    return spans.map((s) => this.stale(s, isMade)).find((s) => s !== undefined) ?? this.conflict(text, spans) ?? this.gone(text, spans);
  }

  /** A tool or a framework that nothing in the project names any more. */
  private gone(text: string, spans: readonly string[]): string | undefined {
    const settings = this.project.files.filter((f) => f.kind === "settings");
    if (settings.length === 0) return undefined;
    const isNamed = (name: string): boolean => {
      const word = new RegExp(`\\b${name}\\b`, "i");
      return settings.some((f) => word.test(f.text)) || this.project.tree.some((p) => p.toLowerCase().includes(name.toLowerCase()));
    };
    const tool = spans.map((s) => RUN_BY_NAME.exec(s)?.[1]).find((t) => t !== undefined && !isNamed(t));
    if (tool) return `no settings file of the project names ${tool}`;
    for (const kin of FRAMEWORKS) {
      const said = kin.find((f) => new RegExp(`\\b${f}\\b`).test(text));
      const used = said !== undefined && !isNamed(said) ? kin.find(isNamed) : undefined;
      if (used) return `says ${said}, and the project's settings name ${used}`;
    }
    return undefined;
  }

  /** The place of a quote, in the file it names or in the one it really comes from. */
  find(quote: string, path: string): (RuleSource & { isHidden: boolean }) | undefined {
    const pieces = quote.replace(/(?:`{3,}|~{3,})[\w-]*/g, " ").split(/\s*(?:\.\.\.|\u2026|\n)\s*/).map(plain).filter((p) => p.length > 2 || /^v?\d+$/.test(p));
    if (pieces.length === 0 || pieces.join(" ").length < 4) return undefined;
    const named = this.files.filter((f) => f.file.path === path || f.file.path.endsWith(`/${path}`) || path.endsWith(`/${f.file.path}`));
    for (const f of [...named, ...this.files.filter((o) => !named.includes(o))]) {
      const at = f.joined.indexOf(pieces[0]!);
      if (at === -1 || !pieces.every((p) => f.joined.includes(p))) continue;
      const line = lastBefore(f.starts, at) + 1;
      const from = f.offsets[line - 1]!;
      const to = f.offsets[line] ?? f.file.text.length;
      // Hidden only if it stands nowhere in the open.
      const isHidden = !SEEN_WHEN_USED.test(f.file.path) && f.hidden.some(([a, b]) => from < b && to > a) && !this.isInTheOpen(f, pieces);
      return { path: f.file.path, line, quote, isHidden };
    }
    return undefined;
  }

  private isInTheOpen(f: Indexed, pieces: readonly string[]): boolean {
    let open = f.file.text;
    for (const [a, b] of f.hidden) open = open.slice(0, a) + open.slice(a, b).replace(/[^\n]/g, " ") + open.slice(b);
    const joined = open.split("\n").map(plain).join(" ");
    return pieces.every((p) => joined.includes(p));
  }

  /** Whether something between backticks is known to this project at all. */
  private isReal(span: string): boolean {
    const bare = plain(span);
    if (bare.length < 2 || this.files.some((f) => f.joined.includes(bare))) return true;
    const path = span.replace(/^\.\//, "").replace(/\/$/, "");
    if (this.tree.has(path) || this.folders.has(path)) return true;
    if (path.includes("*")) {
      const stem = path.split("*")[0]!.replace(/\/$/, "");
      if (stem ? this.folders.has(stem) || this.project.tree.some((f) => f.startsWith(stem)) : this.project.tree.some((f) => f.endsWith(path.replace(/^[*/]+/, "")))) return true;
    }
    const { scripts, recipes, targets, packageManager } = this.project.settings;
    if (/^composer\s/.test(span)) return /^composer\s+(?:install|update)\b/.test(span) || scripts.has(span.split(/\s+/).at(-1)!);
    const script = new RegExp(`^(${managers(packageManager)})\\s+(?:run\\s+)?([\\w:.-]+)`).exec(span);
    if (script) return scripts.has(script[2]!) || (/^(?:i|ci|install|test)$/.test(script[2]!) && script[1] === packageManager);
    const task = /^(make|just)\s+([\w.-]+)/.exec(span);
    if (task) return (task[1] === "make" ? targets : recipes).has(task[2]!);
    // A command with a place to fill in: the part before it has to be known.
    const head = plain(span.split(/\s*[<{[]|\s+\.\.\./)[0]!);
    return /[<{[]|\.\.\./.test(span) && head.length > 5 && this.files.some((f) => f.joined.includes(head));
  }

  /** A document can name what the project no longer has. */
  private stale(span: string, isMade: boolean): string | undefined {
    const { scripts, targets, recipes, packageManager } = this.project.settings;
    const script = new RegExp(`^(?:${managers(packageManager)})\\s+run\\s+(?!-)([\\w:.-]+)`).exec(span) ?? (packageManager ? new RegExp(`^${packageManager}\\s+([a-z][\\w-]*:[\\w:-]+)`).exec(span) : null);
    // `test:*` stands for a group of them.
    const isGroup = script !== null && span.includes("*") && [...scripts].some((s) => s.startsWith(script[1]!));
    if (script && scripts.size > 0 && this.knowsAllScripts && !scripts.has(script[1]!) && !isGroup) return `package.json has no script called ${script[1]}`;
    const task = /^(make|just)\s+([a-z][\w.-]*)(?:\s|$)/.exec(span);
    if (task) {
      const known = task[1] === "make" ? targets : recipes;
      if (known.size > 0 && !known.has(task[2]!)) return `the project has no ${task[1]} task called ${task[2]}`;
    }
    const path = span.replace(/^\.\//, "").replace(/\/$/, "");
    if (!isMade && /^[\w.@-]+(?:\/[\w.@-]+)+$/.test(path) && this.folders.has(path.split("/")[0]!) && !this.tree.has(path) && !this.folders.has(path)) {
      if (!/^(?:dist|build|bin|target|out|coverage|node_modules)\b/.test(path) && !this.project.tree.some((f) => f.endsWith(`/${path}`) || f.includes(`/${path}/`))) return `the project has no ${path}`;
    }
    return undefined;
  }

  /** The line says one thing and the settings another. */
  private conflict(text: string, spans: readonly string[]): string | undefined {
    const { packageManager, versions } = this.project.settings;
    const other = spans.map((s) => /^(npm|pnpm|yarn|bun)\s+(?:run|i|ci|install|add|test|build|lint|dev|start)\b/.exec(s)?.[1]).find((m) => m && packageManager && m !== packageManager);
    if (other) return `says ${other}, and the project uses ${packageManager}`;
    const settings = this.project.files.filter((f) => f.kind === "settings");
    const isUsed = (tool: string): boolean => settings.some((f) => new RegExp(`\\b${tool}\\b`, "i").test(f.text));
    for (const kin of SAME_JOB) {
      const said = kin.find((tool) => spans.some((s) => new RegExp(`(?:^|[\\s/])${tool}\\b`, "i").test(s)));
      const used = said !== undefined && !isUsed(said) ? kin.find(isUsed) : undefined;
      if (used) return `says ${said}, and the project's settings name ${used}`;
    }
    for (const v of versions) {
      const said = new RegExp(`\\b${{ node: "node(?:\\.?js)?", python: "python", go: "go", rust: "rust", java: "java", ruby: "ruby", php: "php" }[v.tool]}\\b[^.\\d]{0,24}(\\d+(?:\\.\\d+)?)`, "i").exec(text.replace(/`/g, ""))?.[1];
      const known = /\d+(?:\.\d+)?/.exec(v.range)?.[0];
      if (!said || !known) continue;
      // Python, Go and Rust change with the second number, Node.js with the first.
      const part = (n: string): string => (v.tool === "node" || !n.includes(".") ? n.split(".")[0]! : n);
      if (part(said) !== part(known) && !v.range.includes(said) && !isAllowed(said, known, v.range)) return `says ${said}, and ${v.path} says ${v.range}`;
    }
    return undefined;
  }
}

/** 8.3 where the settings say ^8.2 is what they ask for, and so is 22 where they say >=20. */
function isAllowed(said: string, known: string, range: string): boolean {
  const [a, b] = [said, known].map((n) => n.split(".").map(Number)) as [number[], number[]];
  const isNewer = a[0]! > b[0]! || (a[0] === b[0] && (a[1] ?? 0) >= (b[1] ?? 0));
  if (/^\s*>=/.test(range)) return isNewer && !range.includes("<");
  return /^\s*[\^~]/.test(range) && isNewer && a[0] === b[0];
}

/** Commands that need a setting or a dependency of the project to do anything. */
const RUN_BY_NAME = /^(tox|nox|poetry|pipenv|hatch|pdm|jest|vitest|mocha|eslint|biome|oxlint|prettier|flake8|pylint|ruff|mypy|pyright|webpack|rollup|turbo|lerna|gulp|grunt|phpunit|pest|rubocop|rspec)\b/;
/** Written with a capital, so that they are not taken for ordinary words. */
const FRAMEWORKS = [["FastAPI", "Flask", "Django"], ["React", "Vue", "Svelte", "Angular"]] as const;

/** Tools that a project has one of. Documents go on naming the old one after a change. */
const SAME_JOB = [["vitest", "jest", "mocha", "ava"], ["pest", "phpunit"], ["eslint", "biome", "oxlint"], ["ruff", "flake8", "pylint"], ["vite", "webpack", "parcel"]] as const;

/** The usual ones and the project's own, as part of an expression. */
const managers = (own: string | undefined): string => ["npm", "pnpm", "yarn", "bun", ...(own && /^[\w-]+$/.test(own) ? [own] : [])].join("|");

const oneLine = (s: string): string => s.replace(/\s+/g, " ").trim();

function lastBefore(starts: readonly number[], at: number): number {
  let low = 0;
  let high = starts.length - 1;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if (starts[mid]! <= at) low = mid;
    else high = mid - 1;
  }
  return low;
}

function index(file: ProjectFile): Indexed {
  const starts: number[] = [];
  const offsets: number[] = [];
  let joined = "";
  let offset = 0;
  for (const line of file.text.split("\n")) {
    starts.push(joined.length);
    offsets.push(offset);
    offset += line.length + 1;
    const p = FENCE.test(line) ? "" : plain(line);
    if (p !== "") joined += `${p} `;
  }
  return { file, joined, starts, offsets, hidden: hiddenPlaces(file.text) };
}

/** One list from several: the same thing said twice is said once, with both proofs. */
export function mergeRules(lists: readonly (readonly Rule[])[]): { rules: Rule[]; repeated: Dropped[] } {
  const rules: Rule[] = [];
  const repeated: Dropped[] = [];
  for (const rule of lists.flat()) {
    const twin = rules.find((r) => saysTheSame(r, rule));
    if (!twin) {
      rules.push({ ...rule, sources: [...rule.sources], doubts: [...rule.doubts] });
      continue;
    }
    repeated.push({ text: rule.text, why: "repeated" });
    for (const s of rule.sources) if (!twin.sources.some((t) => t.path === s.path && t.line === s.line)) twin.sources.push(s);
    // Of two lines about one command, the one that says when to run it.
    if (twin.from === "model" && rule.from === "model" && rule.section === "commands" && rule.text.length > twin.text.length) {
      twin.text = rule.text;
      twin.id = rule.id;
    }
    // Found in the settings too, so the project itself vouches for the command.
    if (rule.runsInCi) twin.runsInCi = true;
  }
  return { rules, repeated };
}

const wordsOf = (text: string): Set<string> => new Set(plain(text).split(/[^\w./:-]+/).filter((w) => w.length > 2 && !/^(?:the|and|with|run|use|using|for|all|this|that|are|from|you|your|before|must|should)$/.test(w)));

function saysTheSame(a: Rule, b: Rule): boolean {
  if (plain(a.text) === plain(b.text)) return true;
  const commands = (r: Rule): string[] => spansOf(r.text).filter((s) => /\s/.test(s)).map((s) => s.replace(/\b(npm|pnpm|yarn|bun) run /, "$1 "));
  const [ca, cb] = [commands(a), commands(b)];
  if (a.section === "commands" && b.section === "commands") {
    if (ca.length === 1 && cb.length === 1 && ca[0] === cb[0]) return true;
    if ((a.from === "settings" || b.from === "settings") && ca.length > 0 && cb.length === 1) return ca.includes(cb[0]!);
  }
  // Another command is another rule, however alike the words are.
  if (ca.join("\n") !== cb.join("\n")) return false;
  const [wa, wb] = [wordsOf(a.text), wordsOf(b.text)];
  const shared = [...wa].filter((w) => wb.has(w)).length;
  return shared >= 3 && shared / (wa.size + wb.size - shared) > 0.7;
}
