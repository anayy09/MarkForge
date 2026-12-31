/**
 * Paragraphs and tables, and the containers Word has no element for.
 *
 * To Word a document is a flat row of paragraphs. A list is some paragraphs that share a
 * numbering definition; a quote, an alert and a code block are paragraphs in a named style;
 * a second paragraph inside a list item is one whose indent lines up with the item's text.
 * So each block is first described on its own (`Block`), and `assemble` then rebuilds the
 * nesting from numbering, style and indent.
 */
import { DiagnosticCode, tableCell as makeCell, type AnyNode, type StyleEvidence } from "@markforge/ir";
import {
  attr,
  DEEPEST_LEVEL,
  boolVal,
  childElements,
  childNamed,
  childrenNamed,
  descendantsNamed,
  intVal,
  readProperties,
  resolveListItem,
  resolveStyle,
  table as lookup,
  textOf,
  val,
  type ListItemInfo,
  type ListNumber,
  type XmlElement,
} from "@markforge/ooxml";
import { assemble, type Block } from "./assemble.js";
import { chosenBranch } from "./drawing.js";
import { displayMath, mathAsText } from "./equations.js";
import { paragraphPieces, reportMoved, reportPlaceholder } from "./inline.js";
import { buildInline, dropWholeMarks, isBlank, textPieces, verbatim, type Piece } from "./pieces.js";
import { isMonospace } from "./runs.js";
import type { ParseState } from "./state.js";
import { hasInnerTab, joinTabRows, tabRow } from "./tabs.js";

/** Lower case with spaces, hyphens and underscores removed, so `HTML Preformatted` and `html-pre` compare. */
const normalised = (name: string | undefined): string => (name ?? "").toLowerCase().replace(/[\s_-]+/g, "");

const QUOTE = new Set(["blocktext", "quote", "intensequote", "blockquote", "quotations"]);
const CODE = new Set(["sourcecode", "code", "codeblock", "preformatted", "preformattedtext", "htmlpreformatted", "htmlpre"]);
const CALLOUT = /^callout(note|tip|important|warning|caution)?$/;

export interface ContainerContext {
  /** Inside a table cell, where a typewriter face on its own is a value, not a listing. */
  inCell?: boolean;
}

export function parseBlocks(container: XmlElement, state: ParseState, path: string, context: ContainerContext = {}): AnyNode[] {
  const read = readBlocks(childElements(container), state, path, context);
  const { blocks, lines } = joinTabRows(read, (table, first) => {
    state.evidence.set(table, { origin: "styleCascade" });
    state.locators.set(table, state.locators.get(first) ?? path);
  });
  for (let i = 0; i < lines; i += 1) {
    state.tally(DiagnosticCode.NORM_WHITESPACE_COLLAPSED, "w:tabs", false, (n) => `${n} lines set in columns with the Tab key were read as a table.`, "table");
  }
  for (const b of blocks) {
    if (b.tabbed) {
      state.tally(DiagnosticCode.NORM_WHITESPACE_COLLAPSED, "w:tab", false, (n) =>
        `${n === 1 ? "One line has" : `${n} lines have`} tabs between words. Each tab became a space, so anything they lined up no longer is.`);
    }
  }
  return assemble(blocks, () =>
    state.tally(DiagnosticCode.RENDER_DEPTH_CLAMPED, "w:ind", false, (n) =>
      `${n === 1 ? "A paragraph is" : `${n} paragraphs are`} nested more than nine levels deep and ${n === 1 ? "was" : "were"} kept at the ninth.`));
}

/** A paragraph whose end was deleted, or a drop cap: its content belongs to the next one. */
interface Carried {
  pieces: Piece[];
  bookmarks: string[];
}

function readBlocks(elements: XmlElement[], state: ParseState, path: string, context: ContainerContext): Block[] {
  const out: Block[] = [];
  let carried: Carried = { pieces: [], bookmarks: [] };
  const flat = flatten(elements, state);

  flat.forEach((el, index) => {
    const locator = `${path}/${el.name}[${index}]`;
    switch (el.local) {
      case "p": {
        const next = flat[index + 1];
        const result = readParagraph(el, state, locator, context, carried, next?.local === "p");
        carried = result.carried;
        out.push(...result.blocks);
        return;
      }
      case "tbl": {
        const layout = layoutCells(el, state);
        if (layout) {
          state.tally(DiagnosticCode.DOCX_TEXTBOX_FLATTENED, "w:tbl", false, (n) =>
            `${n === 1 ? "A table without lines that only placed text side by side was" : `${n} tables without lines that only placed text side by side were`} taken apart. The columns now follow one another.`);
          layout.forEach((tc, i) => {
            const nodes = parseBlocks(tc, state, `${locator}/tc[${i}]`);
            if (nodes.length > 0) out.push({ kind: "other", nodes, indent: 0, indentIsDirect: false });
          });
          return;
        }
        const node = parseTable(el, state, locator);
        if (node === undefined) return;
        const tblPr = childNamed(el, "tblPr");
        const indent = tblPr ? Number.parseInt(attr(childNamed(tblPr, "tblInd") ?? tblPr, "w") ?? "0", 10) : 0;
        out.push({ kind: "table", nodes: [node], indent: Number.isFinite(indent) ? indent / 20 : 0, indentIsDirect: true });
        return;
      }
      case "bookmarkStart": {
        const name = attr(el, "name");
        if (name !== undefined) carried.bookmarks.push(name);
        return;
      }
      case "tableOfContents":
        out.push({ kind: "other", nodes: [{ type: "tableOfContents", minLevel: 1, maxLevel: 3 }], indent: 0, indentIsDirect: false });
        return;
      default: {
        // Adapter rule A6: keep the words, say what they were in.
        const words = textOf(el).replace(/\s+/g, " ").trim();
        state.tally(DiagnosticCode.DOCX_UNKNOWN_ELEMENT, el.name, true, (n) =>
          `${n === 1 ? "A part" : `${n} parts`} of the document (${el.name}) ${n === 1 ? "is" : "are"} of a kind MarkForge does not know. ` +
          (words === "" ? "There were no words in it to keep." : "The words were kept without their formatting."));
        if (words === "") return;
        const node: AnyNode = { type: "paragraph", children: [{ type: "text", value: words }] };
        state.locators.set(node, locator);
        out.push({ kind: "paragraph", nodes: [node], indent: 0, indentIsDirect: false });
      }
    }
  });
  return out;
}

const IGNORED_BLOCKS = new Set([
  "sectPr", "bookmarkEnd", "tcPr", "trPr", "tblPr", "tblGrid", "tblPrEx", "pPr", "rPr", "proofErr", "permStart", "permEnd",
  "commentRangeStart", "commentRangeEnd", "moveFromRangeStart", "moveFromRangeEnd", "moveToRangeStart", "moveToRangeEnd",
  "customXmlInsRangeStart", "customXmlInsRangeEnd", "customXmlDelRangeStart", "customXmlDelRangeEnd",
  "customXmlMoveFromRangeStart", "customXmlMoveFromRangeEnd", "customXmlMoveToRangeStart", "customXmlMoveToRangeEnd",
  "customXmlPr", "sdtPr", "sdtEndPr", "smartTagPr",
]);

/** Replaces wrappers (content controls, custom XML, tracked blocks) by what is in them. */
function flatten(elements: XmlElement[], state: ParseState): XmlElement[] {
  return elements.flatMap((el): XmlElement[] => {
    if (IGNORED_BLOCKS.has(el.local)) return [];
    switch (el.local) {
      case "sdt": {
        const properties = childNamed(el, "sdtPr");
        const gallery = properties ? val(descendantsNamed(properties, "docPartGallery")[0]) : undefined;
        const content = childNamed(el, "sdtContent");
        if (!content) return [];
        // Normally a TOC field inside says so. Some programs write the entries without one.
        if (gallery === "Table of Contents" && !hasContentsField(content)) return [{ ...el, name: "w:sdt", local: "tableOfContents" }];
        if (properties && childNamed(properties, "showingPlcHdr")) {
          reportPlaceholder(state);
          return [];
        }
        const inner = flatten(childElements(content), state);
        // The word "Contents" above the entries is part of what Word generates.
        return gallery === "Table of Contents" ? inner.filter((p) => !isContentsTitle(p, state)) : inner;
      }
      case "customXml":
      case "smartTag":
      case "ins":
      case "moveTo":
        return flatten(childElements(el), state);
      case "del":
        return [];
      case "moveFrom":
        reportMoved(state);
        return [];
      case "AlternateContent": {
        const branch = chosenBranch(el);
        return branch ? flatten(childElements(branch), state) : [];
      }
      case "oMathPara":
      case "oMath":
        return [{ ...el, name: "w:p", local: "p", attrs: {}, children: [el] }];
      default:
        return [el];
    }
  });
}

function isContentsTitle(p: XmlElement, state: ParseState): boolean {
  const pPr = childNamed(p, "pPr");
  const id = val(pPr ? childNamed(pPr, "pStyle") : undefined);
  return id !== undefined && normalised(state.cascade.styles[id]?.name ?? id) === "tocheading" && !hasContentsField(p);
}

const hasContentsField = (el: XmlElement): boolean =>
  descendantsNamed(el, "instrText").some((i) => /\bTOC\b/.test(textOf(i))) ||
  descendantsNamed(el, "fldSimple").some((f) => /^\s*TOC\b/.test(attr(f, "instr") ?? ""));

interface Paragraph {
  evidence: StyleEvidence;
  styleName: string;
  /** Left edge of the text, in points. */
  indent: number;
  indentIsDirect: boolean;
  styleIndent: number;
  list?: { info: ListItemInfo; number: ListNumber };
  headingLevel?: number;
}

function describeParagraph(p: XmlElement, state: ParseState): Paragraph {
  const pPr = childNamed(p, "pPr");
  const named = val(pPr ? childNamed(pPr, "pStyle") : undefined);
  const styleId = named ?? state.defaultParagraphStyle;
  const resolved = resolveStyle(state.cascade, {
    ...(styleId !== undefined ? { styleId } : {}),
    pPr,
    rPr: pPr ? childNamed(pPr, "rPr") : undefined,
  });
  if (resolved.brokenChain && named !== undefined) {
    state.undefinedStyles.add(named);
  }
  const { evidence } = resolved;
  const asked = intVal(childNamed((pPr && childNamed(pPr, "numPr")) ?? p, "ilvl")) ?? 0;
  if (asked > DEEPEST_LEVEL) {
    state.tally(DiagnosticCode.RENDER_DEPTH_CLAMPED, "w:ilvl", false, (n) =>
      `${n === 1 ? "A list item asks" : `${n} list items ask`} for a level Word does not have and ${n === 1 ? "was" : "were"} kept at the ninth, the deepest.`);
  }
  const direct = readProperties(pPr, undefined);
  const styleOnly = styleId === undefined ? undefined : resolveStyle(state.cascade, { styleId }).evidence;
  const out: Paragraph = {
    evidence,
    styleName: normalised(evidence.sourceStyleName ?? styleId),
    indent: evidence.paragraph?.indentLeftPt ?? 0,
    indentIsDirect: direct.paragraph?.indentLeftPt !== undefined,
    styleIndent: styleOnly?.paragraph?.indentLeftPt ?? 0,
  };

  const byName = /^heading([1-9])$/.exec(out.styleName);
  if (out.styleName === "title") out.headingLevel = 1;
  else if (evidence.outlineLevel !== undefined && evidence.outlineLevel <= 8) out.headingLevel = evidence.outlineLevel + 1;
  else if (evidence.outlineLevel === undefined && byName) out.headingLevel = Number(byName[1]);

  const numId = evidence.numbering?.numId;
  if (numId !== undefined) {
    const linked = styleId === undefined ? undefined : state.numbering.styleLevels[numId]?.[styleId];
    const ilvl = direct.numbering?.ilvl ?? (direct.numbering?.numId !== undefined ? 0 : (linked ?? evidence.numbering?.ilvl ?? 0));
    const info = resolveListItem(state.numbering, numId, ilvl);
    if (info) {
      out.list = { info, number: state.counter.next(numId, ilvl) };
      noteUnusualNumber(out, ilvl, state);
    }
  }
  return out;
}

/** Letters and numerals one level down are how Word numbers every nested list, so they pass. */
function noteUnusualNumber(para: Paragraph, ilvl: number, state: ParseState): void {
  const label = para.list?.number.label ?? "";
  if (label === "" || para.headingLevel !== undefined || state.unusualNumbers.includes(label)) return;
  const compound = (para.list!.info.levelText?.match(/%\d/g) ?? []).length > 1;
  if (compound || (ilvl === 0 && !/^\d+[.)]?$/.test(label))) state.unusualNumbers.push(label);
}

function readParagraph(
  p: XmlElement,
  state: ParseState,
  locator: string,
  context: ContainerContext,
  carried: Carried,
  paragraphFollows: boolean,
): { blocks: Block[]; carried: Carried } {
  const none: Carried = { pieces: [], bookmarks: [] };
  const pPr = childNamed(p, "pPr");
  const mark = pPr ? childNamed(pPr, "rPr") : undefined;

  // Deleting a paragraph with Track Changes on deletes its end mark, which joins what is left
  // of it to the next paragraph. Reading it any other way leaves a blank line behind.
  const endDeleted = mark !== undefined && (childNamed(mark, "del") !== undefined || childNamed(mark, "moveFrom") !== undefined);
  const dropCap = pPr ? /^(drop|margin)$/.test(attr(childNamed(pPr, "framePr") ?? pPr, "dropCap") ?? "") : false;
  const merges = paragraphFollows && (endDeleted || dropCap);

  // Before the paragraph is described: only a paragraph that survives takes a list number.
  const para = merges ? describeWithoutNumber(p, state) : describeParagraph(p, state);
  const paragraphFont = resolveStyle(state.cascade, {
    ...(para.evidence.sourceStyleId !== undefined ? { styleId: para.evidence.sourceStyleId } : {}),
  }).evidence.font ?? {};
  let extra = 0;
  const read = paragraphPieces(p, {
    state,
    paragraphFont,
    blocks: (el) => parseBlocks(el, state, `${locator}/text[${extra++}]`),
  });

  if (merges) {
    if (dropCap) for (const piece of textPieces(read.pieces)) piece.font = paragraphFont;
    return {
      blocks: [],
      carried: { pieces: [...carried.pieces, ...read.pieces], bookmarks: [...carried.bookmarks, ...read.bookmarks] },
    };
  }
  const pieces = [...carried.pieces, ...read.pieces];
  const bookmarks = [...carried.bookmarks, ...read.bookmarks];
  if (read.generated && carried.pieces.length === 0) return { blocks: [], carried: none };
  if (endDeleted && pieces.length === 0) return { blocks: [], carried: none };

  const blocks = paragraphBlocks(p, para, pieces, bookmarks, state, locator, context);
  // A bookmark on a blank line above a heading was meant for the heading.
  const blank = blocks.length > 0 && blocks.every((b) => b.kind === "empty");
  if (blank) for (const name of bookmarks) state.bookmarks.delete(name);

  const direct = pPr ? boolVal(childNamed(pPr, "pageBreakBefore")) : undefined;
  if (direct === true && blocks.length > 0) blocks.unshift(pageBreak());
  const section = pPr ? childNamed(pPr, "sectPr") : undefined;
  if (section && !/^(continuous|nextColumn)$/.test(state.sectionStart(section))) {
    blocks.push(pageBreak());
  }
  return { blocks, carried: blank ? { pieces: [], bookmarks } : none };
}

/**
 * The quotation a paragraph is in: by its style, or by the bar our writer draws beside a heading
 * or a list item in one. Those keep a style of their own, so without the bar a quotation that
 * opens with a list would not be a quotation. The bar means that only in a file with our style.
 */
function quoteOf(p: XmlElement, para: Paragraph, state: ParseState): Pick<Block, "quote"> {
  if (QUOTE.has(para.styleName)) return { quote: { style: para.styleName, indent: para.styleIndent } };
  const pPr = childNamed(p, "pPr");
  const border = pPr && childNamed(pPr, "pBdr");
  if (!border || !childNamed(border, "left") || CALLOUT.test(para.styleName) || CODE.has(para.styleName)) return {};
  const style = Object.values(state.cascade.styles).find((s) => normalised(s.name) === "blocktext");
  if (!style) return {};
  return { quote: { style: "blocktext", indent: style.evidence?.paragraph?.indentLeftPt ?? 0 } };
}

function describeWithoutNumber(p: XmlElement, state: ParseState): Paragraph {
  const pPr = childNamed(p, "pPr");
  const styleId = val(pPr ? childNamed(pPr, "pStyle") : undefined) ?? state.defaultParagraphStyle;
  const { evidence } = resolveStyle(state.cascade, { ...(styleId !== undefined ? { styleId } : {}) });
  return { evidence, styleName: normalised(evidence.sourceStyleName), indent: 0, indentIsDirect: false, styleIndent: 0 };
}

const pageBreak = (): Block => ({ kind: "break", nodes: [{ type: "pageBreak" }], indent: 0, indentIsDirect: false });

function paragraphBlocks(
  p: XmlElement,
  para: Paragraph,
  pieces: Piece[],
  bookmarks: string[],
  state: ParseState,
  locator: string,
  context: ContainerContext,
): Block[] {
  const place = {
    indent: para.indent,
    indentIsDirect: para.indentIsDirect,
    markerIndent: para.indent + Math.min(0, para.evidence.paragraph?.firstLineIndentPt ?? 0),
    ...quoteOf(p, para, state),
    ...(CALLOUT.test(para.styleName) ? { callout: calloutOf(p, para, state) } : {}),
  };
  const remember = (node: AnyNode): void => {
    for (const name of bookmarks) if (!state.bookmarks.has(name)) state.bookmarks.set(name, node);
  };
  const finish = (node: AnyNode): AnyNode => {
    state.evidence.set(node, withRunEvidence(para.evidence, pieces));
    state.locators.set(node, locator);
    return node;
  };

  // --- Code: taken before anything touches the whitespace, which is the content.
  if (isCode(p, para, pieces, state, context)) {
    const node: AnyNode = { type: "code", value: verbatim(pieces).replace(/\r\n?/g, "\n") };
    const language = codeLanguage(bookmarks);
    if (language !== undefined) node["lang"] = language;
    state.locators.set(node, locator);
    remember(node);
    const starts = bookmarks.some((b) => b.startsWith(CODE_BOOKMARK));
    return [{ kind: "code", nodes: [node], ...place, ...(para.list ? { indentIsDirect: true } : {}), ...(starts ? { startsCode: true } : {}) }];
  }

  // --- Split at the pieces that cannot sit in a sentence.
  const segments: (Piece[] | AnyNode[])[] = [[]];
  const isSplit: boolean[] = [false];
  const after: AnyNode[] = [];
  for (const piece of pieces) {
    if (piece.kind !== "block") (segments.at(-1) as Piece[]).push(piece);
    else if (piece.place === "after") after.push(...piece.nodes);
    else {
      segments.push(piece.nodes, []);
      isSplit.push(true, false);
    }
  }

  const out: Block[] = [];
  const push = (kind: Block["kind"], nodes: AnyNode[]): void => {
    // Only the first part of a paragraph decides where it goes. The rest follows it.
    if (out.some((b) => b.kind !== "break")) {
      out.push({ kind, nodes, indent: para.indent, indentIsDirect: true, follows: true });
      return;
    }
    const block: Block = { kind, nodes, ...place };
    if (para.list && para.headingLevel === undefined) {
      const { info } = para.list;
      const task = (kind === "paragraph" ? takeCheckbox(nodes[0]!) : undefined) ?? CHECKBOX_BULLET[info.levelText ?? ""];
      // A bullet with nothing to show is how Pandoc writes the second paragraph of an item.
      const markerless = !info.isOrdered && (info.levelText ?? "").trim() === "" && info.format !== "none";
      if (task === undefined && markerless) block.indentIsDirect = true;
      else block.list = { ...para.list, ...(task !== undefined ? { checked: task } : {}) };
    }
    out.push(block);
  };

  segments.forEach((segment, i) => {
    if (isSplit[i] === true) {
      const nodes = segment as AnyNode[];
      if (/Break$/.test(nodes[0]!.type) && nodes[0]!.type !== "thematicBreak") out.push({ ...pageBreak(), nodes });
      else push("other", nodes);
      return;
    }
    const inline = segment as Piece[];
    if (segments.length > 1 && inline.every(isBlank)) return;
    const shown = inline.filter((x) => !isBlank(x));

    const equation = shown.length === 1 && shown[0]!.kind === "node" ? shown[0]!.node : undefined;
    if (equation && (equation["display"] === true || (equation.type === "equationBlock" && String(equation["source"]).startsWith("<m:oMathPara")))) {
      // A table cell is one line wherever Markdown can write it, so its equation is inline.
      if (context.inCell === true && equation.type === "inlineMath") delete equation["display"];
      const inCell = equation.type === "inlineMath" && equation["display"] === undefined;
      const node: AnyNode = inCell ? { type: "paragraph", children: [equation] } : displayMath(equation, state);
      state.locators.set(node, locator);
      remember(node);
      push("other", [node]);
      return;
    }
    for (const x of inline) if (x.kind === "node" && x.node.type === "equationBlock") x.node = mathAsText(x.node, state);

    // A heading style on an empty line or on a picture is a slip, not a heading.
    const onlyPictures = shown.length > 0 && shown.every((x) => x.kind === "node" ? x.node.type === "image" : x.kind === "group" && x.children.every((c) => c.kind === "node" && c.node.type === "image"));
    const heading = para.headingLevel !== undefined && shown.length > 0 && !onlyPictures;
    if (heading) dropWholeMarks(inline, ["strong", "emphasis", "smallCaps"]);
    const children = buildInline(inline, {
      onText: (node, piece) => {
        const evidence: StyleEvidence = { origin: piece.direct ? "directFormatting" : "styleCascade" };
        if (Object.keys(piece.font).length > 0) evidence.font = piece.font;
        state.evidence.set(node, evidence);
      },
    });

    const node: AnyNode = heading
      ? {
          type: "heading",
          depth: Math.min(6, para.headingLevel!),
          resolvedLevel: para.headingLevel!,
          ...(para.list && para.list.number.label !== "" ? { numberLabel: para.list.number.label } : {}),
          children,
        }
      : { type: "paragraph", children };
    finish(node);
    remember(node);
    const empty = shown.length === 0;
    if (empty && para.evidence.paragraph?.borderBottom === true || para.styleName === "horizontalrule" && empty) {
      push("other", [{ type: "thematicBreak" }]);
    } else if (empty && !para.list) {
      const kind = para.styleName === "tableseparator" ? "separator" : "empty";
      if (after.length === 0) out.push({ kind, nodes: [node], ...place });
    } else {
      push("paragraph", [node]);
      if (!hasInnerTab(textPieces(inline).map((x) => x.value).join(""))) return;
      const block = out.at(-1)!;
      block.tabbed = true;
      if (segments.length > 1 || after.length > 0 || heading || para.list || block.quote || block.callout || context.inCell === true) return;
      const row = tabRow(children, [childNamed(p, "pPr"), ...state.stylePPrs(para.evidence.sourceStyleId)]);
      if (row) block.tabRow = row;
    }
  });

  for (const node of after) {
    state.locators.set(node, locator);
    push("other", [node]);
  }
  return out;
}

/** Bullets that are themselves a checkbox, as Pandoc writes task lists. */
const CHECKBOX_BULLET = lookup<boolean>({ "\u2610": false, "\u2611": true, "\u2612": true });

function calloutOf(p: XmlElement, para: Paragraph, state: ParseState): NonNullable<Block["callout"]> {
  const kind = CALLOUT.exec(para.styleName)?.[1];
  const label = descendantsNamed(p, "rStyle").some((s) => {
    const id = val(s);
    return id !== undefined && normalised(state.characterStyles.get(id)?.name ?? id) === "calloutlabel";
  });
  return { kind: kind ?? "custom", isLabel: label };
}

// --- Code -------------------------------------------------------------------

const CODE_BOOKMARK = "_MF_code_";

/** The language our writer hides in a bookmark name, with other characters as `_x2b` in hex. */
function codeLanguage(bookmarks: string[]): string | undefined {
  const name = bookmarks.find((b) => b.startsWith(CODE_BOOKMARK));
  const encoded = name === undefined ? undefined : /^\d+_(.+)$/.exec(name.slice(CODE_BOOKMARK.length))?.[1];
  if (encoded === undefined) return undefined;
  const bytes: number[] = [];
  for (let i = 0; i < encoded.length; i += 1) {
    const escape = /^_x?([0-9a-f]{2})/i.exec(encoded.slice(i));
    bytes.push(escape ? Number.parseInt(escape[1]!, 16) : encoded.charCodeAt(i));
    if (escape) i += escape[0].length - 1;
  }
  return new TextDecoder().decode(new Uint8Array(bytes));
}

function isCode(p: XmlElement, para: Paragraph, pieces: Piece[], state: ParseState, context: ContainerContext): boolean {
  if (para.headingLevel !== undefined) return false;
  // Code in an item keeps its own style; Pandoc adds a number with no marker to show the depth.
  if (para.list && !(CODE.has(para.styleName) && para.list.number.label === "")) return false;
  // A picture or an equation cannot go into a code block, so this is an ordinary paragraph.
  if (pieces.some((x) => x.kind === "node" || x.kind === "block")) return false;
  if (CODE.has(para.styleName)) return true;
  if (state.bodyIsMonospace || context.inCell === true) return false;
  if (QUOTE.has(para.styleName) || CALLOUT.test(para.styleName)) return false;
  const visible = textPieces(pieces).filter((x) => x.value.trim() !== "");
  if (visible.length > 0) return visible.every((x) => isMonospace(x.font.family) && x.inlineCode !== true);
  // A blank line between two lines of code is part of the listing.
  const pPr = childNamed(p, "pPr");
  return pieces.length === 0 && pPr !== undefined && childNamed(pPr, "rPr") !== undefined && isMonospace(para.evidence.font?.family);
}

/** Takes a leading ☐, ☑ or ☒ off an item's text and says what it meant. */
function takeCheckbox(paragraph: AnyNode): boolean | undefined {
  let holder = paragraph;
  let first = holder.children?.[0];
  while (first && first.type !== "text" && Array.isArray(first.children)) {
    holder = first;
    first = holder.children?.[0];
  }
  if (first?.type !== "text") return undefined;
  const m = /^\s*([\u2610\u2611\u2612])[\s\u00a0]*/.exec(String(first["value"]));
  if (!m) return undefined;
  first["value"] = String(first["value"]).slice(m[0].length);
  return m[1] !== "\u2610";
}

/**
 * Adds the formatting every visible run shares to the paragraph's own evidence.
 *
 * In a document made without styles the size and weight are on the runs and the paragraph
 * says nothing, so this is all heading inference has to go on. Only what all runs agree on
 * counts: one bold word does not make a bold paragraph.
 */
function withRunEvidence(base: StyleEvidence, pieces: Piece[]): StyleEvidence {
  const visible = textPieces(pieces).filter((x) => x.value.trim() !== "");
  if (visible.length === 0) return base;
  const font: Record<string, unknown> = { ...base.font };
  let touched = false;
  for (const key of ["sizePt", "weight", "allCaps", "smallCaps", "family"] as const) {
    const value = visible[0]!.font[key];
    if (value === undefined || font[key] === value || !visible.every((x) => x.font[key] === value)) continue;
    font[key] = value;
    touched = true;
  }
  return touched ? { ...base, font: font as NonNullable<StyleEvidence["font"]>, origin: "directFormatting" } : base;
}

// --- Tables -----------------------------------------------------------------

/** Rows or cells, looking through the content controls and custom XML that may wrap them. */
function unwrapped(el: XmlElement, local: "tr" | "tc"): XmlElement[] {
  return childElements(el).flatMap((c) => {
    if (c.local === local) return [c];
    if (c.local === "sdt") {
      const content = childNamed(c, "sdtContent");
      return content ? unwrapped(content, local) : [];
    }
    return c.local === "customXml" || c.local === "ins" || c.local === "moveTo" ? unwrapped(c, local) : [];
  });
}

/** As many columns as a Word table can have. */
const MOST_COLUMNS = 63;

/** A count of columns the file states. A larger one would make a table as wide as it says. */
function columnCount(el: XmlElement | undefined, least: number, state: ParseState): number {
  const n = Math.max(least, intVal(el) ?? least);
  if (n > MOST_COLUMNS) {
    state.tally(DiagnosticCode.RENDER_TABLE_CLAMPED, "w:gridSpan", false, () =>
      `A table cell claims to span more columns than a Word table can have. It was read as spanning ${MOST_COLUMNS}.`);
  }
  return Math.min(MOST_COLUMNS, n);
}

/**
 * The cells of a table that only sets text side by side: one row, no line drawn anywhere, and
 * a column of text in at least one cell. A CV with a narrow column beside a wide one is the usual
 * case. As a table it would be one unreadable row.
 */
function layoutCells(tbl: XmlElement, state: ParseState): XmlElement[] | undefined {
  const rows = unwrapped(tbl, "tr");
  if (rows.length !== 1 || state.drawsLines(tbl)) return undefined;
  const cells = unwrapped(rows[0]!, "tc");
  const isColumn = (tc: XmlElement): boolean => {
    const filled = childrenNamed(tc, "p").filter((p) => textOf(p).trim() !== "");
    return filled.length > 1 || filled.some((p) => {
      const pPr = childNamed(p, "pPr");
      const styleId = val(pPr ? childNamed(pPr, "pStyle") : undefined);
      const { evidence } = resolveStyle(state.cascade, { ...(styleId !== undefined ? { styleId } : {}), pPr });
      return (evidence.outlineLevel ?? 9) <= 8 || evidence.numbering?.numId !== undefined || normalised(evidence.sourceStyleName) === "title";
    });
  };
  return cells.some(isColumn) ? cells : undefined;
}

function parseTable(tbl: XmlElement, state: ParseState, locator: string): AnyNode | undefined {
  const rows: AnyNode[] = [];
  // vMerge continuation cells carry no content and extend the cell above.
  const openMerge = new Map<number, AnyNode>();
  const alignments: Map<number, Set<string>> = new Map();
  let headerRows = 0;

  const rowEls = unwrapped(tbl, "tr").filter((tr) => {
    const trPr = childNamed(tr, "trPr");
    if (!trPr || !childNamed(trPr, "del")) return true;
    state.tally(DiagnosticCode.DOCX_UNKNOWN_ELEMENT, "w:trPr/w:del", false, (n) =>
      `${n === 1 ? "A table row" : `${n} table rows`} deleted with Track Changes on ${n === 1 ? "was" : "were"} left out.`);
    return false;
  });

  rowEls.forEach((tr, rowIndex) => {
    const cells: AnyNode[] = [];
    const trPr = childNamed(tr, "trPr");
    const isHeader = rowIndex === headerRows && trPr !== undefined && boolVal(childNamed(trPr, "tblHeader")) === true;
    if (isHeader) headerRows += 1;
    let col = 0;
    const skip = (name: string): void => {
      const n = columnCount(trPr ? childNamed(trPr, name) : undefined, 0, state);
      for (let i = 0; i < n; i += 1) cells.push(makeCell([], { isHeader }));
      col += n;
    };
    skip("gridBefore");
    for (const tc of unwrapped(tr, "tc")) {
      const tcPr = childNamed(tc, "tcPr");
      const span = columnCount(tcPr ? childNamed(tcPr, "gridSpan") : undefined, 1, state);
      const vMerge = tcPr ? childNamed(tcPr, "vMerge") : undefined;
      const merge = vMerge ? (val(vMerge) ?? "continue") : undefined;
      const anchor = merge === "continue" ? openMerge.get(col) : undefined;
      if (anchor) {
        anchor["rowSpan"] = ((anchor["rowSpan"] as number | undefined) ?? 1) + 1;
        col += span;
        continue;
      }
      const content = parseBlocks(tc, state, `${locator}/tr[${rowIndex}]/tc[${col}]`, { inCell: true });
      const cell = makeCell(content, { colSpan: span, isHeader });
      if (merge === "restart") openMerge.set(col, cell);
      else openMerge.delete(col);
      // The first row is usually a heading, and often centred over a column that is not.
      if (span === 1 && (rowIndex > 0 || rowEls.length === 1) && textOf(tc).trim() !== "") {
        const seen = alignments.get(col) ?? new Set();
        alignments.set(col, seen);
        for (const p of childrenNamed(tc, "p")) {
          if (textOf(p).trim() !== "") seen.add(alignmentOf(p, state));
        }
      }
      cells.push(cell);
      col += span;
    }
    skip("gridAfter");
    rows.push({ type: "tableRow", children: cells });
  });
  if (rows.length === 0) return undefined;

  // Table Design > Header Row, on a style that has something to show for it, is the author
  // saying the first row is a heading. "Repeat Header Rows" is the other way to say it.
  const headerRow = headerRows === 0 ? styledHeaderRow(tbl, state) : undefined;
  if (headerRow === true) {
    headerRows = 1;
    for (const cell of rows[0]!.children ?? []) cell["isHeader"] = true;
  }

  const node: AnyNode = { type: "table", children: rows };
  const columns = Math.max(...rows.map((r) => (r.children ?? []).reduce((n, c) => n + Number(c["colSpan"] ?? 1), 0)));
  const align = Array.from({ length: columns }, (_, i) => {
    const seen = alignments.get(i);
    const [only] = seen?.size === 1 ? [...seen] : [];
    return only === "center" || only === "right" ? only : null;
  });
  if (align.some((a) => a !== null)) node["align"] = align;
  // Switched off, it says the first row is not a heading. Markdown cannot say that, and would make
  // it one, unless the heading is there and blank. A table with merged cells is written as HTML,
  // which can do without.
  const merged = rows.some((r) => (r.children ?? []).some((c) => Number(c["colSpan"] ?? 1) > 1 || Number(c["rowSpan"] ?? 1) > 1));
  if (headerRow === false && !merged) {
    rows.unshift({ type: "tableRow", children: Array.from({ length: columns }, () => makeCell([], { isHeader: true })) });
    headerRows = 1;
  }
  if (headerRows > 0) node["headerRowCount"] = headerRows;
  state.evidence.set(node, { origin: "styleCascade" });
  state.locators.set(node, locator);
  return node;
}

function alignmentOf(p: XmlElement, state: ParseState): string {
  const pPr = childNamed(p, "pPr");
  const styleId = val(pPr ? childNamed(pPr, "pStyle") : undefined) ?? state.defaultParagraphStyle;
  return resolveStyle(state.cascade, { ...(styleId !== undefined ? { styleId } : {}), pPr }).evidence.paragraph?.alignment ?? "left";
}

/** Whether Header Row is on, or undefined when the table's style would look the same either way. */
function styledHeaderRow(tbl: XmlElement, state: ParseState): boolean | undefined {
  const tblPr = childNamed(tbl, "tblPr");
  const look = tblPr ? childNamed(tblPr, "tblLook") : undefined;
  if (!look || !state.stylesFirstRow(val(tblPr ? childNamed(tblPr, "tblStyle") : undefined))) return undefined;
  const flag = attr(look, "firstRow");
  return flag !== undefined ? /^(1|true|on)$/.test(flag) : (Number.parseInt(val(look) ?? "0", 16) & 0x20) !== 0;
}
