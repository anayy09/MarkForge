/**
 * `markforge agentify <project> --llm`: a project's own files into the files an AI coding agent reads.
 *
 * On the website a person settles every line. Here nobody is asked, so a line that could do harm,
 * that readers of the document do not see, or that the project itself contradicts is held back and
 * listed instead of written. `--include-held` writes those too.
 */
import { mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import { applyReview, checkProposed, chooseFiles, compileRules, filesToSend, prepareProject, serializeManifest, type Dropped, type ListedFile, type ProjectFile, type Rule } from "@markforge/agentify";
import { loadRegistry } from "@markforge/agentify/registry-node";
import { ExitCode, convert, formatFromPath } from "@markforge/core";
import { printable } from "@markforge/core/node";
import { findRules, reviewRules, type LlmSession } from "@markforge/llm";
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
  const found = await findRules(session, { files: sent, already: project.facts.map((f) => f.text) });
  const { rules, dropped } = checkProposed(project, found.rules);
  const review = await reviewRules(session, { files: sent, statements: rules.map((r) => r.text), writer: found.model });
  const { rules: settled, needless } = applyReview(rules, review);

  const isHeld = (r: Rule): boolean => flags.includeHeld !== true && r.doubts.some((d) => d.kind !== "meaning");
  const held = settled.filter(isHeld);
  const kept = settled.filter((r) => !isHeld(r));

  const targets = (flags.targets ?? "agents-md,claude-md").split(",").map((t) => t.trim()).filter((t) => t !== "");
  const result = compileRules(kept, {
    registry: loadRegistry(resolve(cwd, flags.registry ?? "targets")),
    targets,
    files: project.files,
    ...(flags.budget !== undefined ? { budgetOverride: Number(flags.budget) } : {}),
  });

  const written: string[] = [];
  if (!flags.dryRun && result.passed) {
    const outDir = resolve(cwd, flags.outDir ?? ".");
    const put = async (path: string, text: string): Promise<void> => {
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, text, "utf8");
      written.push(relative(cwd, path).replace(/\\/g, "/"));
    };
    for (const file of result.results.flatMap((r) => r.files)) await put(resolve(outDir, file.path), file.content);
    await put(resolve(cwd, flags.manifest ?? ".markforge/provenance.json"), serializeManifest(result.manifest));
  }

  const models = { find: found.model, review: review.model };
  report({ kept, held, needless, dropped, written, models }, log);
  return { rules: kept, held, needless, dropped, written, models, exit: result.passed ? ExitCode.SUCCESS : ExitCode.TRACEABILITY };
}

function report(r: { kept: Rule[]; held: Rule[]; needless: Rule[]; dropped: Dropped[]; written: string[]; models: { find: string; review: string } }, log: (message: string) => void): void {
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
  const lost = r.dropped.filter((d) => d.why === "noQuote" || d.why === "notReal").length;
  log(`\nLeft out: ${r.needless.length} that an agent does not need, ${lost} that the files do not bear out.`);
  for (const path of r.written) log(`  wrote ${path}`);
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
