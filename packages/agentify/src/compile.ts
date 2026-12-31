/**
 * The pipeline — SPEC §10's seven stages, in order, with the gate between assembly and
 * emission where §10.6 puts it.
 *
 * Ingest happens *before* this function: the caller hands over parsed IR documents, because
 * §10.1 says ingest is "every source document → IR via the adapters of §3. No separate
 * ingestion path", and importing the adapters here would give this package a second one.
 *
 * The LLM is optional and injected, never imported (`AgentifyAssist`). Same reason
 * `@markforge/core` does it that way: ADR-0015 wants this to run in a browser, and ADR-0009's
 * "the conversion path cannot reach a model" is only enforceable if there is no import to
 * enforce against. With no assist supplied this is `--no-llm`, which is the default, and
 * every stage below still runs.
 */
import { DiagnosticBag, DiagnosticCode, sha256Hex, type Diagnostic } from "@markforge/ir";
import { applyModelOpinion, classifyByRules } from "./classify.js";
import { extractUnits, type SourceDocument } from "./extract.js";
import { deduplicate, type Adjudicator, type DedupResult, type Embedder } from "./dedup.js";
import { detectConflicts, type ConflictReport } from "./conflicts.js";
import { planBudget, type BudgetPlan } from "./budget.js";
import { assemble, pointerTo, type EmittedFile } from "./assemble.js";
import { dropUnsupported, verify, type UnsupportedSentence, type VerificationResult } from "./verify.js";
import { buildManifest, type ProvenanceManifest } from "./emit.js";
import { counterDescription, type Registry, type TargetProfile } from "./targets.js";
import { makeUnit, type ContextUnit, type DocumentRole, type UnitCategory, type UnitSource } from "./units.js";
import { filesOf, folderOf, inFolder, recordOf, type MadeFile, type RuleRecord } from "./project/existing.js";
import type { ProjectFile, Rule, RuleSection, RuleSource } from "./project/rules.js";
import type { PreparedProject } from "./project/settle.js";

const AGENTIFY = { kind: "rule" as const, name: "@markforge/agentify", version: "0.1.0" };

/** Optional model-backed help. Every field absent is `--no-llm`. */
export interface AgentifyAssist {
  /** SPEC §10.4 — shortlists units that may restate one fact. */
  embed?: Embedder;
  /** SPEC §10.4 — decides a shortlisted pair. Cosine alone cannot (ADR-0020). */
  adjudicate?: Adjudicator;
  /** SPEC §10.2 — may adjust the rule-based role, never replace it. */
  classifyRole?: (input: {
    path: string;
    role: DocumentRole;
    candidates: DocumentRole[];
    excerpt: string;
  }) => Promise<{ role: DocumentRole; rationale: string } | undefined>;
  /** SPEC §10.3 — the prose categories the rules cannot reach. */
  extraUnits?: (input: { source: SourceDocument; existing: ContextUnit[] }) => Promise<ContextUnit[]>;
}

export interface CompileOptions {
  registry: Registry;
  targets: string[];
  traceabilityRequired?: number;
  dedupeThreshold?: number;
  /**
   * Allow a merge CORPUS §2.14.1 would veto. Default is to enforce the predicate.
   *
   * Only `scripts/check-merge-predicate.mjs` sets this, and only because its question is a
   * counterfactual: what would the output lose if these two merged? See `DedupOptions`.
   */
  enforceMergePredicate?: boolean;
  conflicts?: "report" | "failOnConflict";
  /** `--budget`, overriding every target's primary budget. */
  budgetOverride?: number;
  /** Whether CLAUDE.md only points to AGENTS.md when both are asked for. Default true. */
  pointer?: boolean;
  /** How far a model opinion must beat the prior to win (SPEC §10.2). */
  roleMargin?: number;
  assist?: AgentifyAssist;
  /** A previous manifest, for §10.8 incremental regeneration. */
  previous?: ProvenanceManifest;
}

export interface TargetResult {
  target: string;
  profile: TargetProfile;
  files: EmittedFile[];
  plan: BudgetPlan;
  verification: VerificationResult;
}

export interface CompileResult {
  units: ContextUnit[];
  results: TargetResult[];
  conflicts: ConflictReport;
  manifest: ProvenanceManifest;
  diagnostics: Diagnostic[];
  drops: UnsupportedSentence[];
  /**
   * What merged, not just how many.
   *
   * A count tells you deduplication happened; it cannot tell you whether the right thing
   * merged, and §10.4's precision arm needs to ask exactly that. Reporting only the number
   * is how a stage that deletes data ends up ungraded in the direction that matters.
   */
  merges: DedupResult["merges"];
  /** True only when every target passed its gate. Drives exit 5. */
  passed: boolean;
  report: RunReport;
}

export interface RunReport {
  sources: { path: string; role: string; decidedBy: string; units: number; reused: boolean }[];
  merges: number;
  conflicts: number;
  targets: {
    id: string;
    tier: string;
    files: { path: string; tokens: number; sections: { heading: string; units: number; tokens: number }[] }[];
    tokenCounter: string;
    traceability: number;
    dropped: number;
    overflowed: number;
  }[];
}

export async function compile(
  sources: SourceDocument[],
  options: CompileOptions,
): Promise<CompileResult> {
  const diagnostics = new DiagnosticBag(AGENTIFY);
  const threshold = options.dedupeThreshold ?? 0.72;
  const roleMargin = options.roleMargin ?? 0.15;

  // --- §10.2 Classify, and §10.3 Extract.
  const perSource: RunReport["sources"] = [];
  const sourceRecords: { path: string; contentHash: string; role: string }[] = [];
  let units: ContextUnit[] = [];

  for (const source of sources) {
    const contentHash = source.document.contentHash ?? "";
    const prior = classifyByRules(source.document, source.path);

    // §10.8: a source whose bytes are unchanged does not need reclassifying or
    // re-extracting. Reported rather than silent, so a run that reused half its work says
    // so — a cache that is invisible is a cache nobody can debug.
    const previousSource = options.previous?.sources.find((s) => s.path === source.path);
    const reused = previousSource !== undefined && previousSource.contentHash === contentHash;
    if (reused) {
      diagnostics.info(
        DiagnosticCode.AGENTIFY_SOURCE_UNCHANGED,
        `agentify: ${source.path} is unchanged since the last run (${contentHash.slice(0, 12)}), ` +
          `so its ${previousSource.units} unit(s) were reused rather than re-extracted.`,
      );
    }

    let classification = prior;
    if (options.assist?.classifyRole) {
      const opinion = await options.assist.classifyRole({
        path: source.path,
        role: prior.role,
        candidates: prior.distribution.map((d) => d.role),
        excerpt: source.sourceText.slice(0, 2000),
      });
      classification = applyModelOpinion(prior, opinion, roleMargin);
      if (classification.modelChoice && classification.modelChoice !== prior.role) {
        diagnostics.info(
          DiagnosticCode.AGENTIFY_ROLE_LLM_DISAGREED,
          `agentify: the classifier proposed "${classification.modelChoice}" for ${source.path} ` +
            `where the rules scored "${prior.role}" highest; the ` +
            `${classification.decidedBy === "model" ? "model's choice was accepted (it was within " +
              `the ${roleMargin} margin)` : "rules stand (outside the margin)"}. ` +
            `Rationale: ${classification.modelRationale ?? "(none given)"}`,
        );
      }
    }
    if (classification.margin < 0.1) {
      diagnostics.info(
        DiagnosticCode.AGENTIFY_ROLE_UNCERTAIN,
        `agentify: ${source.path} classified as "${classification.role}" by a margin of only ` +
          `${classification.margin.toFixed(3)}. Runner-up: ` +
          `${classification.distribution[1]?.role ?? "(none)"}.`,
      );
    }

    const resolved: SourceDocument = { ...source, role: classification.role };
    const found = extractUnits(resolved, diagnostics);
    if (options.assist?.extraUnits) {
      found.push(...(await options.assist.extraUnits({ source: resolved, existing: found })));
    }
    units.push(...found);

    perSource.push({
      path: source.path,
      role: classification.role,
      decidedBy: classification.decidedBy,
      units: found.length,
      reused,
    });
    sourceRecords.push({ path: source.path, contentHash, role: classification.role });
  }

  // --- §10.4 Deduplicate, then detect conflicts.
  const deduped = await deduplicate(
    units,
    {
      threshold,
      ...(options.assist?.embed ? { embed: options.assist.embed } : {}),
      ...(options.assist?.adjudicate ? { adjudicate: options.assist.adjudicate } : {}),
      // Forwarded so a counterfactual measurement can reach it. See `DedupOptions`.
      ...(options.enforceMergePredicate === false ? { enforcePredicate: false } : {}),
    },
    diagnostics,
  );
  units = deduped.units;

  const conflicts = detectConflicts(units, diagnostics);
  if (options.conflicts === "failOnConflict" && conflicts.conflicts.length > 0) {
    diagnostics.error(
      DiagnosticCode.AGENTIFY_CONFLICT,
      `agentify: ${conflicts.conflicts.length} unresolved conflict(s) and ` +
        `agentify.conflicts is "failOnConflict".`,
    );
  }

  return write({ units, sources: sourceRecords, conflicts, merges: deduped.merges, perSource, diagnostics }, options);
}

/** The files, from units that are settled. */
function write(
  input: {
    units: ContextUnit[];
    sources: { path: string; contentHash: string; role: string }[];
    conflicts: ConflictReport;
    merges: DedupResult["merges"];
    perSource: RunReport["sources"];
    diagnostics: DiagnosticBag;
  },
  options: CompileOptions,
): CompileResult {
  const { units, sources: sourceRecords, conflicts, merges, perSource, diagnostics } = input;

  // --- §10.5 Budget and assemble, §10.6 Verify, per target.
  const results: TargetResult[] = [];
  const drops: UnsupportedSentence[] = [];
  const reportTargets: RunReport["targets"] = [];

  for (const targetId of options.targets) {
    const profile = options.registry.get(targetId);
    const plan = planBudget(
      units,
      profile,
      diagnostics,
      options.budgetOverride !== undefined ? { primaryTokens: options.budgetOverride } : {},
    );
    let files = assemble({ profile, plan, units });

    const required = options.traceabilityRequired ?? profile.traceability?.required ?? 1;
    let verification = verify(files, profile, units, required, diagnostics);

    // §10.6: unsupported content is dropped and logged, then the gate is applied to what
    // would actually be written. Both halves matter — dropping without the log would be a
    // silent pass, and the log without dropping would emit content the gate rejected.
    if (verification.unsupported.length > 0) {
      drops.push(...verification.unsupported);
      files = files.map((file) => {
        const per = verification.files.find((f) => f.path === file.path);
        return per ? dropUnsupported(file, per) : file;
      });
      verification = verify(files, profile, units, required, diagnostics);
    }

    // Claude Code reads AGENTS.md only through CLAUDE.md, or when there is none. One line keeps the
    // two from saying different things later.
    if (targetId === "claude-md" && options.targets.includes("agents-md") && options.pointer !== false) files = [pointerTo("AGENTS.md", files, profile)];

    results.push({ target: targetId, profile, files, plan, verification });
    reportTargets.push({
      id: targetId,
      tier: profile.tier ?? "stub",
      files: files.map((f) => ({
        path: f.path,
        tokens: f.tokens,
        sections: f.sections.map((s) => ({ heading: s.heading, units: s.units, tokens: s.tokens })),
      })),
      tokenCounter: counterDescription(profile),
      traceability: verification.traceability,
      dropped: plan.dropped.length,
      overflowed: plan.secondary.length,
    });
  }

  const manifest = buildManifest({
    files: results.flatMap((r) => r.files.map((file) => ({ file, target: r.target }))),
    units,
    sources: sourceRecords,
    conflicts: conflicts.conflicts,
  });

  const passed =
    results.every((r) => r.verification.passed) &&
    !(options.conflicts === "failOnConflict" && conflicts.conflicts.length > 0);

  return {
    units,
    results,
    conflicts,
    manifest,
    diagnostics: diagnostics.all(),
    drops,
    merges,
    passed,
    report: {
      sources: perSource,
      merges: merges.length,
      conflicts: conflicts.conflicts.length,
      targets: reportTargets,
    },
  };
}

/**
 * The files, from rules a person has settled (`project/`). Nothing is extracted, merged or judged
 * here: that is done. What is written still goes through the gate, and the manifest still says
 * where every line comes from.
 */
export function compileRules(rules: readonly Rule[], options: Pick<CompileOptions, "registry" | "targets" | "budgetOverride"> & { files?: readonly ProjectFile[] }): CompileResult {
  const units = rules.map((rule, rank): ContextUnit => ({
    ...makeUnit({
      category: UNIT_OF[rule.section], text: rule.text, documentRole: "unknown", authority: 1, confidence: 1, source: sourceOf(rule.sources[0]),
      producedBy: { kind: "rule", name: `agentify/${rule.from}`, version: "0.1.0" },
    }),
    sources: rule.sources.length > 0 ? rule.sources.map(sourceOf) : [sourceOf(undefined)],
    rank,
  }));
  const paths = [...new Set(units.flatMap((u) => u.sources.map((s) => s.path)))];
  return write(
    {
      units, merges: [], perSource: [], diagnostics: new DiagnosticBag(AGENTIFY),
      sources: paths.map((path) => ({ path, contentHash: sha256Hex(options.files?.find((f) => f.path === path)?.text ?? ""), role: "unknown" })),
      conflicts: detectConflicts([], new DiagnosticBag(AGENTIFY)),
    },
    options,
  );
}

/**
 * All agent files of a project: what is there, with the new rules in it, and a pair for each folder
 * that has rules of its own. `without` names lines of the files that are there which a person took out.
 */
export function writeProject(
  rules: readonly Rule[],
  project: Pick<PreparedProject, "files" | "existing">,
  options: Pick<CompileOptions, "registry" | "budgetOverride"> & { without?: ReadonlyMap<string, ReadonlySet<number>>; record?: RuleRecord },
): { files: MadeFile[]; record: RuleRecord; passed: boolean } {
  let passed = true;
  const write = (mine: readonly Rule[]): string => {
    const made = compileRules(mine, { registry: options.registry, targets: ["agents-md"], files: project.files, ...(options.budgetOverride !== undefined ? { budgetOverride: options.budgetOverride } : {}) });
    passed &&= made.passed;
    return made.results[0]?.files[0]?.content ?? "";
  };
  const folders = [...new Set(["", ...rules.map((r) => r.folder ?? ""), ...project.existing.map((f) => folderOf(f.path))])].sort();
  const pairs = folders.map((folder) => ({ folder, rules: rules.filter((r) => (r.folder ?? "") === folder) }));
  const before = new Map(project.existing.map((f) => [f.path, f.text]));
  return {
    // A file that would be the same is no file to write.
    files: pairs.flatMap((p) => filesOf(p.folder, p.rules, project.existing, write, options.without)).filter((f) => before.get(f.path) !== f.content),
    record: recordOf(pairs.map((p) => ({ path: inFolder(p.folder, "AGENTS.md"), rules: p.rules })), options.record),
    passed,
  };
}

const UNIT_OF: Record<RuleSection, UnitCategory> = {
  commands: "task", layout: "layout", rules: "rule", testing: "testing", style: "style", environment: "setup", pullRequests: "pullRequest", readFirst: "reading",
};

/** A line a person wrote names them as its source. */
const sourceOf = (s: RuleSource | undefined): UnitSource =>
  s
    ? { sourceId: `s_${sha256Hex(s.path).slice(0, 16)}` as UnitSource["sourceId"], nodeIds: [], locator: { kind: "markdown", line: s.line } as UnitSource["locator"], order: s.line, path: s.path, quote: s.quote }
    : { sourceId: "s_person" as UnitSource["sourceId"], nodeIds: [], locator: { kind: "text" } as UnitSource["locator"], order: 0, path: "(written by a person)" };
