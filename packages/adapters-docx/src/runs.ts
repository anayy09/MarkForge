/**
 * One `w:r`: its text and objects, each with the formatting the run carries.
 *
 * Adapter rule A5 (record, do not infer) shapes what counts as a mark. Bold comes from the
 * run or from its character style, never from the paragraph style: a Heading 1 style is bold,
 * and reading that as emphasis would give `# **Title**`.
 */
import { DiagnosticCode, type AnyNode, type StyleEvidence } from "@markforge/ir";
import {
  attr,
  boolVal,
  childElements,
  childNamed,
  readProperties,
  resolveThemeFont,
  textOf,
  val,
  type XmlElement,
} from "@markforge/ooxml";
import { drawingPieces } from "./drawing.js";
import { mathNode } from "./equations.js";
import type { Piece } from "./pieces.js";
import type { ParseState } from "./state.js";
import { symbolFor, symbolText } from "./symbols.js";

type Font = NonNullable<StyleEvidence["font"]>;

export interface RunContext {
  state: ParseState;
  /** What the paragraph's style and defaults give a run that says nothing. */
  paragraphFont: Font;
  inLink: boolean;
  /** Inside a tracked deletion, where the text is in `w:delText`. */
  deleted: boolean;
  blocks: (container: XmlElement) => AnyNode[];
}

const MONOSPACE =
  /\b(mono|monospace|monospaced|consolas|courier|menlo|monaco|inconsolata|typewriter|hack|fira code|source code pro|cascadia code|lucida console|letter gothic|ocr a|fixedsys|terminal)\b/i;

export const isMonospace = (family: string | undefined): boolean => family !== undefined && MONOSPACE.test(family);

/** Names given to inline code by Word, Pandoc, LibreOffice and us. */
const CODE_CHARACTER_STYLE =
  /^(verbatim char|html code|html sample|html keyboard|html typewriter|source text|source code char|inline code|code|code char|teletype)$/;

/** The run's own properties, then its character style's, nearest first. */
function propertySources(state: ParseState, rPr: XmlElement | undefined): { sources: XmlElement[]; styleNames: string[] } {
  const sources: XmlElement[] = rPr ? [rPr] : [];
  const styleNames: string[] = [];
  const seen = new Set<string>();
  let id = val(rPr ? childNamed(rPr, "rStyle") : undefined);
  while (id !== undefined && !seen.has(id)) {
    seen.add(id);
    const style = state.characterStyles.get(id);
    if (!style) break;
    styleNames.push(style.name);
    if (style.rPr) sources.push(style.rPr);
    id = style.basedOn;
  }
  return { sources, styleNames };
}

interface RunFormat {
  marks: string[];
  code: boolean;
  inlineCode: boolean;
  font: Font;
  direct: boolean;
  hidden: boolean;
  /** The face named for symbols, when it is one whose letters are pictures. */
  symbolFont: string | undefined;
}

function runFormat(rPr: XmlElement | undefined, ctx: RunContext): RunFormat {
  const { sources, styleNames } = propertySources(ctx.state, rPr);
  const find = (local: string): XmlElement | undefined => {
    for (const s of sources) {
      const found = childNamed(s, local);
      if (found) return found;
    }
    return undefined;
  };
  const on = (local: string): boolean => boolVal(find(local)) === true;

  const own: Font = {};
  for (const s of [...sources].reverse()) Object.assign(own, readProperties(undefined, s).font);
  const family = resolveThemeFont(own.family, ctx.state.cascade.theme);
  if (family !== undefined) own.family = family;
  const font = { ...ctx.paragraphFont, ...own };

  const inlineCode = styleNames.some((n) => CODE_CHARACTER_STYLE.test(n));
  const code =
    inlineCode ||
    (isMonospace(font.family) && !isMonospace(ctx.paragraphFont.family) && !ctx.state.bodyIsMonospace);

  const marks: string[] = [];
  if (on("b")) marks.push("strong");
  if (on("i")) marks.push("emphasis");
  if (on("strike") || on("dstrike")) marks.push("delete");
  if (!code) {
    if (own.highlight !== undefined) marks.push(`highlight:${own.highlight}`);
    // Every link is underlined, so inside one the line means nothing.
    const u = find("u");
    const isLinkStyle = styleNames.some((n) => n === "hyperlink" || n === "followedhyperlink");
    if (u && (val(u) ?? "single") !== "none" && !ctx.inLink && !isLinkStyle) marks.push("underline");
    if (on("smallCaps")) marks.push("smallCaps");
    const align = val(find("vertAlign"));
    if (align === "subscript") marks.push("subscript");
    if (align === "superscript") marks.push("superscript");
  }

  return {
    marks,
    code,
    inlineCode,
    font,
    direct: Object.keys(own).length > 0,
    hidden: on("vanish") || on("specVanish"),
    symbolFont: symbolFor(own.family),
  };
}

export function runPieces(r: XmlElement, ctx: RunContext): Piece[] {
  const { state } = ctx;
  const format = runFormat(childNamed(r, "rPr"), ctx);
  const out: Piece[] = [];
  const text = (value: string): void => {
    if (value === "") return;
    if (format.hidden) {
      if (value.trim() !== "") {
        state.tally(DiagnosticCode.DOCX_UNKNOWN_ELEMENT, "w:vanish", true, () =>
          "The document contains hidden text, which Word does not show or print. It was left out.");
      }
      return;
    }
    out.push({ kind: "text", value, marks: [...format.marks], code: format.code, ...(format.inlineCode ? { inlineCode: true as const } : {}), font: format.font, direct: format.direct });
  };

  // In order: a run can hold text, a line break and more text, and reading the text first is
  // what once turned "Regards,<break>Jane" into "Regards,Jane<break>".
  for (const child of childElements(r)) {
    switch (child.local) {
      case "t":
      case "delText":
        text(format.symbolFont ? glyphs(state, format.symbolFont, textOf(child)) : textOf(child));
        break;
      case "tab":
      case "ptab":
        text("\t");
        break;
      case "noBreakHyphen":
        text("\u2011");
        break;
      case "softHyphen":
        text("\u00ad");
        break;
      case "cr":
        out.push({ kind: "break", marks: [...format.marks] });
        break;
      case "br": {
        const type = attr(child, "type");
        if (type === "page") out.push({ kind: "block", nodes: [{ type: "pageBreak" }], place: "split" });
        else if (type === "column") out.push({ kind: "block", nodes: [{ type: "columnBreak" }], place: "split" });
        else out.push({ kind: "break", marks: [...format.marks] });
        break;
      }
      case "sym": {
        const code = Number.parseInt(attr(child, "char") ?? "", 16);
        if (!Number.isFinite(code)) break;
        const family = attr(child, "font");
        text(glyphs(state, symbolFor(family) ?? family ?? "an unnamed font", String.fromCharCode(code)));
        break;
      }
      case "ruby": {
        const part = (name: string): string => textOf(childNamed(child, name) ?? { name: "", local: "", attrs: {}, children: [] });
        text(part("rubyBase"));
        if (part("rt").trim() !== "") text(`(${part("rt")})`);
        state.tally(DiagnosticCode.DOCX_UNKNOWN_ELEMENT, "w:ruby", false, () =>
          "Pronunciation guides above the text were written in brackets after the word.");
        break;
      }
      case "footnoteReference":
      case "endnoteReference": {
        const id = attr(child, "id");
        if (id === undefined) break;
        const identifier = `${child.local === "footnoteReference" ? "fn" : "en"}${id}`;
        if (!state.citedNotes.includes(identifier)) state.citedNotes.push(identifier);
        const label = String(state.citedNotes.indexOf(identifier) + 1);
        out.push({ kind: "node", node: { type: "footnoteReference", identifier, label } });
        break;
      }
      case "commentReference": {
        const id = attr(child, "id");
        // With a range, the range already wraps the text. Without one this is a point comment.
        if (id !== undefined && !state.anchoredComments.has(id)) {
          state.anchoredComments.add(id);
          const node = commentNode(state, id);
          if (node) out.push({ kind: "group", node, children: [], marks: [] });
        }
        break;
      }
      case "drawing":
      case "pict":
      case "object":
      case "AlternateContent":
        for (const piece of drawingPieces(child, ctx)) out.push(piece);
        break;
      case "oMath":
      case "oMathPara":
        out.push(mathNode(child, state, false));
        break;
      default:
        break;
    }
  }
  return out;
}

/** Ordinary characters for symbol-font text, with a square and a notice for any that has none. */
function glyphs(state: ParseState, font: string, value: string): string {
  return (symbolFor(font) === undefined ? value : symbolText(font, value)).replace(/[\ue000-\uf8ff]/g, () => {
    state.tally(DiagnosticCode.DOCX_UNKNOWN_ELEMENT, "w:sym", true, (n) =>
      `${n === 1 ? "A symbol" : `${n} symbols`} from the font ${font} ${n === 1 ? "has" : "have"} no ordinary character. ` +
      `A small square (\u25a1) marks each place.`, font);
    return "\u25a1";
  });
}

export function commentNode(state: ParseState, id: string): AnyNode | undefined {
  const record = state.comments.get(id);
  if (!record) return undefined;
  const node: AnyNode = { type: "comment", commentId: id, resolved: false, body: record.body, children: [] };
  if (record.author !== undefined) node["author"] = record.author;
  if (record.date !== undefined) node["date"] = record.date;
  state.locators.set(node, record.locator);
  return node;
}

/** The state of a checkbox content control, or `undefined` when the control is something else. */
export function checkboxState(sdtPr: XmlElement | undefined): boolean | undefined {
  const box = sdtPr ? childNamed(sdtPr, "checkbox") : undefined;
  return box ? boolVal(childNamed(box, "checked")) === true : undefined;
}
