/**
 * The agent files feature in a browser: reading a project, checking what a model said, and writing
 * the files. The model is asked elsewhere, by whoever holds the key.
 */
import { applyReview, checkProposed, chooseFiles, compileRules, filesToSend, needsDecision, prepareProject, registryFromProfiles, startWith, type ChosenFile, type Dropped, type FileChoice, type ListedFile, type PreparedProject, type ProposedRule, type Review, type Rule, type TargetProfile } from "@markforge/agentify";
import { finishConversion, formatFromPath, parse } from "@markforge/core";
import type { MarkForgeDocument } from "@markforge/ir";

export interface AgentSource extends ChosenFile {
  bytes: Uint8Array;
  /** Set for a file the server read, such as a PDF. */
  document?: MarkForgeDocument;
}

export interface AgentProject {
  project: PreparedProject;
  /** What would be sent, and nothing else. */
  sent: { path: string; text: string; kind: ChosenFile["kind"] }[];
  /** Files that could not be read, and why. */
  unread: { path: string; reason: string }[];
}

export interface AgentRules {
  rules: Rule[];
  needless: Rule[];
  dropped: Dropped[];
  /** Ids of the lines to start with. */
  start: string[];
  /** Ids of the lines a person has to decide about. */
  decide: string[];
}

export const chooseAgentFiles = (files: readonly ListedFile[], ignores: ReadonlyMap<string, string>): FileChoice => chooseFiles(files, ignores);

const OFFICE = /\.(?:docx|html?|pdf|pptx|xlsx)$/i;

export async function readAgentProject(sources: readonly AgentSource[], tree: readonly string[]): Promise<AgentProject> {
  const files: { path: string; kind: ChosenFile["kind"]; limit: number; text: string }[] = [];
  const unread: AgentProject["unread"] = [];
  for (const { bytes, document, ...file } of sources) {
    try {
      files.push({ ...file, text: await textOf(file.path, bytes, document) });
      // degradation: caller-diagnoses. The page names the file, and the others still count.
    } catch (e) {
      unread.push({ path: file.path, reason: e instanceof Error ? e.message : String(e) });
    }
  }
  const project = prepareProject(files, tree);
  return { project, sent: filesToSend(project), unread };
}

/** A Word file or a web page as the Markdown this project makes of it. */
async function textOf(path: string, bytes: Uint8Array, document?: MarkForgeDocument): Promise<string> {
  const from = OFFICE.test(path) ? formatFromPath(path) : undefined;
  if (!from) return new TextDecoder().decode(bytes);
  const read = document ? { document, diagnostics: [] } : await parse(bytes, from, path);
  const { bytes: markdown } = await finishConversion(read.document, Array.isArray(read.diagnostics) ? read.diagnostics : read.diagnostics.all(), { to: "md", path });
  return new TextDecoder().decode(markdown);
}

/** `review` is absent when no second model was asked. */
export function settleAgentRules(project: PreparedProject, proposed: readonly ProposedRule[], review?: Review): AgentRules {
  const { rules: found, dropped } = checkProposed(project, proposed);
  const { rules, needless } = review ? applyReview(found, review) : { rules: found, needless: [] };
  return { rules, needless, dropped, start: [...startWith(rules)], decide: rules.filter(needsDecision).map((r) => r.id) };
}

export function writeAgentFiles(rules: readonly Rule[], options: { profiles: readonly TargetProfile[]; project?: PreparedProject }): { path: string; content: string }[] {
  const { results, passed } = compileRules(rules, { registry: registryFromProfiles(options.profiles), targets: ["agents-md", "claude-md"], ...(options.project ? { files: options.project.files } : {}) });
  if (!passed) throw new Error("A line could not be traced to where it came from, so nothing was written.");
  return results.flatMap((r) => r.files.map(({ path, content }) => ({ path, content })));
}
