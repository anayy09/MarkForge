/** The one place that calls Temml: TeX in, a MathML element out, or a reason in plain words. */
import { parseXml, type XmlElement } from "@markforge/ooxml";
import temml from "temml";
import { extractDefinitions } from "./definitions.js";

/** Longer than any real equation. Past this Word and Typst take seconds over one formula. */
const MAX_LENGTH = 10_000;
/** With at most `MAX_EXPANSIONS` uses, this is what bounds the text a macro bomb can produce. */
const MAX_LENGTH_WITH_DEFINITIONS = 2_000;
const MAX_EXPANSIONS = 1_000;
const MAX_DEPTH = 60;
/** Characters of MathML. Short TeX can still expand to millions through its own commands. */
const MAX_MARKUP = 1_000_000;

/** Environments TeX allows only on a line of their own. */
const DISPLAY_ONLY = /\\begin\s*\{(?:equation|align|alignat|gather|multline|CD)\*?\}|\\tag\b/;

export type MathMlResult = { ok: true; math: XmlElement; markup: string } | { ok: false; reason: string };

export function texToMathMl(source: string, options: { display?: boolean; macros?: Record<string, string> }): MathMlResult {
  // Control characters are not allowed in XML, so they could make a whole document unreadable.
  const clean = source.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]|\p{Surrogate}/gu, "");
  if (clean.length > MAX_LENGTH) {
    return { ok: false, reason: `it is ${clean.length} characters long, and the limit is ${MAX_LENGTH}` };
  }
  const { tex, macros } = extractDefinitions(clean);
  if (tex.length !== clean.length && clean.length > MAX_LENGTH_WITH_DEFINITIONS) {
    return { ok: false, reason: "it defines its own commands and is too long to expand safely" };
  }
  if (tex.trim() === "") {
    return { ok: false, reason: clean.trim() === "" ? "the equation is empty" : "it only defines commands and has nothing to show" };
  }
  if (depthOf(tex) > MAX_DEPTH) return { ok: false, reason: "it is nested too deeply" };

  try {
    const markup = temml.renderToString(tex.replace(/\\(begin|end)\s*\{eqnarray\*?\}/g, (_, end: string) => (end === "begin" ? "\\begin{array}{rcl}" : "\\end{array}")), {
      xml: true,
      displayMode: options.display === true || DISPLAY_ONLY.test(tex),
      throwOnError: true,
      trust: false,
      maxExpand: MAX_EXPANSIONS,
      // Temml writes `\gdef` definitions into this object, so it must not be the caller's own.
      macros: { ...options.macros, ...macros },
    });
    if (markup.length > MAX_MARKUP) return { ok: false, reason: "its commands expand to far more than one equation" };
    const math = parseXml(markup.replace(/&nbsp;/g, "\u00a0"));
    return { ok: true, math, markup };
  } catch (e) {
    // degradation: reported — the reason goes to the caller, which keeps the source visible.
    return { ok: false, reason: plainReason(e) };
  }
}

/** Deepest nesting of braces and environments. Checked first because Temml recurses on it. */
function depthOf(tex: string): number {
  let depth = 0;
  let deepest = 0;
  for (const [token] of tex.matchAll(/\\(?:begin|end|left|right)(?![a-zA-Z])|\\.|[{}]/gs)) {
    if (token === "{" || token === "\\begin" || token === "\\left") deepest = Math.max(deepest, ++depth);
    else if (token === "}" || token === "\\end" || token === "\\right") depth--;
  }
  return deepest;
}

function plainReason(e: unknown): string {
  if (e instanceof RangeError) return "it is nested too deeply";
  const message = (e instanceof Error ? e.message : String(e)).split("\n")[0]!.replace(/ at (?:position \d+|end of input):.*$/s, "").trim();
  const named = /^(?:Unsupported function name: |No such environment: )(.+)$/.exec(message)?.[1];
  if (/^Unsupported function name/.test(message)) return `the command ${named} is not known`;
  if (/^No such environment/.test(message)) return `the environment "${named}" is not known`;
  if (/^Too many expansions/.test(message)) return "its commands expand without end";
  if (/^Double (?:super|sub)script/.test(message)) return "one symbol has two superscripts or two subscripts";
  if (/^Expected '\\right'/.test(message)) return "a \\left has no matching \\right";
  if (/^Expected 'EOF', got '&'/.test(message)) return "an & is outside a table or an aligned block";
  if (/^Expected 'EOF', got/.test(message)) return `there is an unexpected ${/got '(.+)'/.exec(message)?.[1]}`;
  if (/^(?:Unexpected end of input|Expected .*got 'EOF'|Expected & or)/.test(message)) return "it ends before everything in it is closed";
  return message;
}
