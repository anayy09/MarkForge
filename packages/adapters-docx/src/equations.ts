/** Word equations to TeX, keeping the original markup so Word to Word loses nothing. */
import { DiagnosticCode, type AnyNode } from "@markforge/ir";
import { ommlToTex } from "@markforge/math";
import { serializeElement, textOf, type XmlElement } from "@markforge/ooxml";
import type { Piece } from "./pieces.js";
import type { ParseState } from "./state.js";

/**
 * `inlineMath`, or an `equationBlock` holding the markup when there is no TeX for it. The
 * paragraph decides what becomes of each: alone on a line, or part of a sentence.
 */
export function mathNode(el: XmlElement, state: ParseState, display: boolean): Piece {
  const omml = serializeElement(el);
  const result = ommlToTex(el);
  if (!result.ok) {
    return { kind: "node", node: { type: "equationBlock", notation: "omml", source: omml, reason: result.reason, text: textOf(el) } };
  }
  if (result.notes.length > 0) {
    const notes = [...new Set(result.notes)].join("; ");
    state.tally(DiagnosticCode.DOCX_EQUATION_PARTIAL, "m:oMath", false, (n) =>
      `${n === 1 ? "An equation was" : `${n} equations were`} converted with small changes: ${notes}.`, notes);
  }
  const node: AnyNode = { type: "inlineMath", value: result.value.trim(), omml };
  if (display) node["display"] = true;
  return { kind: "node", node };
}

/** An equation on a line of its own. */
export function displayMath(node: AnyNode, state: ParseState): AnyNode {
  if (node.type === "equationBlock") {
    report(node, state);
    return { type: "equationBlock", notation: "omml", source: node["source"] };
  }
  return { type: "math", value: node["value"], omml: node["omml"] };
}

/** An equation with no TeX, inside a sentence: its characters, and a word about it. */
export function mathAsText(node: AnyNode, state: ParseState): AnyNode {
  report(node, state);
  return { type: "text", value: String(node["text"] ?? "") };
}

function report(node: AnyNode, state: ParseState): void {
  const reason = String(node["reason"] ?? "unknown reason");
  if (String(node["text"] ?? "").trim() === "") return;
  state.tally(DiagnosticCode.RENDER_EQUATION_AS_TEXT, "m:oMath", true, (n) =>
    `${n === 1 ? "An equation" : `${n} equations`} could not be converted (${reason}), so only the characters are kept. ` +
    `Check ${n === 1 ? "it" : "them"} against the Word file.`, reason);
}
