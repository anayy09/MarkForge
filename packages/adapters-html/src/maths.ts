/** Equations in a page, back to TeX. */
import { ommlToTex } from "@markforge/math";
import { classesOf, descendants, isElement, isText, textOf, type HtmlElement, type HtmlNode } from "./parse.js";

export interface PageMath {
  tex: string;
  display: boolean;
}

/**
 * Reads a `<math>` element. The TeX its author typed is used when the page still carries it,
 * as KaTeX, Pandoc, Wikipedia and our own output do. Otherwise it is rebuilt from the MathML.
 */
export function readMathml(el: HtmlElement): PageMath | undefined {
  const display = el.attrs["display"] === "block" || el.attrs["mode"] === "display";
  const annotation = descendants(el, (e) => (e.tag === "annotation" || e.tag === "annotation-xml") && /tex/i.test(e.attrs["encoding"] ?? ""))[0];
  const stated = annotation ? textOf(annotation) : el.attrs["alttext"];
  const tex = (stated !== undefined && stated.trim() !== "" ? unwrapDisplayStyle(stated) : rowToTex(el.children)).trim();
  return tex === "" ? undefined : { tex, display };
}

/** Wikipedia wraps every formula in `{\displaystyle ...}`. */
function unwrapDisplayStyle(tex: string): string {
  const m = /^\{\\(?:display|text)style\s([\s\S]*)\}$/.exec(tex.trim());
  return m ? m[1]! : tex;
}

/** TeX held as text: Pandoc's `\(x\)`, MathJax 2 scripts, KaTeX sources. */
export function readTexText(text: string, display: boolean): PageMath | undefined {
  const t = text.trim();
  const m = /^\\\[([\s\S]*)\\\]$|^\$\$([\s\S]*)\$\$$|^\\\(([\s\S]*)\\\)$|^\$([\s\S]*)\$$/.exec(t);
  const tex = (m ? (m[1] ?? m[2] ?? m[3] ?? m[4])! : t).trim();
  if (tex === "") return undefined;
  return { tex, display: display || (m !== null && (m[1] !== undefined || m[2] !== undefined)) };
}

/**
 * The equation Word puts in a comment beside a picture of it. Word's HTML writes the letters
 * straight into `m:r` and wraps them in styling, neither of which is legal in a .docx.
 */
export function readWordMath(comment: string): PageMath | undefined {
  if (!/^\[if gte msEquation/i.test(comment)) return undefined;
  const xml = comment
    .replace(/^[^>]*>/, "")
    .replace(/<!\[endif\]$/i, "")
    .replace(/<\/?(?!\/?m:)[a-z!][^>]*>/gi, "")
    .replace(/>([^<]+)<\/m:r>/g, (_, t: string) => `><m:t>${t.replace(/\s*\n\s*/g, " ")}</m:t></m:r>`);
  const root = /<m:oMathPara[\s>]/.test(xml) ? "m:oMathPara" : "m:oMath";
  const from = xml.indexOf(`<${root}`);
  const to = xml.lastIndexOf(`</${root}>`);
  if (from === -1 || to === -1) return undefined;
  const result = ommlToTex(xml.slice(from, to + root.length + 3));
  return result.ok ? { tex: result.value.trim(), display: root === "m:oMathPara" } : undefined;
}

// --- MathML to TeX ----------------------------------------------------------
// For MathJax 3 and 4, which leave MathML in the page and no TeX. Symbols stay as the Unicode
// characters they are: every TeX engine a Markdown reader uses accepts them.

const FUNCTIONS = new Set("sin cos tan cot sec csc arcsin arccos arctan sinh cosh tanh coth log ln lg exp lim limsup liminf max min sup inf det gcd dim ker hom arg deg Pr".split(" "));
const ACCENTS = new Map([["^", "hat"], ["ˆ", "hat"], ["~", "tilde"], ["˜", "tilde"], ["¯", "bar"], ["‾", "overline"], ["_", "underline"], ["→", "vec"], ["⃗", "vec"], ["˙", "dot"], ["¨", "ddot"], ["⏞", "overbrace"], ["⏟", "underbrace"]]);
const VARIANTS = new Map([["bold", "mathbf"], ["double-struck", "mathbb"], ["script", "mathcal"], ["fraktur", "mathfrak"], ["sans-serif", "mathsf"], ["monospace", "mathtt"], ["bold-italic", "boldsymbol"]]);
const OPERATORS = new Map([["{", "\\{"], ["}", "\\}"], ["−", "-"], ["‖", "\\|"], ["\u2061", ""], ["\u2062", ""], ["\u2063", ""], ["\u2064", ""], ["∑", "\\sum"], ["∏", "\\prod"], ["∫", "\\int"], ["#", "\\#"], ["%", "\\%"], ["&", "\\&"], ["$", "\\$"], ["_", "\\_"], ["\\", "\\backslash"]]);

const elements = (nodes: HtmlNode[]): HtmlElement[] => nodes.filter(isElement);

/** Joins parts, with a space where `\alpha` would otherwise swallow the next letter. */
const join = (parts: string[]): string =>
  parts.reduce((a, b) => (/\\[a-zA-Z]+$/.test(a) && /^[a-zA-Z]/.test(b) ? `${a} ${b}` : a + b), "");

const rowToTex = (nodes: HtmlNode[]): string => join(elements(nodes).map(toTex));

const group = (el: HtmlElement | undefined): string => `{${el ? toTex(el) : ""}}`;

function base(el: HtmlElement | undefined): string {
  const s = el ? toTex(el) : "";
  return /^(?:.|\\[a-zA-Z]+)$/su.test(s) ? s : `{${s}}`;
}

function toTex(el: HtmlElement): string {
  const kids = elements(el.children);
  const [a, b, c] = kids;
  switch (el.tag) {
    case "mi": case "mn": {
      const t = textOf(el).trim();
      if (FUNCTIONS.has(t)) return `\\${t}`;
      const variant = VARIANTS.get(el.attrs["mathvariant"] ?? "");
      if (variant) return `\\${variant}{${t}}`;
      return el.tag === "mi" && /^[a-zA-Z]{2,}$/.test(t) ? `\\mathrm{${t}}` : t;
    }
    case "mo": {
      const t = textOf(el).trim();
      return OPERATORS.get(t) ?? (FUNCTIONS.has(t) ? `\\${t}` : t);
    }
    case "mtext": case "ms": {
      const t = textOf(el).replace(/\u00a0/g, " ");
      return t.trim() === "" ? (t === "" ? "" : "\\ ") : `\\text{${t.replace(/[\\{}$%#_&]/g, "\\$&")}}`;
    }
    case "mspace": return "\\,";
    case "msup": return `${base(a)}^${group(b)}`;
    case "msub": return `${base(a)}_${group(b)}`;
    case "msubsup": case "munderover": return `${base(a)}_${group(b)}^${group(c)}`;
    case "mfrac": return `\\frac${group(a)}${group(b)}`;
    case "msqrt": return `\\sqrt{${rowToTex(el.children)}}`;
    case "mroot": return `\\sqrt[${b ? toTex(b) : ""}]${group(a)}`;
    case "mover": case "munder": {
      const accent = b ? ACCENTS.get(textOf(b).trim()) : undefined;
      if (accent) return `\\${accent}${group(a)}`;
      return `${base(a)}${el.tag === "mover" ? "^" : "_"}${group(b)}`;
    }
    case "mfenced": {
      const open = el.attrs["open"] ?? "(";
      const close = el.attrs["close"] ?? ")";
      return `\\left${OPERATORS.get(open) ?? (open || ".")}${kids.map(toTex).join(",")}\\right${OPERATORS.get(close) ?? (close || ".")}`;
    }
    case "mtable":
      return `\\begin{matrix}${kids.map((row) => elements(row.children).filter((d) => d.tag === "mtd").map((d) => rowToTex(d.children)).join(" & ")).join(" \\\\ ")}\\end{matrix}`;
    case "annotation": case "annotation-xml": case "mphantom": return "";
    case "semantics": return a ? toTex(a) : "";
    default: return kids.length > 0 ? rowToTex(el.children) : el.children.filter(isText).map((t) => t.text.trim()).join("");
  }
}

/** Wrappers whose content is one formula, spelled several ways side by side. */
export const isMathWrapper = (el: HtmlElement): boolean =>
  classesOf(el).some((c) => c === "mwe-math-element" || c === "katex" || c === "katex-display" || c === "math" || c === "math-inline" || c === "math-display") || el.tag === "mjx-container";
