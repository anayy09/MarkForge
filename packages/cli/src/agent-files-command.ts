/**
 * `markforge agentify <project> --llm`: a project's own files into the files an AI coding agent reads.
 *
 * On the website a person settles every line. Here nobody is asked, so a line that could do harm,
 * that readers of the document do not see, or that the project itself contradicts is held back and
 * listed instead of written. `--include-held` writes those too.
 *
 * `--check` asks no model and writes nothing: it compares the agent files that are there with the project.
 */
import { lstat, mkdir, readFile, readdir, realpath, stat, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { Checker, RECORD_PATH, applyReview, checkProposed, chooseFiles, compileRules, filesToSend, isAgentFile, needsDecision, outdatedIn, prepareProject, readRecord, reasonOf, roomIn, serializeManifest, startWith, writeProject, type Dropped, type ListedFile, type Outdated, type PreparedProject, type ProjectFile, type ProposedRule, type Review, type Rule, type RuleRecord } from "@markforge/agentify";
import { loadRegistry } from "@markforge/agentify/registry-node";
import { ExitCode, convert, formatFromPath } from "@markforge/core";
import { printable } from "@markforge/core/node";
import { agentCaller, findMissed, findRules, reviewRules, type LlmSession } from "@markforge/llm";
import { nodePdfReader } from "./pdf-reader.js";

export interface AgentFilesFlags {
  targets?: string;
  registry?: string;
  outDir?: string;
  manifest?: string;
  budget?: string;
  dryRun?: boolean;
  includeHeld?: boolean;
  settingsOnly?: boolean;
}

export interface AgentFilesResult {
  rules: Rule[];
  /** Found, and not written, because a person has to look first. */
  held: Rule[];
  /** True, and left out so that the file stays short. */
  more: Rule[];
  /** Nothing an agent needs to be told. */
  needless: Rule[];
  dropped: Dropped[];
  /** Lines of the files that are there which no longer fit the project. They are left as they are. */
  outdated: Outdated[];
  written: string[];
  models: { find: string; review: string };
  exit: number;
}

export async function runAgentFiles(options: { inputs: string[]; flags: AgentFilesFlags; cwd: string; session?: LlmSession; log: (message: string) => void }): Promise<AgentFilesResult> {
  const { flags, cwd, session, log } = options;
  const { files, tree } = await readProject(options.inputs, cwd, log);
  const project = prepareProject(files, tree);
  if (project.files.length === 0) throw new Error(`markforge: nothing in ${options.inputs.map(printable).join(", ")} says how to work on this project. Add its README, its contributing guide or its settings files.`);
  for (const r of project.removed) log(`  left out before sending: ${r.what} in ${r.path}, line ${r.line}`);

  const root = await rootOf(options.inputs, cwd);
  const record = await recordIn(root);
  const { proposed, models, review } = session && flags.settingsOnly !== true ? await askModels(project, session) : { proposed: [], models: { find: "", review: "" }, review: undefined };
  const { rules, dropped } = checkProposed(project, proposed);
  const { rules: settled, needless } = applyReview(rules, review ? await review(rules) : { verdicts: [], clashes: [] });

  const held = flags.includeHeld === true ? [] : settled.filter(needsDecision);
  const chosen = startWith(settled, roomIn(project));
  const kept = settled.filter((r) => chosen.has(r.id) || (flags.includeHeld === true && needsDecision(r)));
  const more = settled.filter((r) => !kept.includes(r) && !held.includes(r));

  const registry = loadRegistry(registryFor(cwd, flags.registry));
  const targets = (flags.targets ?? "agents-md,claude-md").split(",").map((t) => t.trim()).filter((t) => t !== "");
  const budget = flags.budget !== undefined ? { budgetOverride: Number(flags.budget) } : {};
  const made = writeProject(kept, project, { registry, ...budget, ...(record ? { record } : {}) });
  // The files of single tools, for whoever asks for them by name. They are always written as a whole.
  const rest = targets.filter((t) => t !== "agents-md" && t !== "claude-md");
  const others = rest.length > 0 ? compileRules(kept, { registry, targets: rest, files: project.files, ...budget }) : undefined;
  const passed = made.passed && (others?.passed ?? true);

  const outDir = resolve(cwd, flags.outDir ?? ".");
  const isWanted = (path: string): boolean => (path.endsWith("CLAUDE.md") ? targets.includes("claude-md") : targets.includes("agents-md"));
  const written: string[] = [];
  if (!flags.dryRun && passed) {
    const put = async (path: string, text: string): Promise<void> => {
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, text, "utf8");
      written.push(relative(cwd, path).replace(/\\/g, "/"));
    };
    const wanted = made.files.filter((f) => isWanted(f.path)).map((f) => ({ ...f, full: resolve(outDir, f.path) }));
    // Joined with what was read, and with nothing else: another folder can hold a file that was not.
    const read = new Set(outDir === root ? project.existing.map((f) => resolve(root, f.path)) : []);
    for (const f of wanted) {
      if (!read.has(f.full) && (await readFile(f.full, "utf8").catch(() => "")).trim() !== "") throw new Error(`markforge: ${printable(relative(cwd, f.full))} is there already and is not part of this project. Nothing was changed. Use --out-dir to write to another folder.`);
    }
    for (const f of wanted) {
      // One file under two names is written once.
      if (!(await lstat(f.full).catch(() => undefined))?.isSymbolicLink()) await put(f.full, f.content);
    }
    for (const file of others?.results.flatMap((r) => r.files) ?? []) {
      const path = resolve(outDir, file.path);
      if (existsSync(path)) log(`  ${file.path} is there already, and was left as it is`);
      else await put(path, file.content);
    }
    if (flags.manifest !== undefined) await put(resolve(cwd, flags.manifest), serializeManifest(compileRules(kept, { registry, targets: ["agents-md"], files: project.files }).manifest));
    await put(resolve(outDir, RECORD_PATH), `${JSON.stringify(made.record, null, 2)}\n`);
  }

  const outdated = outdatedOf(project, record);
  report({ kept, held, more, needless, dropped, outdated, written, models }, log);
  return { rules: kept, held, more, needless, dropped, outdated, written, models, exit: passed ? ExitCode.SUCCESS : ExitCode.TRACEABILITY };
}

async function askModels(project: PreparedProject, session: LlmSession): Promise<{ proposed: ProposedRule[]; models: AgentFilesResult["models"]; review: (rules: readonly Rule[]) => Promise<Review> }> {
  const sent = filesToSend(project);
  const caller = agentCaller(session);
  const already = project.facts.map((f) => f.text);
  const found = await findRules(caller, { files: sent, already });
  // What was found already stands when the second look fails.
  const missed = await findMissed(caller, { files: sent, already, found: found.rules.map((r) => r.text) }).catch(() => ({ rules: [] }));
  const models = { find: found.model, review: "" };
  return {
    proposed: [...found.rules, ...missed.rules],
    models,
    review: async (rules) => {
      const review = await reviewRules(caller, { files: sent, statements: rules.map((r) => r.text), writer: found.model });
      models.review = review.model;
      return review;
    },
  };
}

/** The project's own folder. Single files are taken from where the command runs. */
async function rootOf(inputs: readonly string[], cwd: string): Promise<string> {
  const first = resolve(cwd, inputs[0] ?? ".");
  return (await stat(first).catch(() => undefined))?.isDirectory() ? first : cwd;
}

const recordIn = async (root: string): Promise<RuleRecord | undefined> => readRecord(await readFile(resolve(root, RECORD_PATH), "utf8").catch(() => ""));

function outdatedOf(project: PreparedProject, record: RuleRecord | undefined): Outdated[] {
  const checker = new Checker(project);
  return project.existing.flatMap((f) => outdatedIn(f, checker, project, record));
}

/** A note on the line itself, in a pull request. The text is somebody else's, so all that could end the note early is written as a code. */
function annotation(o: Outdated): string {
  const safe = (s: string): string => printable(s).replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
  const name = (s: string): string => safe(s).replace(/:/g, "%3A").replace(/,/g, "%2C");
  return `::warning file=${name(o.path)},line=${o.line},title=This line may be out of date::${safe(reasonOf(o))}${o.now ? ` It says now: ${safe(o.now)}` : ""}`;
}

/** Compares the agent files with the project. No model, no network, and nothing is written. */
export async function checkAgentFiles(options: { inputs: string[]; cwd: string; log: (message: string) => void }): Promise<{ checked: string[]; outdated: Outdated[]; exit: number }> {
  const { cwd, log } = options;
  const { files, tree } = await readProject(options.inputs, cwd, () => {});
  const project = prepareProject(files, tree);
  const checked = project.existing.map((f) => f.path).sort();
  if (checked.length === 0) throw new Error(`markforge: there is no AGENTS.md or CLAUDE.md in ${options.inputs.map(printable).join(", ")} to check.`);
  const outdated = outdatedOf(project, await recordIn(await rootOf(options.inputs, cwd)));
  for (const o of outdated) log(`${printable(o.path)}:${o.line}  ${printable(o.text)}\n    ${printable(reasonOf(o))}${o.now ? `\n    It says now: ${printable(o.now)}` : ""}`);
  if (process.env["GITHUB_ACTIONS"] === "true") for (const o of outdated) log(annotation(o));
  log(outdated.length === 0 ? `${checked.join(", ")}: every line that can be checked still fits the project.` : `\n${outdated.length} ${outdated.length === 1 ? "line" : "lines"} to look at. Change or remove ${outdated.length === 1 ? "it" : "them"}, or run markforge agentify again.`);
  return { checked, outdated, exit: outdated.length === 0 ? ExitCode.SUCCESS : ExitCode.OUTDATED };
}

function report(r: { kept: Rule[]; held: Rule[]; more: Rule[]; needless: Rule[]; dropped: Dropped[]; outdated: Outdated[]; written: string[]; models: { find: string; review: string } }, log: (message: string) => void): void {
  const place = (rule: Rule): string => (rule.sources[0] ? `${rule.sources[0].path}:${rule.sources[0].line}` : "");
  log(`\n${r.kept.length} new lines, found ${r.models.find ? `by ${r.models.find} and checked by ${r.models.review || "the project's own files"}` : "in the settings files"}`);
  const known = r.dropped.filter((d) => d.why === "known").length;
  if (known > 0) log(`${known} more are in your file already.`);
  if (r.outdated.length > 0) {
    log(`\nIn your file, and no longer true of the project. They were left as they are:`);
    for (const o of r.outdated) log(`  ${printable(o.path)}:${o.line}  ${printable(o.text)}\n      ${printable(reasonOf(o))}`);
  }
  if (r.held.length > 0) {
    log(`\nHeld back until you have looked (--include-held writes them):`);
    for (const rule of r.held) {
      log(`  ${rule.text}`);
      for (const d of rule.doubts) log(`      ${d.kind === "conflict" ? "" : "It "}${d.why}  (${place(rule)})`);
    }
  }
  const doubted = r.kept.filter((k) => k.doubts.length > 0);
  if (doubted.length > 0) {
    log(`\nWritten, and worth a look:`);
    for (const rule of doubted) log(`  ${rule.text}\n      ${rule.doubts.map((d) => d.why).join("; ")}  (${place(rule)})`);
  }
  if (r.more.length > 0) {
    log(`\nLeft out, because the file is long enough or no file clearly says it:`);
    for (const rule of r.more) log(`  ${rule.text}`);
  }
  const lost = r.dropped.filter((d) => d.why === "noQuote" || d.why === "notReal").length;
  log(`\nLeft out: ${r.needless.length} that an agent does not need, ${lost} that the files do not bear out.`);
  for (const path of r.written) log(`  wrote ${path}`);
}

/** The profiles of the folder this runs in, or the ones MarkForge comes with: most projects have none. */
function registryFor(cwd: string, given: string | undefined): string {
  const here = resolve(cwd, given ?? "targets");
  if (existsSync(here) || (given !== undefined && given !== "targets")) return here;
  return fileURLToPath(new URL("../../../targets", import.meta.url));
}

const OFFICE = /\.(?:docx|html?|pdf|pptx|xlsx)$/i;
/** A project with more files than this is still read. Its list of paths is not. */
const MOST_FILES = 100_000;

async function readProject(inputs: readonly string[], cwd: string, log: (message: string) => void): Promise<{ files: ProjectFile[]; tree: string[] }> {
  const files: ProjectFile[] = [];
  const tree: string[] = [];
  for (const input of inputs) {
    const root = resolve(cwd, input);
    const info = await stat(root).catch(() => undefined);
    if (!info) throw new Error(`markforge: no such file or directory: ${printable(input)}`);
    if (!info.isDirectory()) {
      const path = relative(cwd, root).replace(/\\/g, "/");
      files.push({ path, kind: "document", limit: 30_000, text: await textOf(root, path) });
      tree.push(path);
      continue;
    }
    const listed: ListedFile[] = [];
    const ignores = new Map<string, string>();
    await walk(root, "", listed, ignores);
    const choice = chooseFiles(listed, ignores);
    tree.push(...choice.tree);
    for (const c of choice.chosen) {
      try {
        files.push({ ...c, text: await textOf(join(root, c.path), c.path) });
        // degradation: caller-diagnoses. Said to the person here, and the other files still count.
      } catch (e) {
        log(`  could not read ${printable(c.path)}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    log(`Reading ${choice.chosen.length} of ${listed.length} files: ${choice.chosen.map((c) => c.path).join(", ")}`);
  }
  return { files, tree };
}

/** Whether a link ends at a file of the same project. One that leads to a private file elsewhere must not be read, let alone sent. */
async function leadsInside(root: string, path: string): Promise<boolean> {
  try {
    const [top, end] = await Promise.all([realpath(root), realpath(join(root, path))]);
    return end.startsWith(top.endsWith(sep) ? top : top + sep) && isAgentFile(relative(top, end).replace(/\\/g, "/")) && (await stat(end)).isFile();
    // degradation: caller-diagnoses. A link that leads nowhere is no file.
  } catch {
    return false;
  }
}

async function walk(root: string, folder: string, out: ListedFile[], ignores: Map<string, string>): Promise<void> {
  for (const entry of (await readdir(join(root, folder), { withFileTypes: true })).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const path = folder === "" ? entry.name : `${folder}/${entry.name}`;
    // Links are not followed: they can lead out of the project, or in circles. An agent file that is
    // a link to the other one is read, so that it is not taken for missing.
    if (entry.isDirectory()) {
      if (!/^(?:\.git|node_modules)$/.test(entry.name)) await walk(root, path, out, ignores);
    } else if ((entry.isFile() || (entry.isSymbolicLink() && isAgentFile(path) && (await leadsInside(root, path)))) && out.length < MOST_FILES) {
      if (entry.name === ".gitignore") ignores.set(folder, await readFile(join(root, path), "utf8"));
      out.push({ path, size: (await stat(join(root, path))).size });
    }
  }
}

/** A Word file, a web page or a PDF as the Markdown this project makes of it. */
async function textOf(full: string, path: string): Promise<string> {
  const bytes = new Uint8Array(await readFile(full));
  const from = OFFICE.test(path) ? formatFromPath(path) : undefined;
  if (!from) return new TextDecoder().decode(bytes);
  const { bytes: markdown } = await convert(bytes, { from, to: "md", path, assist: { readPdf: nodePdfReader } });
  return new TextDecoder().decode(markdown);
}
