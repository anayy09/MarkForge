/**
 * Agent files that are already there.
 *
 * What a person wrote stays, letter by letter. New lines go under the heading they belong to, and a
 * line that no longer fits the project is pointed out and never changed here.
 */
import type { Checker } from "./check.js";
import { plain, spansOf, type ProjectFile, type Rule, type RuleSection } from "./rules.js";

/** One line of an agent file and why it may no longer be true. */
export interface Outdated {
  path: string;
  /** Counted from 1. */
  line: number;
  text: string;
  why: string;
  /** What the source says instead, where that can be told. */
  now?: string;
}

/** Where each line came from, to notice later that the source has changed. Kept beside the files. */
export interface RuleRecord {
  version: 1;
  /** The quote is empty for a command or a version, which is compared with what the settings say today. */
  rules: { file: string; text: string; source: string; quote: string }[];
}

export const RECORD_PATH = ".markforge/agent-rules.json";

/** Not in a hidden folder: those belong to one tool. */
const OWN = /^(?:[^./][^/]*\/)*(?:AGENTS|CLAUDE)\.md$/;
export const isAgentFile = (path: string): boolean => OWN.test(path);
export const folderOf = (path: string): string => path.split("/").slice(0, -1).join("/");
export const inFolder = (folder: string, name: string): string => (folder === "" ? name : `${folder}/${name}`);

/** A `CLAUDE.md` that only leads to the other file has nothing of its own to keep. */
export const isPointer = (text: string): boolean => /^\s*@(?:\.\/)?AGENTS\.md\s*$/.test(text);
const leadsToAgents = (text: string): boolean => /^\s*@(?:\.\/)?AGENTS\.md\b/m.test(text);

const HEADINGS: Record<RuleSection, RegExp> = {
  commands: /\bcommands?\b|^(?:build|run|scripts|development|how to (?:build|run))\b/i,
  layout: /\b(?:layout|structure|architecture)\b/i,
  rules: /\brules?\b|^(?:(?:important|key|general|project)\s+)?(?:guidelines|constraints)\b|^(?:do not|don'?ts?|never)\b/i,
  testing: /\btest(?:s|ing)?\b/i,
  style: /\b(?:style|conventions?|formatting|naming)\b/i,
  environment: /\b(?:environment|set-?up|requirements|prerequisites|install(?:ation)?)\b/i,
  pullRequests: /\b(?:pull requests?|prs?|commits?|contributing|git|before (?:you )?(?:commit|push))\b/i,
  readFirst: /^(?:read|further|references?|docs|documentation|more)\b/i,
};
export const TITLES: Record<RuleSection, string> = { commands: "Commands", layout: "Layout", rules: "Rules", testing: "Testing", style: "Code style", environment: "Environment", pullRequests: "Pull requests", readFirst: "Read first" };

interface Line {
  text: string;
  isCode: boolean;
  heading?: { level: number; title: string };
}

function linesOf(text: string): Line[] {
  let fence: string | undefined;
  return text.split("\n").map((raw) => {
    const line = raw.replace(/\r$/, "");
    const mark = /^\s*(```+|~~~+)/.exec(line)?.[1];
    if (mark && (fence === undefined || (mark[0] === fence[0] && mark.length >= fence.length))) {
      fence = fence === undefined ? mark : undefined;
      return { text: line, isCode: true };
    }
    if (fence !== undefined) return { text: line, isCode: true };
    const heading = /^(#{1,6})\s+(.*?)\s*#*$/.exec(line);
    return { text: line, isCode: false, ...(heading ? { heading: { level: heading[1]!.length, title: plain(heading[2]!) } } : {}) };
  });
}

/** Adds the rules to a file, and says which lines are new. Everything else keeps its place and its bytes. */
export function addRules(existing: string, rules: readonly Rule[], without: ReadonlySet<number> = new Set()): { text: string; added: number[] } {
  const end = existing.includes("\r\n") ? "\r\n" : "\n";
  const lines = linesOf(existing);
  const raw = existing.split("\n");
  /** New lines by the line they follow, from 0; -1 for the end of the file. */
  const after = new Map<number, string[]>();
  const taken = new Set<number>();
  for (const section of Object.keys(TITLES) as RuleSection[]) {
    const mine = rules.filter((r) => r.section === section).map((r) => `- ${r.text}`);
    if (mine.length === 0) continue;
    const at = lines.findIndex((l, i) => l.heading !== undefined && l.heading.level > 1 && !taken.has(i) && HEADINGS[section].test(l.heading.title));
    if (at === -1) {
      after.set(-1, [...(after.get(-1) ?? []), "", `## ${TITLES[section]}`, "", ...mine]);
      continue;
    }
    taken.add(at);
    let last = at;
    for (let i = at + 1; i < lines.length && !lines[i]!.heading; i++) if (lines[i]!.text.trim() !== "") last = i;
    // Under a list the new lines carry it on. Under anything else they need room.
    const isList = last > at && !lines[last]!.isCode && /^\s*(?:[-*+]|\d+[.)])\s|^\s{2,}\S/.test(lines[last]!.text);
    const mark = /^\s*([-*+])\s/.exec(lines.slice(at + 1, last + 1).findLast((l) => !l.isCode && /^[-*+]\s/.test(l.text))?.text ?? "")?.[1] ?? "-";
    after.set(last, isList ? mine.map((l) => l.replace(/^-/, mark)) : ["", ...mine]);
  }

  const out: string[] = [];
  const added: number[] = [];
  const put = (extra: readonly string[] | undefined): void => {
    // The last line of a file often ends without a line end.
    if (extra?.length && end === "\r\n" && out.length > 0 && !out.at(-1)!.endsWith("\r")) out[out.length - 1] += "\r";
    for (const l of extra ?? []) {
      out.push(l + (end === "\r\n" ? "\r" : ""));
      if (l !== "") added.push(out.length);
    }
  };
  const tail = after.get(-1);
  const last = raw.findLastIndex((l) => l.trim() !== "");
  raw.forEach((l, i) => {
    if (!without.has(i + 1)) out.push(l);
    put(after.get(i));
    if (i === last) put(tail);
  });
  if (last === -1) put(tail?.slice(1));
  // The last line of a file without a line end at its end would carry a stray mark.
  const text = out.join("\n").replace(/\r$/, "");
  return { text: added.length > 0 && !text.endsWith("\n") ? text + end : text, added };
}

/** The words that carry a sentence. */
const wordsOf = (text: string): Set<string> => new Set(plain(text).split(/[^\p{L}\p{N}./:@-]+/u).map((w) => w.replace(/[.:]+$/, "")).filter((w) => w.length > 2 && !SMALL.has(w)));
const SMALL = new Set("the and for with that this you your are not use run all any must should never always from into when before after has have can will its the per via only also them they but".split(" "));

function likeness(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let shared = 0;
  for (const w of a) if (b.has(w)) shared++;
  return shared / Math.min(a.size, b.size);
}

/** Whether a file says this already, in the same command or in nearly the same words. */
export function saidIn(texts: readonly string[]): (rule: Rule) => boolean {
  const whole = texts.map((t) => ` ${plain(t)} `).join("\n");
  const lines = texts.flatMap((t) => linesOf(t).filter((l) => !l.isCode && !l.heading && l.text.trim() !== "").map((l) => ({ words: wordsOf(l.text), spans: new Set(spansOf(l.text).map(plain)) })));
  return (rule) => {
    if (rule.section === "commands") {
      const command = spansOf(rule.text).find((s) => /\s/.test(s));
      if (command) return new RegExp(`(?:^|[^\\w-])${plain(command).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w:-])`).test(whole);
    }
    const mine = wordsOf(rule.text);
    const named = spansOf(rule.text).map(plain);
    // "Straight to `main`" and "directly to `main`" differ in one word of three, and name the same thing.
    const enough = (l: { words: ReadonlySet<string>; spans: ReadonlySet<string> }): number => (named.length > 0 && named.every((s) => l.spans.has(s)) ? 0.65 : 0.75);
    return mine.size > 1 && lines.some((l) => l.words.size >= Math.min(3, mine.size) && likeness(mine, l.words) >= enough(l) && l.words.size <= mine.size * 4);
  };
}

/** The lines of an agent file that the project no longer bears out. */
export function outdatedIn(file: ProjectFile, checker: Checker, project: { files: readonly ProjectFile[]; tree: readonly string[]; facts: readonly Rule[] }, record?: RuleRecord): Outdated[] {
  const settled = new Set(project.facts.flatMap((f) => spansOf(f.text)));
  const known = new Map((record?.rules ?? []).filter((r) => r.file === file.path).map((r) => [plain(r.text), r]));
  return linesOf(file.text).flatMap((l, i): Outdated[] => {
    const text = l.text.trim();
    if (text === "" || l.heading || /^(?:```|~~~|@|#|\/\/|<!--)/.test(text)) return [];
    const found = (why: string, now?: string): Outdated[] => [{ path: file.path, line: i + 1, text, why, ...(now ? { now } : {}) }];
    const wrong = checker.outdated(l.isCode ? `\`${text.replace(/^\$\s+/, "").replace(/\s+#.*$/, "")}\`` : text);
    if (wrong) return found(wrong);
    const from = known.get(plain(text));
    if (from?.quote === "") {
      if (spansOf(from.text).every((s) => settled.has(s))) return [];
      const start = from.text.split("`")[0]!;
      return found(`came from ${from.source}, which no longer says it`, project.facts.find((f) => f.text.startsWith(start))?.text);
    }
    if (!from || checker.find(from.quote, from.source)) return [];
    const source = project.files.find((f) => f.path === from.source);
    // There, and not read this time, because it is large or was taken off the list.
    if (!source && project.tree.includes(from.source)) return [];
    if (!source) return found(`came from ${from.source}, which is not there any more`);
    const old = wordsOf(from.quote);
    const [nearest] = source.text.split("\n").map((line) => ({ line: line.trim(), like: likeness(old, wordsOf(line)) })).filter((x) => x.like >= 0.5 && x.line.length < 400).sort((a, b) => b.like - a.like);
    return found(`came from ${from.source}, which no longer says it`, nearest?.line);
  });
}

export function recordOf(files: readonly { path: string; rules: readonly Rule[] }[], earlier?: RuleRecord): RuleRecord {
  const rules = files.flatMap(({ path, rules: mine }) => mine.flatMap((r) => (r.sources[0] ? [{ file: path, text: r.text, source: r.sources[0].path, quote: r.from === "settings" ? "" : r.sources[0].quote }] : [])));
  const have = new Set(rules.map((r) => `${r.file}\n${plain(r.text)}`));
  const all = [...(earlier?.rules ?? []).filter((r) => !have.has(`${r.file}\n${plain(r.text)}`)), ...rules];
  return { version: 1, rules: all.sort((a, b) => (a.file === b.file ? 0 : a.file < b.file ? -1 : 1)) };
}

/** The reason as a sentence. */
export const reasonOf = ({ why }: Pick<Outdated, "why">): string => (/^(?:says|came)\b/.test(why) ? `It ${why}.` : `${/^\S*\.\w/.test(why) ? why : why.charAt(0).toUpperCase() + why.slice(1)}.`);

/** Anyone can edit the record, so nothing in it is trusted to have the right shape. */
export function readRecord(text: string): RuleRecord | undefined {
  try {
    const raw = JSON.parse(text) as Partial<RuleRecord> | null;
    if (raw?.version !== 1 || !Array.isArray(raw.rules)) return undefined;
    return { version: 1, rules: raw.rules.filter((r) => (["file", "text", "source", "quote"] as const).every((k) => typeof (r as Record<string, unknown> | null)?.[k] === "string")) };
    // degradation: caller-diagnoses. Without a record the lines are still compared with the project.
  } catch {
    return undefined;
  }
}

export interface MadeFile {
  path: string;
  content: string;
  /** Lines that were not there before, counted from 1. Absent for a file that is new as a whole. */
  added?: number[];
}

/**
 * The two files of one folder. Rules that a person wrote in `CLAUDE.md` alone move to `AGENTS.md`,
 * where every tool finds them, and `CLAUDE.md` leads there.
 */
export function filesOf(folder: string, rules: readonly Rule[], existing: readonly ProjectFile[], write: (rules: readonly Rule[]) => string, without: ReadonlyMap<string, ReadonlySet<number>> = new Map()): MadeFile[] {
  const [agentsPath, claudePath] = [inFolder(folder, "AGENTS.md"), inFolder(folder, "CLAUDE.md")];
  const agents = existing.find((f) => f.path === agentsPath);
  const claude = existing.find((f) => f.path === claudePath);
  const own = claude && !isPointer(claude.text) ? claude : undefined;
  const extended = (f: ProjectFile, path: string): MadeFile => {
    const { text, added } = addRules(f.text, rules, without.get(f.path));
    return { path, content: text, added };
  };
  // One can be a link to the other, and then both have to stay the same.
  if (agents && own && agents.text === own.text) return [extended(agents, agentsPath), extended(agents, claudePath)];
  if (agents) {
    const made = [extended(agents, agentsPath)];
    if (!claude) made.push({ path: claudePath, content: "@AGENTS.md\n" });
    else if (own && !leadsToAgents(own.text)) {
      const kept = addRules(own.text, [], without.get(own.path)).text;
      made.push({ path: claudePath, content: `@AGENTS.md\n\n${kept}`, added: [1] });
    } else if (own && without.get(own.path)?.size) made.push({ path: claudePath, content: addRules(own.text, [], without.get(own.path)).text, added: [] });
    return made;
  }
  if (own) return [extended(own, agentsPath), { path: claudePath, content: "@AGENTS.md\n" }];
  if (rules.length === 0) return [];
  const intro = folder === "" ? "" : "These rules are for this folder. The AGENTS.md at the top of the project applies here too.\n\n";
  return [{ path: agentsPath, content: intro + write(rules) }, { path: claudePath, content: "@AGENTS.md\n" }];
}
