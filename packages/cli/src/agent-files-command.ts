/**
 * `markforge agentify <project> --llm`: a project's own files into the files an AI coding agent reads.
 *
 * On the website a person settles every line. Here nobody is asked, so a line that could do harm,
 * that readers of the document do not see, or that the project itself contradicts is held back and
 * listed instead of written. `--include-held` writes those too.
 */
import { mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { applyReview, checkProposed, chooseFiles, compileRules, filesToSend, needsDecision, prepareProject, serializeManifest, startWith, type Dropped, type ListedFile, type ProjectFile, type Rule } from "@markforge/agentify";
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
  written: string[];
  models: { find: string; review: string };
  exit: number;
}

export async function runAgentFiles(options: { inputs: string[]; flags: AgentFilesFlags; cwd: string; session: LlmSession; log: (message: string) => void }): Promise<AgentFilesResult> {
  const { flags, cwd, session, log } = options;
  const { files, tree } = await readProject(options.inputs, cwd, log);
  const project = prepareProject(files, tree);
  if (project.files.length === 0) throw new Error(`markforge: nothing in ${options.inputs.map(printable).join(", ")} says how to work on this project. Add its README, its contributing guide or its settings files.`);
  for (const r of project.removed) log(`  left out before sending: ${r.what} in ${r.path}, line ${r.line}`);

  const sent = filesToSend(project);
  const caller = agentCaller(session);
  const already = project.facts.map((f) => f.text);
  const found = await findRules(caller, { files: sent, already });
  // What was found already stands when the second look fails.
  const missed = await findMissed(caller, { files: sent, already, found: found.rules.map((r) => r.text) }).catch(() => ({ rules: [] }));
  const { rules, dropped } = checkProposed(project, [...found.rules, ...missed.rules]);
  const review = await reviewRules(caller, { files: sent, statements: rules.map((r) => r.text), writer: found.model });
  const { rules: settled, needless } = applyReview(rules, review);

  const held = flags.includeHeld === true ? [] : settled.filter(needsDecision);
  const chosen = startWith(settled);
  const kept = settled.filter((r) => chosen.has(r.id) || (flags.includeHeld === true && needsDecision(r)));
  const more = settled.filter((r) => !kept.includes(r) && !held.includes(r));

  const targets = (flags.targets ?? "agents-md,claude-md").split(",").map((t) => t.trim()).filter((t) => t !== "");
  const result = compileRules(kept, {
    registry: loadRegistry(registryFor(cwd, flags.registry)),
    targets,
    files: project.files,
    ...(flags.budget !== undefined ? { budgetOverride: Number(flags.budget) } : {}),
  });

  const written: string[] = [];
  if (!flags.dryRun && result.passed) {
    const outDir = resolve(cwd, flags.outDir ?? ".");
    const manifest = resolve(cwd, flags.manifest ?? ".markforge/provenance.json");
    // Without a record of an earlier run, a file that is there was written by a person.
    const theirs = existsSync(manifest) ? [] : result.results.flatMap((r) => r.files).filter((f) => existsSync(resolve(outDir, f.path)));
    if (theirs.length > 0) {
      throw new Error(`markforge: ${theirs.map((f) => f.path).join(" and ")} already exist${theirs.length === 1 ? "s" : ""}, and MarkForge did not write ${theirs.length === 1 ? "it" : "them"}. Nothing was changed. Use --out-dir to write to another folder, or --dry-run to only see the lines.`);
    }
    const put = async (path: string, text: string): Promise<void> => {
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, text, "utf8");
      written.push(relative(cwd, path).replace(/\\/g, "/"));
    };
    for (const file of result.results.flatMap((r) => r.files)) await put(resolve(outDir, file.path), file.content);
    await put(manifest, serializeManifest(result.manifest));
  }

  const models = { find: found.model, review: review.model };
  report({ kept, held, more, needless, dropped, written, models }, log);
  return { rules: kept, held, more, needless, dropped, written, models, exit: result.passed ? ExitCode.SUCCESS : ExitCode.TRACEABILITY };
}

function report(r: { kept: Rule[]; held: Rule[]; more: Rule[]; needless: Rule[]; dropped: Dropped[]; written: string[]; models: { find: string; review: string } }, log: (message: string) => void): void {
  const place = (rule: Rule): string => (rule.sources[0] ? `${rule.sources[0].path}:${rule.sources[0].line}` : "");
  log(`\n${r.kept.length} lines, found by ${r.models.find} and checked by ${r.models.review || "the project's own files"}`);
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

async function walk(root: string, folder: string, out: ListedFile[], ignores: Map<string, string>): Promise<void> {
  for (const entry of (await readdir(join(root, folder), { withFileTypes: true })).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const path = folder === "" ? entry.name : `${folder}/${entry.name}`;
    // Links are not followed: they can lead out of the project, or in circles.
    if (entry.isDirectory()) {
      if (!/^(?:\.git|node_modules)$/.test(entry.name)) await walk(root, path, out, ignores);
    } else if (entry.isFile() && out.length < MOST_FILES) {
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
