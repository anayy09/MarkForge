/**
 * From files to a list of rules for a person to decide about.
 *
 * Where a model is asked, it is asked by the caller: in between, what it says is only text here.
 */
import { readSettings } from "./commands.js";
import { Checker, mergeRules, type Dropped, type Project, type ProposedRule } from "./check.js";
import { isAgentFile, isPointer, saidIn } from "./existing.js";
import { outline, packageFolders } from "./files.js";
import { clean, type Removed } from "./secrets.js";
import { plain, type ProjectFile, type Rule } from "./rules.js";

export interface PreparedProject extends Project {
  /** What the settings files say without help. */
  facts: Rule[];
  /** Agent files that are there already. No rule is taken from them: they are kept as they are. */
  existing: ProjectFile[];
  removed: Removed[];
}

/** Longer than any document someone wrote by hand. */
const MOST_READ = 400_000;

export function prepareProject(files: readonly ProjectFile[], tree: readonly string[]): PreparedProject {
  const seen = new Set<string>();
  const removed: Removed[] = [];
  const cleaned: ProjectFile[] = [];
  for (const f of files) {
    const result = clean({ ...f, text: f.text.slice(0, MOST_READ) });
    // The same document kept twice, for two versions of the documentation.
    const key = plain(result.file.text);
    if (key === "" || seen.has(key)) continue;
    seen.add(key);
    cleaned.push(result.file);
    removed.push(...result.removed);
  }
  const existing = files.filter((f) => isAgentFile(f.path) && f.text.trim() !== "").map((f) => ({ ...f }));
  const others = cleaned.filter((f) => !isAgentFile(f.path));
  const { settings, rules } = readSettings(others, tree);
  return { existing, files: others, tree: [...tree], settings, facts: rules, removed };
}

/** What a model is shown, and nothing else is. */
export function filesToSend(project: Project): { path: string; text: string; kind: ProjectFile["kind"] }[] {
  const cut = (f: ProjectFile): string => (f.text.length <= f.limit ? f.text : `${f.text.slice(0, f.text.lastIndexOf("\n", f.limit))}\n[the rest was left out]`);
  // Theirs is shown too, cleaned, so that nothing it says is proposed again.
  const theirs = ("existing" in project ? (project as PreparedProject).existing : []).filter((f) => !isPointer(f.text)).map((f) => clean(f).file);
  return [...[...theirs, ...project.files].map((f) => ({ path: f.path, text: cut(f), kind: f.kind })), { path: "(list of folders)", text: outline(project.tree), kind: "settings" }];
}

/** Checks what a model proposed and joins it with what the settings say. */
export function checkProposed(project: PreparedProject, proposed: readonly ProposedRule[]): { rules: Rule[]; dropped: Dropped[] } {
  const { rules: found, dropped } = new Checker(project).check(proposed);
  const said = found.filter((r) => r.section === "commands").map((r) => r.text).join("\n");
  // Installing, building, testing and tidying are always named. For the rest the model's line says
  // more than ours, so ours is only for what it left out.
  const isBasic = (f: Rule): boolean => /^(?:Install|Build|Run the tests|Lint|Format|Check the (?:formatting|types)|Run the static)/.test(f.text);
  const missing = project.facts.filter((f) => f.section !== "commands" || isBasic(f) || !taskWord(f.text)?.test(said));
  // What the settings say stays: the reviewer can still set the model's line aside, and then nobody says it.
  const { rules, repeated } = mergeRules([found.filter((r) => !isOnlyVersion(r, project.facts)), missing]);
  const isKnown = saidIn(project.existing.map((f) => f.text));
  const known = rules.filter(isKnown);
  const fresh = placed(rules.filter((r) => !known.includes(r)), project.tree);
  // Installing, building and testing come before the finer points.
  fresh.sort((a, b) => Number(b.section === "commands" && b.from === "settings") - Number(a.section === "commands" && a.from === "settings"));
  return { rules: fresh, dropped: [...dropped, ...repeated, ...known.map((r) => ({ text: r.text, why: "known" as const }))] };
}

/** Fewer than this are no reason for a file of their own. */
const ENOUGH_FOR_A_FOLDER = 3;

/**
 * In a project of several packages, what stands in one package's own files is about that package. It
 * goes into that folder's file, which a tool reads only when it works there.
 */
function placed(rules: readonly Rule[], tree: readonly string[]): Rule[] {
  const folders = packageFolders(tree).sort((a, b) => b.length - a.length);
  if (folders.length < 2) return [...rules];
  const homes = rules.map((r) => (r.sources.length > 0 ? folders.find((f) => r.sources.every((s) => s.path.startsWith(`${f}/`))) : undefined));
  const isWorthIt = (f: string): boolean => homes.filter((h) => h === f).length >= ENOUGH_FOR_A_FOLDER || tree.some((p) => p === `${f}/AGENTS.md` || p === `${f}/CLAUDE.md`);
  return rules.map((r, i) => (homes[i] !== undefined && isWorthIt(homes[i]) ? { ...r, folder: homes[i] } : r));
}

/** "Use Node.js 24" twice, once from each file that says so. A line that says more than that is kept. */
const isOnlyVersion = (rule: Rule, facts: readonly Rule[]): boolean =>
  rule.doubts.length === 0 &&
  facts.some((f) => {
    const tool = f.section === "environment" ? /^Use (\S+) `/.exec(f.text)?.[1]?.replace(/\.js$/, "") : undefined;
    return tool !== undefined && new RegExp(`^(?:use|requires?|needs?|install|the project (?:uses|requires|needs))\\s+${tool}(?:\\.?js)?\\s+(?:version\\s+)?[^a-z]*\\d[^a-z]*(?:x[^a-z]*)?(?:(?:or|and) (?:newer|later|higher|above|up)\\W*)?$`, "i").test(rule.text);
  });

const TASK_WORDS: readonly (readonly [RegExp, RegExp])[] = [
  [/^Install/, /\binstall|\bsync\b|\bset ?up\b/i], [/^Build/, /\bbuild|\bcompile/i], [/^Run the tests/, /\btests?\b/i], [/^Lint/, /\blint/i],
  [/^(?:Format|Check the formatting)/, /\bformat/i], [/^Check the types/, /\btype/i], [/^Run all checks/, /\ball (?:the )?checks|\bcheck\b/i], [/^Start/, /\bdev(?:elopment)?\b|\bstart/i], [/^Generate/, /\bgenerat/i],
];
const taskWord = (text: string): RegExp | undefined => TASK_WORDS.find(([own]) => own.test(text))?.[1];

/** What a second reader said about the statements it was given, in their order. */
export interface Review {
  verdicts: readonly { index: number; why: string; support: "supported" | "overstated" | "unsupported" | "contradicted"; value: "high" | "some" | "none"; danger: "none" | "possible"; harm: string }[];
  clashes: readonly { a: number; b: number; why: string }[];
}

/** Marks what the second reader doubted, and sets aside what no agent needs to be told. */
export function applyReview(rules: readonly Rule[], review: Review): { rules: Rule[]; needless: Rule[] } {
  const marked = rules.map((r) => ({ ...r, doubts: [...r.doubts] }));
  const needless = new Set<Rule>();
  for (const v of review.verdicts) {
    const rule = marked[v.index];
    // What the settings say is not a matter of opinion.
    if (!rule || rule.from !== "model") continue;
    if (v.danger === "possible" && !rule.doubts.some((d) => d.kind === "risky")) rule.doubts.push({ kind: "risky", why: v.harm || "could do harm" });
    if (v.support !== "supported") rule.doubts.push({ kind: v.support === "overstated" ? "meaning" : "unsaid", why: v.why });
    if (v.value === "none") needless.add(rule);
    else rule.isKey = v.value === "high";
  }
  for (const { a, b, why } of review.clashes) {
    for (const [one, other] of [[a, b], [b, a]] as const) {
      if (marked[one] && marked[other]) marked[one].doubts.push({ kind: "conflict", why: `does not go with "${marked[other].text}" ${why}` });
    }
  }
  return { rules: marked.filter((r) => !needless.has(r)), needless: [...needless] };
}

/**
 * Long files cost more and studies found no gain in them. Measured on 20 projects, 40 lines keep
 * nearly all that a list without an end finds, and 30 lose more than they save.
 */
const ENOUGH = 40;

/**
 * Which lines to start with. A person can change every one of these choices.
 *
 * Not the ones that need a decision first, and not what the second reader could not find in the files:
 * it says that of 2 lines in 100, and is nearly always right. Then what comes from the settings, then what an agent
 * would go wrong without, then the rest in the order they were found, until there are enough.
 */
export function startWith(rules: readonly Rule[], enough = ENOUGH): Set<string> {
  const free = rules.filter((r) => !needsDecision(r) && !r.doubts.some((d) => d.kind === "unsaid"));
  const level = (r: Rule): number => (r.from !== "model" ? 0 : r.isKey ? 1 : 2);
  const folders = [...new Set(free.map((r) => r.folder))];
  return new Set(folders.flatMap((f) => free.filter((r) => r.folder === f).sort((a, b) => level(a) - level(b)).slice(0, enough)).map((r) => r.id));
}

/** The lines that are there already count too. */
export const roomIn = (project: PreparedProject): number =>
  Math.max(10, ENOUGH - project.existing.filter((f) => !f.path.includes("/")).reduce((n, f) => n + (f.text.match(/^\s*[-*+] /gm) ?? []).length, 0));

/** A doubt about the wording is worth a look. The others are for a person to settle. */
export const needsDecision = (rule: Rule): boolean => rule.doubts.some((d) => d.kind !== "meaning" && d.kind !== "unsaid");
