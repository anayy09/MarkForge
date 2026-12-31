/**
 * @markforge/browser — the browser entry point (ADR-0015, ADR-0009, SPEC §8).
 *
 * ## Why this package exists at all
 *
 * `@markforge/core` is already pure — bytes in, bytes out — so a browser could import it
 * directly and this package could be nothing. A package that exists without a stated
 * justification is one nobody can safely delete, so here is this one's: **this file is the list of what is in the browser build.**
 * The bundle's contents are a decision recorded in a module rather than whatever a
 * tree-shaker happened to keep, and `scripts/check-surface-parity.mjs` builds exactly this
 * entry point. Adding something Node-only to the browser build means editing this file,
 * which is a diff someone reviews.
 *
 * ## What "no filesystem, no ambient config" means here
 *
 * ADR-0015: "Browser entry points take bytes and an explicit config object." So there is
 * no `Host`, no path argument that could be opened, and no environment read. `path` on
 * `BrowserConvertOptions` is a **label** used for provenance and for format inference —
 * nothing in this package can open it, which is a property of the code rather than a
 * promise about how it will be called.
 *
 * ## What is deliberately absent
 *
 * - **PDF *reading* and OCR.** As of 2026-08-01 the deferred `adapters-pdf` chunk still
 *   imports `node:module`, `node:path`, and `node:zlib`, so it is not merely un-bundled here
 *   — it would not run. `convertInBrowser` refuses PDF *input* by name rather than failing
 *   somewhere internal, and the message says which.
 *
 * ## What arrived on 2026-08-02
 *
 * - **PDF *writing* is supported**, and this comment previously said `render-pdf` did not
 *   exist. It has since 2026-08-01. The renderer reaches Typst through a compiler the
 *   **caller supplies** (`BrowserConvertOptions.pdf`), so no Typst artifact enters this
 *   package's chunk and `check-browser-bundle.mjs`'s heavy-artifact probe stays satisfied.
 *   That is ADR-0015's "browser entry points take bytes and an explicit config object"
 *   applied to a compiler rather than to a document.
 *
 *   Two properties of that compiler are the caller's responsibility and are documented on
 *   `BrowserPdfCompiler`: it must be given the shipped font set, and its CDN font fetch must
 *   be disabled. Both were measured on 2026-08-02 — without fonts the output is a PDF with
 *   **zero extractable text**, and by default the WASM compiler fetches fonts from jsdelivr
 *   at init, which is a network call this project does not make by default.
 * - **The LLM layer.** ADR-0015: LLM features degrade to unavailable, never to
 *   silently-different output. This package does not depend on `@markforge/llm` and takes
 *   no `assist`, so a browser run is exactly a `--no-llm` CLI run — including the ambiguity
 *   warnings that mode emits, which is what makes the two comparable byte for byte.
 *
 * - **The Agent Context Compiler is here now** (`compileAgentContext`, below), and its
 *   absence until 2026-08-02 was an accident rather than a boundary. `@markforge/agentify`
 *   was `nodeOnly` because one file in it opened a directory; splitting that out made SPEC
 *   §10 reachable, at 72 KB on this bundle. See the amendment on ADR-0015.
 */
import { convert, finishConversion, formatFromPath, imageFolderFor, parse, render, type Format } from "@markforge/core";
import type { ConvertOptions, ConvertResult, Decision, OutputAsset, PdfDesign } from "@markforge/core";
import { authorityOf, compile, registryFromProfiles } from "@markforge/agentify";
import type {
  CompileResult,
  ContextUnit,
  ProvenanceManifest,
  RunReport,
  SourceDocument,
  TargetProfile,
} from "@markforge/agentify";
import type { Diagnostic, DiagnosticBag, MarkForgeDocument } from "@markforge/ir";

/** Formats the browser build can read. PDF, PPTX, and XLSX are not among them — see below. */
export const BROWSER_INPUT_FORMATS = ["md", "docx", "html"] as const;
/** Formats the browser build can write. `pdf` needs a caller-supplied compiler. */
export const BROWSER_OUTPUT_FORMATS = ["md", "docx", "html", "pdf"] as const;

export type BrowserInputFormat = (typeof BROWSER_INPUT_FORMATS)[number];
export type BrowserOutputFormat = (typeof BROWSER_OUTPUT_FORMATS)[number];

/**
 * Refusal messages, keyed by format **and role**.
 *
 * It was keyed by format alone, which was invisible while no format differed between the two
 * roles. `pdf` is now writable and not readable, so a lookup that ignored the role would have
 * answered an output request with the input explanation — telling a user that writing a PDF
 * needs `adapters-pdf` and `node:zlib`, which is both wrong and unactionable.
 */
const REFUSAL: Record<string, Partial<Record<"input" | "output", string>>> = {
  pdf: {
    input: "PDF files cannot be read inside a browser. The MarkForge command line can read them.",
  },
  pptx: {
    input:
      "PowerPoint files are left out of the browser version to keep it small. The MarkForge command line can read them.",
  },
  xlsx: {
    input:
      "Excel files are left out of the browser version to keep it small. The MarkForge command line can read them.",
  },
};

/**
 * Why the *input* list is shorter than the CLI's.
 *
 * (This note sat above `REFUSAL` while describing `BROWSER_INPUT_FORMATS`, two constants
 * away from the thing it documents.)
 *
 * `pptx` and `xlsx` are read by `@markforge/adapters-office`, which bundles for the
 * browser cleanly — they are excluded because including them would put their weight in
 * the eager chunk for formats the DOCX↔Markdown story does not need, and ADR-0015's
 * whole size argument is that the primary path stays small. Reversing that is one entry
 * in that array plus one import, which is the point of keeping the list here.
 */

export interface BrowserConvertOptions {
  from?: BrowserInputFormat;
  to?: BrowserOutputFormat;
  /**
   * A label, not a path. Used for format inference and for provenance locators; nothing
   * in this package can open it, because nothing here has a filesystem.
   */
  path?: string;
  /** A reference DOCX, supplied as bytes by the caller. There is no path to read one from. */
  referenceDoc?: Uint8Array;
  /** Required to write a PDF. Build one with `loadPdfRenderer` from `@markforge/browser/pdf`. */
  pdf?: { render: BrowserPdfRenderer; design?: PdfDesign };

  /*
   * Renderer options, passed straight through to `@markforge/core`.
   *
   * These were absent until 2026-08-02, which made this surface quietly less capable than
   * the CLI: `--md-flavor`, `--on-missing-style`, `--no-infer` and `--explain` all had no
   * browser equivalent, and the reason was that nobody had needed one rather than a
   * decision anybody had made. ADR-0015's rule is "browser entry points take bytes and an
   * explicit config object", and a config object missing most of the config is the letter
   * of that rule without the point of it.
   *
   * Adding them cannot move surface parity: `scripts/check-surface-parity.mjs` passes none
   * of them, so every default is unchanged, and the module comment's claim below still
   * holds. This function adds nothing to the pipeline. It now declines to withhold from it.
   */
  markdown?: ConvertOptions["markdown"];
  html?: ConvertOptions["html"];
  /** `referenceDoc` is the field above, supplied as bytes rather than as a path. */
  docx?: Omit<NonNullable<ConvertOptions["docx"]>, "referenceDoc">;
  /**
   * How pictures named by an address are found. `data:` addresses always work; for the rest the
   * page supplies a resolver over the files the user gave it, and this package fetches nothing.
   */
  images?: ConvertOptions["images"];
  /**
   * Reader options for Markdown input: `cleanAssistantText` tidies text copied from an AI chat,
   * `keepLineBreaks` makes every line ending a break.
   */
  markdownInput?: ConvertOptions["markdownInput"];
  /** `false` means no heading promotion: evidence stays evidence (the CLI's `--no-infer`). */
  infer?: ConvertOptions["infer"];
  /** Collect the inference decision log, the CLI's `--explain`. */
  explain?: boolean;
}

/**
 * A ready PDF writer, supplied by the page.
 *
 * **This file must not name `@markforge/render-pdf`, in any form.** It was written first as
 * `pdf: { compile }` with a dynamic `import("@markforge/render-pdf")` here, on the reasoning
 * that a dynamic import defers the weight. `check-browser-bundle.mjs` failed it immediately:
 * *"browser (eager) reaches render-pdf, which is not eager"*. That is the measurement
 * `@markforge/core` already records two constants above — a bundler follows a dynamic import
 * like any other — arriving a second time, in the file whose own module comment cites it.
 *
 * So the renderer is assembled entirely inside `@markforge/browser/pdf`, a separate entry
 * point, and arrives here as an opaque function. The type is structurally identical to core's
 * `PdfRenderer` and is declared rather than imported for the same reason.
 */
export type BrowserPdfRenderer = (
  document: MarkForgeDocument,
  design?: PdfDesign,
) => Promise<{ bytes: Uint8Array; diagnostics: DiagnosticBag }>;

export interface BrowserConvertResult {
  bytes: Uint8Array;
  document: MarkForgeDocument;
  diagnostics: Diagnostic[];
  /** Every inference decision, in order. Empty when `infer` is `false`. */
  decisions: Decision[];
  /** The rendered decision log. Present only when `explain` was set. */
  explanation?: string;
  /** Pictures the Markdown output links to, with paths relative to it. Empty for other targets. */
  assets: OutputAsset[];
}

function assertBrowserFormat(format: string, role: "input" | "output"): void {
  const allowed: readonly string[] = role === "input" ? BROWSER_INPUT_FORMATS : BROWSER_OUTPUT_FORMATS;
  if (allowed.includes(format)) return;
  throw new Error(
    `markforge (browser): ${format} is not a supported ${role} format here. ` +
      (REFUSAL[format]?.[role] ?? `Supported: ${allowed.join(", ")}.`),
  );
}

/**
 * Converts one document, entirely in the browser.
 *
 * The output must be byte-identical to `markforge convert` on the same input, which
 * `scripts/check-surface-parity.mjs` asserts, so this
 * function deliberately adds nothing to the pipeline: no defaults of its own, no
 * normalisation, no post-processing. Anything it added would be a divergence.
 */
export async function convertInBrowser(
  bytes: Uint8Array,
  options: BrowserConvertOptions = {},
): Promise<BrowserConvertResult> {
  const from = options.from ?? (options.path ? (formatFromPath(options.path) as BrowserInputFormat) : undefined);
  if (!from) throw new Error("markforge (browser): `from` is required when `path` does not imply a format");
  assertBrowserFormat(from, "input");
  // No `assist`. See the module comment: a browser run is a `--no-llm` run.
  return shown(await convert(bytes, { ...coreOptions(options), from: from as Format }));
}

/**
 * Writes a document that was read somewhere else, such as a PDF the site's server read. The rest
 * of the conversion is the same one `convertInBrowser` runs.
 */
export async function finishInBrowser(
  document: MarkForgeDocument,
  diagnostics: readonly Diagnostic[],
  options: Omit<BrowserConvertOptions, "from" | "markdownInput"> = {},
): Promise<BrowserConvertResult> {
  return shown(await finishConversion(document, diagnostics, coreOptions(options)));
}

function coreOptions(options: BrowserConvertOptions): ConvertOptions & { to: Format; path?: string } {
  const to = options.to ?? "md";
  assertBrowserFormat(to, "output");

  if (to === "pdf" && !options.pdf?.render) {
    throw new Error(
      "markforge (browser): writing a PDF needs a renderer, which is a separate download. " +
        "Build one with `loadPdfRenderer` from `@markforge/browser/pdf` and pass it as `pdf.render`.",
    );
  }

  // `referenceDoc` is a separate field on this interface because the browser has no path to
  // read one from, but it is the same `docx` option underneath, so the two merge here rather
  // than one silently winning.
  const docx =
    options.docx || options.referenceDoc
      ? {
          ...options.docx,
          ...(options.referenceDoc ? { referenceDoc: options.referenceDoc } : {}),
        }
      : undefined;

  return {
    to: to as Format,
    ...(options.path ? { path: options.path } : {}),
    ...(docx ? { docx } : {}),
    ...(options.markdown ? { markdown: options.markdown } : {}),
    ...(options.html ? { html: options.html } : {}),
    ...(options.images ? { images: options.images } : {}),
    ...(options.markdownInput ? { markdownInput: options.markdownInput } : {}),
    ...(options.infer !== undefined ? { infer: options.infer } : {}),
    ...(options.explain ? { explain: true } : {}),
    // Passed straight through. Nothing is assembled here — see `BrowserPdfRenderer`.
    ...(options.pdf ? { pdf: options.pdf } : {}),
  };
}

function shown(result: ConvertResult): BrowserConvertResult {
  return {
    bytes: result.bytes,
    document: result.document,
    diagnostics: result.diagnostics,
    decisions: result.decisions,
    assets: result.assets,
    ...(result.explanation !== undefined ? { explanation: result.explanation } : {}),
  };
}

/* ------------------------------------------------------------------------------------- *
 * The Agent Context Compiler (SPEC §10), in the browser.
 *
 * Until 2026-08-02 this was absent, and the reason was one import list rather than any
 * decision: `packages/agentify/src/targets.ts` opened the target registry with `node:fs`
 * and ajv, which made the whole package `nodeOnly` in `check-browser-bundle.mjs`. Every
 * other module in it — extract, dedup, conflicts, budget, assemble, verify — was already
 * pure. Splitting the loader out (`@markforge/agentify/registry-node`) made §10 reachable
 * from here, and the probe now measures agentify bundling and evaluating on web globals.
 *
 * Which is why the option below is `profiles` and not `registryDir`. ADR-0015: browser
 * entry points take bytes and an explicit config object. The profiles are resolved and
 * schema-validated in Node at build time and handed over as data, so the browser never
 * needs the validator — see `registryFromProfiles`, which refuses an unresolved delta.
 * ------------------------------------------------------------------------------------- */

/** Formats agentify will ingest here. Shorter than the CLI's, for the reasons above. */
export const BROWSER_AGENTIFY_FORMATS = ["md", "docx", "html"] as const;

export interface BrowserAgentifySource {
  /** A label used for provenance and format inference. Nothing here can open it. */
  path: string;
  bytes: Uint8Array;
}

export interface BrowserCompileOptions {
  /** Resolved target profiles. See the note above on why this is not a directory. */
  profiles: readonly TargetProfile[];
  /** Which target ids to emit, e.g. `["agents-md", "claude-md"]`. */
  targets: string[];
  /** `--budget`, overriding every target's primary budget. */
  budgetOverride?: number;
  /** A previous manifest, for §10.8 incremental regeneration. */
  previous?: ProvenanceManifest;
}

export interface BrowserCompileResult extends CompileResult {
  /** Inputs whose format this build cannot read, with the reason, rather than dropped. */
  skipped: { path: string; reason: string }[];
}

/**
 * Compiles a folder of mixed documents into agent context files.
 *
 * No `assist`, for the same reason `convertInBrowser` takes none: a browser run is exactly
 * a `--no-llm` CLI run (ADR-0009, ADR-0015). So deduplication does not merge — §10.4's
 * merge step needs a model to adjudicate, and `docs/AGENTIFY.md` records that cosine alone
 * cannot make that call. Everything else in the pipeline runs, including the traceability
 * gate, which is the part that has to be real for the output to mean anything.
 */
export async function compileAgentContext(
  sources: readonly BrowserAgentifySource[],
  options: BrowserCompileOptions,
): Promise<BrowserCompileResult> {
  const readable: SourceDocument[] = [];
  const skipped: BrowserCompileResult["skipped"] = [];
  const decoder = new TextDecoder();

  for (const source of sources) {
    const format = formatFromPath(source.path);
    const supported: readonly string[] = BROWSER_AGENTIFY_FORMATS;
    if (!format || !supported.includes(format)) {
      skipped.push({
        path: source.path,
        reason: format
          ? (REFUSAL[format]?.input ?? `${format} is not readable in the browser build.`)
          : "MarkForge does not know this kind of file.",
      });
      continue;
    }

    const parsed = await parse(source.bytes, format as Format, source.path);
    // Only text-shaped formats get a source string; it is used to locate nodes and to read
    // a "Last reviewed" line, and decoding a DOCX as UTF-8 would produce neither. This
    // mirrors `readSources` in packages/cli/src/agentify-command.ts deliberately — the two
    // surfaces must build a SourceDocument the same way or they compile different things.
    const sourceText = format === "md" || format === "html" ? decoder.decode(source.bytes) : "";
    readable.push({
      path: source.path,
      document: parsed.document,
      sourceText,
      role: "unknown",
      authority: authorityOf(sourceText, [], source.path),
    });
  }

  const result = await compile(readable, {
    registry: registryFromProfiles(options.profiles),
    targets: options.targets,
    ...(options.budgetOverride !== undefined ? { budgetOverride: options.budgetOverride } : {}),
    ...(options.previous ? { previous: options.previous } : {}),
  });

  return { ...result, skipped };
}

export { imageFolderFor, parse, render };
export type {
  ContextUnit,
  Diagnostic,
  MarkForgeDocument,
  OutputAsset,
  ProvenanceManifest,
  RunReport,
  TargetProfile,
};

export { chooseAgentFiles, readAgentProject, settleAgentRules, writeAgentFiles } from "./agent-files.js";
export type { AgentProject, AgentRules, AgentSource } from "./agent-files.js";
export type { ChosenFile, Doubt, Dropped, FileChoice, LeftOut, ListedFile, MadeFile, Outdated, PreparedProject, ProposedRule, Removed, Review, Rule, RuleSection } from "@markforge/agentify";
