/**
 * @markforge/math: equations between TeX, Word markup (OMML), MathML and Typst.
 *
 * TeX is the form the document model stores, because it is what Markdown holds and what a
 * person can read. Every function reports instead of throwing: an equation that cannot be
 * converted is one the caller must show as source text, never one it may drop.
 */
import { serializeElement, type XmlElement } from "@markforge/ooxml";
import temml from "temml";
import { ommlToTex as readOmml } from "./omml-to-tex.js";
import { texToOmml as writeOmml } from "./tex-to-omml.js";

export interface MathOptions {
  /** Display style: on its own line, with limits above and below. */
  display?: boolean;
  /** `\newcommand` definitions collected from the whole document, name to body. */
  macros?: Record<string, string>;
}

/** `notes` lists what changed without being lost, in words a reader can act on. */
export type MathResult = { ok: true; value: string; notes: string[] } | { ok: false; reason: string };

/** `m:oMath`, or `m:oMathPara` for display. The caller's part must declare `xmlns:m`. */
export function texToOmml(tex: string, options: MathOptions = {}): MathResult {
  const r = writeOmml(tex, options) as { ok: boolean; omml: string; losses: string[]; reason: string };
  return r.ok ? { ok: true, value: r.omml, notes: r.losses } : { ok: false, reason: r.reason };
}

/** Accepts `m:oMath` or `m:oMathPara`, as an element or as markup. */
export function ommlToTex(omml: XmlElement | string): MathResult {
  try {
    const r = readOmml(typeof omml === "string" ? omml : serializeElement(omml)) as { tex: string; losses: string[] };
    return r.tex.trim() === "" ? { ok: false, reason: "the equation is empty" } : { ok: true, value: r.tex, notes: r.losses };
  } catch (e) {
    // degradation: reported — the reason goes to the caller, which keeps the source visible.
    return { ok: false, reason: e instanceof Error ? e.message : String(e) };
  }
}

/** A `<math>` element. Browsers display it with no script and no stylesheet. */
export function texToMathml(tex: string, options: MathOptions = {}): MathResult {
  if (tex.trim() === "") return { ok: false, reason: "empty expression" };
  try {
    const value = temml.renderToString(tex, {
      displayMode: options.display === true,
      throwOnError: true,
      trust: false,
      maxExpand: 1000,
      macros: { ...options.macros },
    }) as string;
    return { ok: true, value, notes: [] };
  } catch (e) {
    // degradation: reported — see above.
    return { ok: false, reason: (e instanceof Error ? e.message : String(e)).split("\n")[0]!.trim() };
  }
}

/** Typst math source without its dollar signs. Not written yet: every call reports so. */
export function texToTypst(_tex: string, _options: MathOptions = {}): MathResult {
  return { ok: false, reason: "TeX to Typst is not available" };
}
