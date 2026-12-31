/**
 * @markforge/core — pipeline orchestration and the host interface.
 *
 * The host interface exists because of ADR-0015: the deterministic core has to run
 * identically in Node and in a browser, and that only stays true if `node:fs` never
 * leaks into shared code. Retrofitting this later reliably fails, because `node:fs`
 * and `process.env` accrete throughout a codebase in the meantime.
 */
import type { OutputAsset } from "@markforge/render-md";
import { attachImages, measureImages, type ImageOptions } from "./images.js";
import {
  DiagnosticBag,
  DiagnosticCode,
  textContent,
  type AnyNode,
  type Diagnostic,
  type MarkForgeDocument,
} from "@markforge/ir";
import { parseDocx } from "@markforge/adapters-docx";
import { cleanAssistantText, decodeText, parseMarkdown, type MarkdownParseOptions } from "@markforge/adapters-md";
import { DEFAULT_MD_OPTIONS, formatMarkdown, renderMarkdown, type MarkdownRenderOptions } from "@markforge/render-md";
import { renderDocx, type DocxRenderOptions } from "@markforge/render-docx";
import { parseHtmlDocument } from "@markforge/adapters-html";
import { renderHtml, DEFAULT_STYLESHEET, type HtmlRenderOptions } from "@markforge/render-html";
import { parsePptx, parseXlsx } from "@markforge/adapters-office";
import {
  inferAll,
  explainDecisions,
  resolveAmbiguities,
  type Decision,
  type HeadingTiebreaker,
  type InferOptions,
} from "@markforge/infer";
import { documentFromPages, type PageImage, type Recognizer } from "@markforge/adapters-ocr";

const CORE = { kind: "rule" as const, name: "@markforge/core", version: "0.1.0" };

/**
 * Everything the pipeline needs from its environment.
 *
 * Deliberately tiny. A host is a few functions, not a framework, and keeping it
 * that way is what makes the browser implementation trivial rather than a project.
 */
export interface Host {
  readFile(path: string): Promise<Uint8Array>;
  writeFile(path: string, data: Uint8Array): Promise<void>;
  exists(path: string): Promise<boolean>;
}

/**
 * Formats the pipeline understands.
 *
 * Input-only formats are listed too: PPTX and XLSX have adapters but no renderers,
 * because nobody asked to *generate* a spreadsheet and building one on speculation
 * would be machinery with no user. `render` rejects them by name rather than by
 * falling through to a default, so the limit is a message rather than a surprise.
 */
export type Format = "md" | "docx" | "html" | "pptx" | "xlsx" | "pdf";

/** Formats that can be written, as opposed to only read. */
export const OUTPUT_FORMATS = ["md", "docx", "html", "pdf"] as const;
export type OutputFormat = (typeof OUTPUT_FORMATS)[number];

export const isOutputFormat = (f: Format): f is OutputFormat =>
  (OUTPUT_FORMATS as readonly string[]).includes(f);

/** Detects a format from a file extension. An explicit `--to`/`--from` always wins. */
export function formatFromPath(path: string): Format | undefined {
  const ext = path.slice(path.lastIndexOf(".") + 1).toLowerCase();
  switch (ext) {
    case "md":
    case "markdown":
    // Plain text is Markdown with nothing marked up, and notes are often saved this way.
    case "txt":
    case "text":
      return "md";
    case "docx":
      return "docx";
    case "html":
    case "htm":
      return "html";
    case "pptx":
      return "pptx";
    case "xlsx":
      return "xlsx";
    case "pdf":
      return "pdf";
    default:
      return undefined;
  }
}

/** What to tell someone whose file `formatFromPath` does not recognise. */
export function unknownFormatHelp(path: string): string {
  const name = path.slice(Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\")) + 1);
  const ext = name.includes(".") ? name.slice(name.lastIndexOf(".") + 1).toLowerCase() : "";
  const resave: Record<string, string> = {
    doc: "Word and save it as .docx",
    rtf: "Word and save it as .docx",
    odt: "LibreOffice or Word and save it as .docx",
    pages: "Pages and export it as Word (.docx)",
    ppt: "PowerPoint and save it as .pptx",
    xls: "Excel and save it as .xlsx",
  };
  if (Object.hasOwn(resave, ext)) {
    return `${name} is in a format MarkForge cannot read. Open it in ${resave[ext]}, then try again.`;
  }
  if (ext === "mdx") return `${name} is MDX, which holds program code as well as Markdown. MarkForge does not support it.`;
  return `MarkForge does not know what kind of file ${name} is. It works with .md, .txt, .docx, .html, .pptx, .xlsx and .pdf files.`;
}

/**
 * The folder a document's pictures go in: `report_media` for `report.docx`.
 *
 * Decided here because the name is written into the Markdown, and every surface has to write the
 * same Markdown. Characters that would need escaping in a link become hyphens.
 */
export function imageFolderFor(path: string | undefined): string {
  const name = (path ?? "").replace(/^.*[\\/]/s, "").replace(/\.[^.]*$/, "");
  const safe = name.replace(/[^\p{L}\p{N}._-]+/gu, "-").replace(/^[-.]+|-+$/g, "");
  return safe === "" ? "media" : `${safe}_media`;
}

/**
 * The optional assistance the deterministic pipeline will accept.
 *
 * **Both fields are functions, and neither type comes from `@markforge/llm`.** Core does
 * not import the LLM layer at all — not for a policy reason but for two structural ones:
 * ADR-0015 requires this package to run unchanged in a browser, where `node:fs` (which the
 * prompt loader and the cache need) does not exist; and ADR-0009's rule that the conversion
 * path cannot reach a model is only enforceable if the path has no such import to enforce
 * against. So the CLI composes: it builds these two functions from a session and hands them
 * in. `@markforge/llm` exports `headingTiebreaker` and `visionRecognizer` for exactly this.
 *
 * Absent assistance is `--no-llm`, which is the default (ADR-0009).
 */
export interface Assist {
  /** Resolves an ambiguous heading level from its own candidate set (SPEC §5.1). */
  headingTiebreak?: HeadingTiebreaker;
  /** Transcribes a page image when a PDF has no text layer (SPEC §3.3). */
  recognize?: Recognizer;
  /**
   * Reads a PDF. **Injected, not imported** — see `PdfReader`.
   *
   * Absent means this build cannot read PDFs, and `parse` says so by name rather than
   * failing somewhere internal.
   */
  readPdf?: PdfReader;
}

/**
 * The PDF reader, supplied by the host rather than imported by this package.
 *
 * `core` used to reach `@markforge/adapters-pdf` through `await import(...)`, on the
 * reasoning that a dynamic import is the lazy boundary ADR-0015 asks for. Measured, it is
 * not: a bundler follows a dynamic import like any other, so **`@markforge/core` and
 * `@markforge/browser` failed to bundle for a browser under every standard esbuild
 * configuration**, including `splitting: true` — splitting decides which *chunk* a module
 * lands in, not whether `node:zlib` resolves. The browser gate only passed because it
 * supplied a stub plugin, which meant a build-tool flag was standing in for a property of
 * the code.
 *
 * Injection is the pattern this codebase already chose for exactly this problem: ADR-0017
 * made the OCR recogniser an injected function, and `@markforge/adapters-ocr` bundles for
 * a browser cleanly as a direct result. The PDF reader is the same shape and gets the same
 * treatment, so `core` now has no reference of any kind to `adapters-pdf` and both it and
 * the browser entry bundle with no plugin, no external, and no stub.
 */
export type PdfReader = (
  bytes: Uint8Array,
  options: { path?: string },
) => Promise<
  | { kind: "text"; document: MarkForgeDocument; diagnostics: DiagnosticBag }
  | { kind: "scan"; pages: PageImage[]; charsPerPage: number; pageCount: number; diagnostics: DiagnosticBag }
>;

/**
 * Writes a PDF. **Injected, not imported** — the mirror of `PdfReader`, and for a sharper
 * reason on this side.
 *
 * `@markforge/render-pdf` is browser-capable (its compiler is injected, ADR-0003), so the
 * problem is not that it reaches `node:` builtins. The problem is weight and tiering: it sits
 * in ADR-0015's deferred tier, and `scripts/check-browser-bundle.mjs` fails an eager package
 * that reaches a non-eager one. A static import here would put it in the browser entry chunk;
 * a dynamic one would too, for the reason `PdfReader` above records — **a bundler follows a
 * dynamic import like any other**, including under `splitting: true`.
 *
 * So the renderer arrives with its compiler already bound. ADR-0003's
 * `compile(source, fonts) → bytes` seam survives one level further out, in each surface's
 * wiring, which strengthens rather than weakens that ADR: every surface names its compiler in
 * exactly one place. `@markforge/typst-node` is that binding for the three Node surfaces; the
 * browser supplies a WASM one.
 *
 * Deliberately takes no fonts, title, or theme. A knob here is a knob one surface can set and
 * another can miss, which is the `onMissingStyle` defect recorded at the `docx` case below —
 * four surfaces, two behaviours. The font set is fixed inside the binding instead.
 */
export type PdfRenderer = (
  document: MarkForgeDocument,
  design?: PdfDesign,
) => Promise<{ bytes: Uint8Array; diagnostics: DiagnosticBag }>;

/**
 * What a PDF shares with a Word file: the look, the page and what is printed around the text.
 * Without it a PDF has the Report look on A4 with page numbers.
 */
export type PdfDesign = Pick<DocxRenderOptions, "look" | "page" | "pageNumbers" | "header" | "footer" | "tableOfContents" | "titleBlock">;

export interface ConvertOptions {
  from?: Format;
  to?: Format;
  /** Off means no heading promotion — evidence stays evidence. */
  infer?: InferOptions | false;
  markdown?: MarkdownRenderOptions;
  /** How Markdown input is read. */
  markdownInput?: Pick<MarkdownParseOptions, "cleanAssistantText" | "keepLineBreaks">;
  docx?: Omit<DocxRenderOptions, "referenceDoc"> & { referenceDoc?: Uint8Array };
  html?: HtmlRenderOptions;
  /**
   * How pictures named by URL are read. `data:` addresses always work; anything else needs the
   * host to say what it may read. See `images.ts`.
   */
  images?: ImageOptions;
  /** The PDF writer. Absent means this build cannot write PDFs, and `render` says so by name. */
  pdf?: { render: PdfRenderer; design?: PdfDesign };
  /** Collect the inference decision log for `--explain`. */
  explain?: boolean;
  /** Optional, opt-in, and off by default. See `Assist`. */
  assist?: Assist;
}

export interface ConvertResult {
  bytes: Uint8Array;
  document: MarkForgeDocument;
  diagnostics: Diagnostic[];
  decisions: Decision[];
  explanation?: string;
  /**
   * Files the output points at, with paths relative to it. Markdown cannot hold a picture, so
   * a Word document with pictures becomes a `.md` and these. Empty for every other target.
   */
  assets: OutputAsset[];
}

/**
 * Parses bytes into the IR.
 *
 * **Async, like every entry point here** (OPEN_QUESTIONS §7j). There was briefly a
 * `parse`/`parseAsync` pair, on the reasoning that a Markdown conversion does no I/O and
 * should not force callers to await. Reversed: the sync half could only ever cover
 * Markdown-to-Markdown, because `typst.ts` needs async WASM init, the DOCX renderer reads
 * a reference document, and the browser build has no synchronous file access at all — so
 * the pair bought one saved `await` in exchange for a second public surface that every
 * adapter and renderer had to keep in parity, plus a "which variant does this go in"
 * decision on every future contribution. `formatMarkdownSync` is the single, deliberately
 * narrow exception.
 */
export async function parse(
  bytes: Uint8Array,
  format: Format,
  path?: string,
  assist?: Assist,
  markdownInput?: ConvertOptions["markdownInput"],
): Promise<{ document: MarkForgeDocument; diagnostics: DiagnosticBag }> {
  const opts = path !== undefined ? { path } : {};
  switch (format) {
    case "docx":
      return parseDocx(bytes, opts);
    case "md":
      return parseMarkdown(bytes, { ...opts, ...markdownInput });
    case "html":
      return parseHtmlDocument(bytes, opts);
    case "pptx":
      return parsePptx(bytes, opts);
    case "xlsx":
      return parseXlsx(bytes, opts);
    case "pdf":
      return parsePdfOrScan(bytes, path, assist);
  }
}

/**
 * Reads a PDF, routing to a recogniser when it turns out to be a scan.
 *
 * The routing decision belongs here rather than in either adapter: `adapters-pdf` may not
 * depend on `adapters-ocr` and vice versa (SPEC §11), so this is the one place that knows
 * both exist. `readPdf` reports which kind of PDF it found in a single pass, and the scan
 * branch carries the page images with it.
 */
async function parsePdfOrScan(
  bytes: Uint8Array,
  path: string | undefined,
  assist: Assist | undefined,
): Promise<{ document: MarkForgeDocument; diagnostics: DiagnosticBag }> {
  if (!assist?.readPdf) {
    throw new Error(
      `markforge: reading "${path ?? "a PDF"}" needs a PDF reader, and this build has none. ` +
        `The Node CLI injects @markforge/adapters-pdf; the browser build does not, because ` +
        `that package requires node:module, node:path, and node:zlib (ADR-0015 defers it, ` +
        `and deferred is not the same as browser-capable).`,
    );
  }
  const result = await assist.readPdf(bytes, path !== undefined ? { path } : {});
  if (result.kind === "text") {
    return { document: result.document, diagnostics: result.diagnostics };
  }

  if (!assist?.recognize) {
    throw new Error(
      `markforge: "${path ?? "this PDF"}" has no text layer ` +
        `(${Math.round(result.charsPerPage)} character(s) per page across ` +
        `${result.pageCount} page(s)) — it is a scan, and ${result.pages.length} page ` +
        `image(s) were extracted but no recogniser was supplied. Pass --ocr to transcribe ` +
        `it locally with tesseract, or --llm to use a vision model. Returning an empty ` +
        `document would look like a successful conversion.`,
    );
  }

  const ocr = await documentFromPages(result.pages, assist.recognize, {
    ...(path !== undefined ? { path } : {}),
    sourceBytes: bytes,
    mediaType: "application/pdf",
  });
  // Both bags: the PDF adapter's says why OCR happened, the OCR adapter's says what it
  // produced and how confident it was. Dropping either would make the output's provenance
  // incomplete in one direction or the other.
  ocr.diagnostics.merge(result.diagnostics);
  ocr.document.diagnostics = ocr.diagnostics.all();
  return ocr;
}

/**
 * Renders the IR into bytes. Throws for input-only formats, by name.
 *
 * Async because the PDF renderer is: ADR-0003 chose Typst, and both bindings initialise
 * asynchronously — the WASM one loads a module, the Node one a native addon. This signature
 * was made async in anticipation of exactly that, before there was a caller needing it
 * (OPEN_QUESTIONS §7j), and PDF output landing on 2026-08-02 cost no caller a change. The
 * anticipation is recorded because it paid off, which is rarer than the reverse.
 */
export async function render(
  document: MarkForgeDocument,
  format: Format,
  options: ConvertOptions = {},
): Promise<{ bytes: Uint8Array; diagnostics: DiagnosticBag; assets?: OutputAsset[] }> {
  switch (format) {
    case "md": {
      const result = renderMarkdown(document, options.markdown ?? {});
      return {
        bytes: new TextEncoder().encode(result.markdown),
        diagnostics: result.diagnostics,
        assets: result.assets,
      };
    }
    case "docx": {
      /*
       * `onMissingStyle` defaults to "synthesize" **here**, not in the CLI.
       *
       * It was a CLI default, so `markforge convert` synthesized missing styles and the HTTP
       * API, the MCP server, and the browser build did not — four surfaces, two behaviours.
       * `scripts/check-surface-parity.mjs` caught it the moment W1 added styles to the
       * fallback stylesheet that made the two paths produce different bytes: CLI 3430,
       * the other three 3444.
       *
       * The divergence predates that change; it was simply invisible while both paths
       * happened to emit the same styles.xml. A default that lives in one surface is a
       * default the other surfaces do not have, which is what "four surfaces, one engine"
       * is supposed to rule out.
       */
      const result = renderDocx(document, { onMissingStyle: "synthesize", ...(options.docx ?? {}) });
      return { bytes: result.bytes, diagnostics: result.diagnostics };
    }
    case "html": {
      const result = renderHtml(document, {
        stylesheet: DEFAULT_STYLESHEET,
        ...(options.html ?? {}),
      });
      return { bytes: new TextEncoder().encode(result.html), diagnostics: result.diagnostics };
    }
    case "pdf": {
      if (!options.pdf?.render) {
        throw new Error(
          `markforge: writing a PDF needs a PDF writer, and this build has none. The Node ` +
            `surfaces inject @markforge/typst-node; a browser caller supplies a Typst WASM ` +
            `compiler explicitly (ADR-0015 takes bytes and an explicit config object, never ` +
            `an ambient one). Convert to md, docx, or html instead.`,
        );
      }
      return await options.pdf.render(document, options.pdf.design);
    }
    case "pptx":
    case "xlsx":
      throw new Error(
        `markforge: ${format} is an input format only. MarkForge reads presentations and ` +
          `spreadsheets but does not generate them, because nobody asked to generate a ` +
          `spreadsheet and building it on speculation would be machinery with no user. ` +
          `Convert to md, docx, html, or pdf instead.`,
      );
  }
}

/**
 * The whole pipeline: parse, infer, render.
 *
 * Inference sits between the two on purpose. Adapters record evidence (A5) and
 * renderers consume structure, so the one place that turns evidence into structure
 * is here, in the open, where it can be logged and turned off.
 */
export async function convert(
  bytes: Uint8Array,
  options: ConvertOptions & { from: Format; to: Format; path?: string },
): Promise<ConvertResult> {
  const all = new DiagnosticBag(CORE);

  const parsed = await parse(bytes, options.from, options.path, options.assist, options.markdownInput);

  // Markdown to Markdown is a tidy, not a translation, unless another kind of Markdown was asked
  // for. The reader's notes are about what a translation leaves out, and a tidy leaves out nothing.
  if (options.from === "md" && options.to === "md" && !isTranslation(options.markdown)) {
    const source = decodeText(bytes, all);
    const tidied = formatMarkdownSync(options.markdownInput?.cleanAssistantText ? cleanAssistantText(source) : source, options.markdown);
    const diagnostics = [...all.all(), ...tidied.diagnostics];
    parsed.document.diagnostics = diagnostics;
    return {
      bytes: new TextEncoder().encode(tidied.markdown), document: parsed.document, diagnostics, decisions: [], assets: [],
      ...(options.explain ? { explanation: explainDecisions([]) } : {}),
    };
  }
  return finishConversion(parsed.document, parsed.diagnostics.all(), options);
}

/**
 * Everything after reading: headings, pictures, the writer. For a document that was read somewhere
 * else, such as on a server, so that it is written exactly as `convert` would have written it.
 */
export async function finishConversion(
  document: MarkForgeDocument,
  noted: readonly Diagnostic[],
  options: ConvertOptions & { to: Format; path?: string },
): Promise<ConvertResult> {
  const all = new DiagnosticBag(CORE);
  for (const d of noted) all.add(d);

  let decisions: Decision[] = [];
  if (options.infer !== false) {
    const inferred = inferAll(document, options.infer ?? {});
    all.merge(inferred.diagnostics);
    decisions = inferred.decisions;

    // The one place a model may influence a conversion (SPEC §5.1, §6.2): decisions the
    // deterministic scorer already declared too close to call, resolved from their own
    // candidate set. With no tie-breaker the rule's choice stands and the ambiguity is
    // already reported as a warning by `inferAll`, so the two paths differ only here.
    if (inferred.ambiguous.length > 0) {
      if (options.assist?.headingTiebreak) {
        const resolved = await resolveAmbiguities(
          document,
          inferred.ambiguous,
          options.assist.headingTiebreak,
        );
        all.merge(resolved.diagnostics);
        decisions = [...decisions, ...resolved.decisions];
      } else {
        all.info(
          DiagnosticCode.LLM_DISABLED_AMBIGUITY_STANDS,
          `${inferred.ambiguous.length} line(s) could have been a heading at more than one level. The ` +
            `most likely level was used, so check the headings in the result.`,
        );
      }
    }
  }

  measureImages(document);

  // No writer repeats what a page carried at its edges, because the pages are not the same pages.
  if (document.furniture.some((f) => textContent(f.content as unknown as AnyNode).trim() !== "")) {
    all.info(DiagnosticCode.DOCX_FURNITURE_OMITTED, "The text at the top or bottom of each page (header and footer) was left out.");
  }

  // Word and PDF embed pictures, so their bytes have to be in the document before rendering.
  // Markdown and HTML output keep the address the author wrote.
  if (options.to === "docx" || options.to === "pdf") {
    all.merge(await attachImages(document, options.images ?? {}));
  }

  const rendered = await render(document, options.to, {
    ...options,
    markdown: { imageDir: imageFolderFor(options.path), ...(options.markdown ?? {}) },
  });
  all.merge(rendered.diagnostics);

  const diagnostics = all.all();
  document.diagnostics = diagnostics;

  const result: ConvertResult = {
    bytes: rendered.bytes, document, diagnostics, decisions,
    assets: rendered.assets ?? [],
  };
  if (options.explain) result.explanation = explainDecisions(decisions);
  return result;
}

/** Whether these options ask for a different document and not the same one tidied. */
const isTranslation = (options: MarkdownRenderOptions = {}): boolean =>
  (options.flavor ?? DEFAULT_MD_OPTIONS.flavor) !== DEFAULT_MD_OPTIONS.flavor || (options.tables ?? DEFAULT_MD_OPTIONS.tables) !== DEFAULT_MD_OPTIONS.tables;

/** Style settings that only mean something when the document is written anew. */
const NOT_IN_PLACE = ["flavor", "listIndent", "tables"] as const;

/**
 * `fmt`: tidy a Markdown file and change nothing it says. See `format.ts` in render-md.
 *
 * Only ever by editing the author's text. A setting such as `flavor` belongs to a conversion:
 * writing the file anew for it dropped comments and link definitions from people's own files, so
 * here it is left out and named.
 *
 * **The only synchronous entry point in this package, and it will not be generalised**
 * (OPEN_QUESTIONS section 7j). Markdown to Markdown does no I/O, and `fmt` over a thousand files
 * should not pay for a thousand promises. Every other entry point is async.
 */
export function formatMarkdownSync(
  source: string,
  options: MarkdownRenderOptions = {},
): { markdown: string; changed: boolean; diagnostics: Diagnostic[] } {
  const all = new DiagnosticBag(CORE);
  const ignored = NOT_IN_PLACE.filter((key) => options[key] !== undefined && options[key] !== DEFAULT_MD_OPTIONS[key]);
  if (ignored.length > 0) {
    all.info(
      DiagnosticCode.RENDER_CONSTRUCT_DROPPED,
      `Tidied the file in place without using these settings, which need it written anew: ${ignored.join(", ")}. Convert it to a new file to use them.`,
    );
  }
  const { bullet, emphasis, strong, fence, headings } = options;
  const style = Object.fromEntries(Object.entries({ bullet, emphasis, strong, fence, headings }).filter(([, v]) => v !== undefined));
  return { ...formatMarkdown(source, style), diagnostics: all.all() };
}

/**
 * Exit codes, per docs/SPEC.md §8.
 *
 * Distinct codes rather than a single failure: a script needs to tell "the file was
 * unreadable" from "the file converted but lost something", and those call for
 * different responses.
 */
export const ExitCode = {
  SUCCESS: 0,
  ERROR: 1,
  /** Completed with lossy diagnostics **and** `--strict` was set. */
  STRICT_LOSSY: 2,
  /** `fmt --check` found files needing changes. */
  NEEDS_FORMATTING: 3,
  /** Fidelity regression against baseline. */
  FIDELITY_REGRESSION: 4,
  /** Agentify traceability gate failed. */
  TRACEABILITY: 5,
  /** `agentify --check` found lines in an agent file that no longer fit the project. */
  OUTDATED: 6,
} as const;

/**
 * Re-exported so a surface can offer the flavour list without depending on the renderer.
 * One list, in `flavors.ts`; core is already the composition root that owns which renderer
 * is in use, and a CLI-local copy would be the thing that drifts.
 */
export { FLAVORS, resolveFlavor, type FlavorPreset } from "@markforge/render-md";

export type { Decision, AmbiguousDecision, HeadingTiebreaker, TiebreakAnswer } from "@markforge/infer";
export { explainDecisions } from "@markforge/infer";
export type { PageImage, RecognizedPage, Recognizer } from "@markforge/adapters-ocr";
export type { MarkForgeConfig } from "./generated/config.js";
export { attachImages, inspectImage, type ImageOptions, type ImageResolver } from "./images.js";
export type { OutputAsset } from "@markforge/render-md";
export type { DocumentLook, PageSetup } from "@markforge/render-docx";
