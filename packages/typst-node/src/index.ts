/**
 * @markforge/typst-node: the Typst compiler for Node, bound to the fonts that ship in `fonts/`.
 *
 * Its own package because the command line, the HTTP server, the MCP server and the checks all
 * need it, and copies of a compiler configuration drift apart.
 *
 * ## Fonts
 *
 * The binding looks for missing characters in the fonts installed on the machine and has no
 * switch to stop it, so the same document could give different bytes on Windows and Linux. The
 * remedy is to supply fonts that make the search unnecessary, and `check-pdf-fonts.mjs` fails
 * when a PDF contains any other. The set is fixed here, because one surface with other fonts
 * would produce another PDF from the same document.
 *
 * ## Files
 *
 * The compiler can read files under its workspace. Nothing a document says can ask for one (see
 * `code.ts` in render-pdf), and as a second lock the workspace is a path that cannot exist.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import type { DiagnosticBag, MarkForgeDocument } from "@markforge/ir";
import { renderPdf, type PdfDesign, type PdfFont } from "@markforge/render-pdf";

/**
 * The fonts in `fonts/`. Libertinus Serif is the text, Libertinus Math the equations, and DejaVu
 * Sans Mono the code. The last two also cover arrows, check boxes and Arabic for the text.
 */
export const SHIPPED_FONTS = [
  "LibertinusSerif-Regular.otf",
  "LibertinusSerif-Bold.otf",
  "LibertinusSerif-Italic.otf",
  "LibertinusSerif-BoldItalic.otf",
  "LibertinusMath-Regular.otf",
  "DejaVuSansMono.ttf",
] as const;

/** Font names a PDF may contain. Any other was borrowed from the machine it was made on. */
export const SHIPPED_FONT_FAMILIES = ["LibertinusSerif", "LibertinusMath", "DejaVuSansMono"] as const;

/** The fonts ordinary text may use: all of them, since the text style lists each as a fallback. */
export const SHIPPED_BODY_FONTS: readonly string[] = SHIPPED_FONTS;

/** `<repo>/fonts`, resolved from this package's own location rather than from `cwd`. */
export function fontsDir(): string {
  // dist/index.js -> packages/typst-node/dist -> packages/typst-node -> packages -> <repo>
  return join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "fonts");
}

let cachedFonts: PdfFont[] | undefined;

/** Reads the shipped fonts. Cached, because a conversion should not read 2 MB again. */
export function loadShippedFonts(dir = fontsDir()): PdfFont[] {
  if (cachedFonts) return cachedFonts;
  cachedFonts = SHIPPED_FONTS.map((file) => ({
    family: file.replace(/\.(otf|ttf)$/, ""),
    bytes: new Uint8Array(readFileSync(join(dir, file))),
  }));
  return cachedFonts;
}

interface NodeBinding {
  NodeCompiler: { create(args: unknown): { pdf(args: unknown): Buffer } };
}

/** Loaded at first use, because it is a native addon most runs never need. */
let bindingPromise: Promise<NodeBinding> | undefined;
const binding = (): Promise<NodeBinding> =>
  (bindingPromise ??= import("@myriaddreamin/typst-ts-node-compiler") as Promise<NodeBinding>);

/** A compiler with the shipped fonts and no files. */
export async function createNodeCompiler(dir = fontsDir()): Promise<(source: string) => Uint8Array> {
  const { NodeCompiler } = await binding();
  const compiler = NodeCompiler.create({
    // Below a file, where no folder can ever be.
    workspace: join(dir, SHIPPED_FONTS[0], "none"),
    fontArgs: [{ fontBlobs: loadShippedFonts(dir).map((f) => Buffer.from(f.bytes)) }],
  });
  return (source) => new Uint8Array(compiler.pdf({ mainFileContent: source }));
}

/** The PDF writer every Node surface gives to `@markforge/core`, which declares its shape. */
export function createNodePdfRenderer(options: { fontsDir?: string } = {}) {
  return async function renderPdfNode(document: MarkForgeDocument, design?: PdfDesign): Promise<{ bytes: Uint8Array; diagnostics: DiagnosticBag }> {
    const compile = await createNodeCompiler(options.fontsDir);
    const { bytes, diagnostics } = await renderPdf(document, { compile, fonts: loadShippedFonts(options.fontsDir), ...(design ? { design } : {}) });
    return { bytes, diagnostics };
  };
}
