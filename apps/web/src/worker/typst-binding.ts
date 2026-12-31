/**
 * The Typst binding, bundled on its own so that only a PDF pays for it.
 *
 * `loadFonts` lives in options.init.mjs and is not re-exported from ./compiler, so the
 * namespace the PDF loader wants is assembled from two files.
 */
import * as compiler from "@myriaddreamin/typst.ts/compiler";
import * as init from "@myriaddreamin/typst.ts/dist/esm/options.init.mjs";

export const createTypstCompiler = compiler.createTypstCompiler;
export const CompileFormatEnum = compiler.CompileFormatEnum;
export const loadFonts = (init as unknown as { loadFonts: unknown }).loadFonts;
