/**
 * @markforge/math: equations between TeX, Word markup (OMML), MathML and Typst.
 *
 * TeX is the form the document model stores, because it is what Markdown holds and what a
 * person can read. Every function reports instead of throwing: an equation that cannot be
 * converted is one the caller must show as source text, never one it may drop.
 */
import type { XmlElement } from "@markforge/ooxml";
import { isEmpty } from "./formula.js";
import { readOmml } from "./omml-to-tex.js";
import { readFormula, type Formula } from "./read-mathml.js";
import { texToMathMl } from "./temml.js";
import { writeOmml } from "./tex-to-omml.js";
import { writeTypst } from "./tex-to-typst.js";

export { collectMacros, isOnlyDefinitions } from "./definitions.js";
export {
  documentEquations, replaceReferences, resolveEquations,
  type DocumentEquations, type EquationSource, type ResolvedEquations,
} from "./numbering.js";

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
  return convert(tex, options, ({ root, notes }) => {
    const omml = writeOmml(root);
    return {
      ok: true,
      value: options.display ? `<m:oMathPara>${omml.markup}</m:oMathPara>` : omml.markup,
      notes: [...notes, ...omml.notes],
    };
  });
}

/** Accepts `m:oMath` or `m:oMathPara`, as an element or as markup. */
export function ommlToTex(omml: XmlElement | string): MathResult {
  try {
    const read = readOmml(omml);
    const { notes } = read;
    // Nothing stands before the first script, so it needs no empty base to hold on to: `H$_2$O`.
    const tex = read.tex.replace(/^\{\}(?=[_^])/, "");
    if (tex.trim() === "") return { ok: false, reason: "the equation is empty" };
    // Reading it back is the only proof that a viewer will show it instead of an error.
    const check = texToMathMl(tex, { display: true });
    return check.ok ? { ok: true, value: tex, notes } : check;
    // degradation: caller-diagnoses. It gets the reason and keeps the source visible.
  } catch (e) {
    return { ok: false, reason: e instanceof RangeError ? "it is nested too deeply" : e instanceof Error ? e.message : String(e) };
  }
}

/** MathML, which browsers display without any script. */
export function texToMathml(tex: string, options: MathOptions = {}): MathResult {
  const { source, notes } = withoutLabels(tex);
  const result = texToMathMl(source, options);
  return result.ok ? { ok: true, value: result.markup, notes } : result;
}

/**
 * Typst math source without its dollar signs. A single equation number comes back as `tag`
 * instead of in the source, because only the page layout can put it at the margin.
 */
export function texToTypst(tex: string, options: MathOptions = {}): MathResult & { tag?: string } {
  return convert(tex, options, ({ root, notes }) => {
    const { source, tag } = writeTypst(root);
    return { ok: true, value: source, notes, ...(tag !== undefined ? { tag } : {}) };
  });
}

function convert<R extends MathResult>(tex: string, options: MathOptions, write: (formula: Formula) => R): R | Extract<MathResult, { ok: false }> {
  const { source, notes } = withoutLabels(tex);
  const mathml = texToMathMl(source, options);
  if (!mathml.ok) return mathml;
  try {
    const formula = readFormula(mathml.math);
    if (isEmpty(formula.root)) return { ok: false, reason: "it has nothing to show" };
    return write({ root: formula.root, notes: [...notes, ...formula.notes] });
    // degradation: caller-diagnoses. It gets the reason and keeps the source visible.
  } catch (e) {
    return { ok: false, reason: e instanceof RangeError ? "it is nested too deeply" : e instanceof Error ? e.message : String(e) };
  }
}

/** Labels mean nothing to one equation alone. `resolveEquations` turns them into numbers first. */
function withoutLabels(tex: string): { source: string; notes: string[] } {
  const notes: string[] = [];
  const source = tex
    .replace(/\\label\s*\{[^{}]*\}/g, "")
    .replace(/\\(?:eq)?ref\s*\{([^{}]*)\}/g, (_, label: string) => {
      notes.push(`the reference to "${label}" is shown by its name, because no equation has that label`);
      return `\\text{(${label.replace(/[_#$%&^~]/g, "\\$&")})}`;
    });
  return { source, notes };
}
