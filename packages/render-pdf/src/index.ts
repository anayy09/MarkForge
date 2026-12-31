/**
 * @markforge/render-pdf: a document to PDF, typeset by Typst (ADR-0003).
 *
 * The compiler is injected, not imported. Node and the browser each have their own binding, and
 * keeping both behind `CompileFn` is also what keeps 30 MB of WebAssembly out of any bundle that
 * merely mentions this package.
 *
 * Output is deterministic: the same document and fonts give the same bytes. Typst writes the
 * time into a PDF unless `document(date: none)` is set, so it is always set.
 */
import { DiagnosticBag, DiagnosticCode, type MarkForgeDocument } from "@markforge/ir";
import { isSelfContained } from "./code.js";
import { missingCharacters } from "./glyphs.js";
import type { PdfDesign } from "./look.js";
import { toTypst, type TypstDocument } from "./typst.js";

export { str } from "./code.js";
export type { PdfDesign } from "./look.js";
export { toTypst, type Loss, type TypstDocument, type TypstOptions } from "./typst.js";

const RENDERER = { kind: "adapter" as const, name: "@markforge/render-pdf", version: "0.1.0" };

/** A font to embed. */
export interface PdfFont {
  family: string;
  bytes: Uint8Array;
}

/**
 * Typst source to PDF. The Node binding is synchronous and the browser one is not, so either is
 * allowed. The compiler should be given no files: nothing here refers to one.
 */
export type CompileFn = (source: string, fonts: readonly PdfFont[]) => Uint8Array | Promise<Uint8Array>;

export interface PdfRenderOptions {
  compile: CompileFn;
  /** Without fonts the compiler uses whatever it has, which is reported. */
  fonts?: readonly PdfFont[];
  title?: string;
  design?: PdfDesign;
}

export interface PdfRenderResult {
  bytes: Uint8Array;
  /** The Typst source, so a failure can be looked into. */
  source: string;
  diagnostics: DiagnosticBag;
}

export async function renderPdf(doc: MarkForgeDocument, options: PdfRenderOptions): Promise<PdfRenderResult> {
  const diagnostics = new DiagnosticBag(RENDERER);
  const fonts = options.fonts ?? [];
  const title = { ...(options.title === undefined ? {} : { title: options.title }), ...(options.design ? { design: options.design } : {}) };
  const compile = async (source: string): Promise<Uint8Array> => {
    if (!isSelfContained(source)) throw new Error("the document contains text this version cannot print safely");
    return options.compile(source, fonts);
  };

  let typst = toTypst(doc, { ...title, fonts });
  let bytes: Uint8Array;
  try {
    bytes = await compile(typst.source);
    // degradation: rethrows, unless leaving out one equation or picture helps.
  } catch (e) {
    // One equation or picture must not cost the whole document. Everything else in the source is
    // of our own making, so if none of them is to blame there is nothing to leave out.
    const rejected = await findRejected(typst, compile);
    if (rejected.size === 0) throw new Error(`The PDF could not be made. The typesetting program reported: ${compilerMessage(e)}`, { cause: e });
    typst = toTypst(doc, { ...title, fonts, rejected });
    try {
      bytes = await compile(typst.source);
      // degradation: rethrows
    } catch (second) {
      throw new Error(`The PDF could not be made. The typesetting program reported: ${compilerMessage(second)}`, { cause: second });
    }
  }

  for (const l of typst.lost) diagnostics.degraded(l.code, l.type, l.message);
  if (typst.equationCount > 0) {
    diagnostics.info(DiagnosticCode.RENDER_EQUATION_CONVERTED, `${typst.equationCount === 1 ? "One equation was" : `${typst.equationCount} equations were`} typeset.`);
  }
  if (fonts.length === 0) {
    diagnostics.info(DiagnosticCode.RENDER_CONSTRUCT_DROPPED, "No fonts were supplied, so the PDF uses the ones built into the typesetting program.");
  }
  const missing = missingCharacters(typst.characters, fonts);
  if (missing.length > 0) {
    const some = missing.slice(0, 5).join(" ");
    diagnostics.degraded(
      DiagnosticCode.RENDER_CONSTRUCT_DROPPED,
      "text",
      missing.length === 1
        ? `The character ${some} is not in the fonts MarkForge puts in a PDF, so it may look different or show as an empty box. Word output does not have this limit.`
        : `${missing.length} characters, such as ${some}, are not in the fonts MarkForge puts in a PDF, so they may look different or show as empty boxes. Word output does not have this limit.`,
    );
  }
  return { bytes, source: typst.source, diagnostics };
}

/** Tries the risky parts in halves, so one bad equation among hundreds takes a few compiles. */
async function findRejected(typst: TypstDocument, compile: (source: string) => Promise<Uint8Array>): Promise<Set<string>> {
  const rejected = new Set<string>();
  const search = async (parts: readonly string[]): Promise<void> => {
    if (parts.length === 0) return;
    try {
      await compile(typst.trial(parts));
      // degradation: caller-diagnoses. Each rejected part is reported when it is written again.
    } catch {
      if (parts.length === 1) rejected.add(parts[0]!);
      else {
        await search(parts.slice(0, parts.length >> 1));
        await search(parts.slice(parts.length >> 1));
      }
    }
  };
  await search(typst.risky);
  return rejected;
}

/** The Node binding leaves `message` empty and puts the text in `code`. The browser one does not. */
function compilerMessage(e: unknown): string {
  const { code, message } = (typeof e === "object" && e !== null ? e : {}) as { code?: unknown; message?: unknown };
  const found = [message, code, typeof e === "string" ? e : undefined].find((s) => typeof s === "string" && s.trim() !== "");
  if (typeof found !== "string") return "an unknown error";
  // Some failures arrive as a printed Rust value with the sentence inside it.
  const inside = [...found.matchAll(/message: "((?:[^"\\]|\\.)*)"/g)].map((m) => m[1]!.replace(/\\(.)/g, "$1"));
  return inside.length > 0 ? inside.join("; ") : found.trim().replace(/^0: /, "").replace(/\s*\n\d+: /g, "; ");
}
