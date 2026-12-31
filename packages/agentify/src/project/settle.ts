/**
 * From files to a list of rules for a person to decide about.
 *
 * Where a model is asked, it is asked by the caller: in between, what it says is only text here.
 */
import { readSettings } from "./commands.js";
import { Checker, mergeRules, type Dropped, type Project, type ProposedRule } from "./check.js";
import { outline } from "./files.js";
import { clean, type Removed } from "./secrets.js";
import { plain, type ProjectFile, type Rule } from "./rules.js";

export interface PreparedProject extends Project {
  /** What the settings files say without help. */
  facts: Rule[];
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
  const { settings, rules } = readSettings(cleaned, tree);
  return { files: cleaned, tree: [...tree], settings, facts: rules, removed };
}

/** What a model is shown, and nothing else is. */
export function filesToSend(project: Project): { path: string; text: string; kind: ProjectFile["kind"] }[] {
  const cut = (f: ProjectFile): string => (f.text.length <= f.limit ? f.text : `${f.text.slice(0, f.text.lastIndexOf("\n", f.limit))}\n[the rest was left out]`);
  return [...project.files.map((f) => ({ path: f.path, text: cut(f), kind: f.kind })), { path: "(list of folders)", text: outline(project.tree), kind: "settings" }];
}

/** Checks what a model proposed and joins it with what the settings say. */
export function checkProposed(project: PreparedProject, proposed: readonly ProposedRule[]): { rules: Rule[]; dropped: Dropped[] } {
  const { rules: found, dropped } = new Checker(project).check(proposed);
  const said = found.filter((r) => r.section === "commands").map((r) => r.text).join("\n");
  // Installing, building, testing and tidying are always named. For the rest the model's line says
  // more than ours, so ours is only for what it left out.
  const isBasic = (f: Rule): boolean => /^(?:Install|Build|Run the tests|Lint|Format|Check the (?:formatting|types)|Run the static)/.test(f.text);
  const missing = project.facts.filter((f) => f.section !== "commands" || isBasic(f) || !taskWord(f.text)?.test(said));
  const { rules, repeated } = mergeRules([found, missing.filter((f) => !isVersionSaid(f, found))]);
  // Installing, building and testing come before the finer points.
  rules.sort((a, b) => Number(b.section === "commands" && b.from === "settings") - Number(a.section === "commands" && a.from === "settings"));
  return { rules, dropped: [...dropped, ...repeated] };
}

/** "Use Node.js 24" twice, once from each file that says so. */
const isVersionSaid = (fact: Rule, found: readonly Rule[]): boolean => {
  const tool = /^Use (\S+) `/.exec(fact.text)?.[1]?.replace(/\.js$/, "");
  return tool !== undefined && fact.section === "environment" && found.some((r) => r.section === "environment" && new RegExp(`\\b${tool}\\b[^.]{0,24}\\d`, "i").test(r.text));
};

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
    if (v.support !== "supported") rule.doubts.push({ kind: "meaning", why: v.why });
    if (v.value === "none") needless.add(rule);
  }
  for (const { a, b, why } of review.clashes) {
    for (const [one, other] of [[a, b], [b, a]] as const) {
      if (marked[one] && marked[other]) marked[one].doubts.push({ kind: "conflict", why: `does not go with "${marked[other].text}" ${why}` });
    }
  }
  return { rules: marked.filter((r) => !needless.has(r)), needless: [...needless] };
}
