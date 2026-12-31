/** Paragraphs, headings, lists, quotations and code, and how they stand next to each other. */
import { DiagnosticCode, textContent, type AnyNode } from "@markforge/ir";
import { encodeEntities } from "@markforge/ooxml";
import { headingLevel, report, type RenderContext } from "./context.js";
import { equation, htmlText, isRtl, renderInline, stringOf, textRuns, unknownText, type InlineFormat } from "./inline.js";
import { QUOTE_INDENT, codeTabs } from "./looks.js";
import { numberBelow } from "./equation-width.js";
import { DEEPEST_LEVEL, LIST_INDENT, LIST_STEP, type ListKind } from "./numbering.js";
import { renderTable } from "./tables.js";

/**
 * Where a block stands. Passed down the tree, so code in a list item in a quotation is indented
 * by both. Distances are in twentieths of a point from the edge of the page's text, or of the
 * table cell.
 */
export interface Flow {
  /** Where text starts. */
  left: number;
  /** Where the page's text, or the cell's, ends. */
  right: number;
  /** The style ordinary text gets here: a footnote's and a cell's are their own. */
  role: string;
  list?: { numId: number; level: number; kind: ListKind };
  quote?: { role: string; left: number };
  /** Inside a table cell or a note, where captions have no place. */
  confined?: boolean;
}

interface ParagraphBlock {
  kind: "paragraph";
  role: string;
  runs: string;
  flow: Flow;
  left: number;
  hanging: number;
  rtl: boolean;
  numbering?: { numId: number; level: number };
  /** `true` closes the gap to a neighbour of the same style, `false` keeps it. */
  tight?: boolean;
  before?: number;
  after?: number;
  align?: string;
  keepNext?: boolean;
  pageBreakBefore?: boolean;
  tabs?: string;
  /** Holds a displayed equation, which Word places without regard to indents. */
  equation?: boolean;
}

export type Block = ParagraphBlock | { kind: "table" | "raw"; xml: string };

/** Space between a table and what follows it. The table itself cannot carry any. */
const AFTER_TABLE = 200;
/**
 * The same after a quotation. Word draws the line beside a quotation through the space below it
 * too, so the style leaves that space out and the next paragraph brings it.
 */
const AFTER_QUOTE = 160;

export function paragraph(role: string, runs: string, flow: Flow, ctx: RenderContext, extra: Partial<ParagraphBlock> = {}): ParagraphBlock {
  // In a quotation the text's own style is the one that sets the indent, already in `left`.
  const own = role === flow.quote?.role ? 0 : ctx.styles.indent(ctx.styles.id(role));
  return { kind: "paragraph", role, runs, flow, left: flow.left + (role.startsWith("list:") ? 0 : own), hanging: 0, rtl: false, ...extra };
}

export function serialize(block: Block, ctx: RenderContext): string {
  if (block.kind !== "paragraph") return block.xml;
  const p = block;
  const style = ctx.styles.id(p.role);
  const props: string[] = [];
  if (style !== undefined) props.push(`<w:pStyle w:val="${encodeEntities(style)}"/>`);
  if (p.keepNext) props.push("<w:keepNext/>");
  if (p.pageBreakBefore) props.push("<w:pageBreakBefore/>");
  if (p.numbering) props.push(`<w:numPr><w:ilvl w:val="${p.numbering.level}"/><w:numId w:val="${p.numbering.numId}"/></w:numPr>`);
  props.push(sideLine(p, ctx));
  if (p.tabs !== undefined) props.push(p.tabs);
  if (p.rtl) props.push("<w:bidi/>");
  if (p.before !== undefined || p.after !== undefined) {
    props.push(`<w:spacing${p.before === undefined ? "" : ` w:before="${p.before}"`}${p.after === undefined ? "" : ` w:after="${p.after}"`}/>`);
  }
  const declared = p.numbering ? LIST_INDENT + LIST_STEP * p.numbering.level : ctx.styles.indent(style);
  // A later paragraph of a list item always says where it stands: the reader ties it to its item
  // by that, and a template's list style may hang its first line.
  const always = p.role === "list:continuation" && !p.numbering;
  if (p.left !== declared || always || (p.numbering && p.hanging !== ctx.numbering.hanging(p.numbering.numId))) {
    props.push(`<w:ind w:left="${p.left}" ${p.hanging > 0 ? `w:hanging="${p.hanging}"` : 'w:firstLine="0"'}/>`);
  }
  if (p.tight !== undefined && p.tight !== ctx.styles.closesGaps(style)) props.push(p.tight ? "<w:contextualSpacing/>" : '<w:contextualSpacing w:val="0"/>');
  if (p.align !== undefined) props.push(`<w:jc w:val="${p.align}"/>`);
  const pPr = props.join("");
  return `<w:p>${pPr === "" ? "" : `<w:pPr>${pPr}</w:pPr>`}${p.runs}</w:p>`;
}

/**
 * The line beside a quotation, for a paragraph in it that has another style or another indent.
 * Word measures that line from the paragraph's own text, so the distance is made up here.
 */
function sideLine(p: ParagraphBlock, ctx: RenderContext): string {
  const quote = p.flow.quote;
  if (!quote || p.role === "code") return "";
  const edge = p.left - p.hanging;
  if (p.role === quote.role && edge === quote.left && !p.rtl && !p.equation) return "";
  const bar = ctx.styles.bar(ctx.styles.id(quote.role));
  if (!bar) return "";
  // For an equation Word measures from the edge of the page's text instead.
  const space = bar.space + Math.round(((p.equation ? 0 : edge) - quote.left) / 20);
  // As far as Word can draw it from the text. A line in the wrong place is worse than none.
  if (space < 0 || space > 31) return p.role === quote.role ? '<w:pBdr><w:left w:val="nil"/></w:pBdr>' : "";
  const line = (side: string): string => `<w:${side} w:val="${bar.style}" w:sz="${bar.size}" w:space="${space}" w:color="${bar.color}"/>`;
  // Word keeps "left" on the left here, while the text starts from the right.
  return `<w:pBdr>${p.rtl ? `<w:left w:val="nil"/>${line("right")}` : line("left")}</w:pBdr>`;
}

/** What may stand in a line of text. Everything else is a block. */
const INLINE = new Set([
  "text", "emphasis", "strong", "inlineCode", "break", "link", "image", "linkReference", "imageReference", "delete",
  "footnoteReference", "inlineMath", "subscript", "superscript", "underline", "smallCaps", "highlight",
  "crossReference", "citation", "comment", "insertion", "deletion",
]);

/** Appends blocks, seeing to what has to be between two neighbours. */
export function append(out: Block[], added: readonly Block[], ctx: RenderContext): void {
  for (const block of added) {
    const last = out.at(-1);
    if (last?.kind === "table" && block.kind === "table") out.push(separator(ctx, 140));
    // The line beside a quotation would start in the space above it, touching the table.
    else if (last?.kind === "table" && block.kind === "paragraph" && block.flow.quote && !block.flow.confined && ctx.styles.bar(ctx.styles.id(block.flow.quote.role))) out.push(separator(ctx, 100));
    else if (last && last.kind !== "paragraph" && block.kind === "paragraph" && block.role !== "tableSeparator" && !block.role.startsWith("heading:") && !block.flow.confined) {
      block.before = Math.max(block.before ?? 0, AFTER_TABLE);
    }
    out.push(block);
  }
}

/** Two tables, two boxes of code or two quotations with nothing between them are one to Word. */
const separator = (ctx: RenderContext, after?: number): ParagraphBlock =>
  paragraph("tableSeparator", "", { left: 0, right: 0, role: "tableSeparator" }, ctx, after === undefined ? {} : { after });

/** Kinds of block that run together with a neighbour of their own kind. */
const MERGES: Readonly<Record<string, string>> = { code: "code", blockquote: "quote", admonition: "quote", thematicBreak: "rule" };

/** A cell must end in a paragraph, and so must the document. */
export function closeWithParagraph(blocks: Block[], ctx: RenderContext): Block[] {
  if (blocks.at(-1)?.kind !== "paragraph") blocks.push(blocks.length === 0 ? paragraph("paragraph", "", { left: 0, right: 0, role: "paragraph" }, ctx) : separator(ctx));
  return blocks;
}

/**
 * Renders a run of siblings. Text not wrapped in a paragraph of its own, as in a table cell or a
 * list term, is gathered into one, because Word has no place for a bare run.
 */
export function renderBlocks(children: readonly AnyNode[], flow: Flow, ctx: RenderContext): Block[] {
  const out: Block[] = [];
  let loose: AnyNode[] = [];
  let pageBreak = false;
  let columnBreak = false;
  let previous: AnyNode | undefined;

  const add = (blocks: Block[], node: AnyNode): void => {
    const first = blocks[0];
    if (first === undefined) return;
    if (pageBreak) {
      if (first.kind === "paragraph") first.pageBreakBefore = true;
      else append(out, [{ ...separator(ctx), pageBreakBefore: true }], ctx);
    }
    if (columnBreak) {
      if (first.kind === "paragraph") first.runs = `<w:r><w:br w:type="column"/></w:r>${first.runs}`;
      else append(out, [{ ...separator(ctx), runs: '<w:r><w:br w:type="column"/></w:r>' }], ctx);
    }
    // Items of one list stand close together; the list and what follows it do not.
    const last = out.at(-1);
    if (previous?.type === "list" && !flow.list && last?.kind === "paragraph" && last.tight === true) last.tight = false;
    const room = previous && leavesNoRoom(previous, ctx) ? AFTER_QUOTE : undefined;
    if (previous && MERGES[node.type] !== undefined && MERGES[node.type] === MERGES[previous.type]) out.push(separator(ctx, room ?? (last?.kind === "table" ? AFTER_TABLE : undefined)));
    else if (first.kind !== "paragraph") {
      if (room !== undefined) out.push(separator(ctx, room - 20));
    } else if (!first.role.startsWith("heading:")) {
      if (room !== undefined) first.before = Math.max(first.before ?? 0, room);
      else if (last && node.type === "list" && flow.quote && first.role !== flow.quote.role) first.before = 100;
    }
    pageBreak = columnBreak = false;
    append(out, blocks, ctx);
    previous = node;
  };
  const flush = (): void => {
    if (loose.length === 0) return;
    const nodes = loose;
    loose = [];
    add(textParagraph(nodes, flow, ctx), { type: "paragraph" });
  };

  for (const child of children) {
    if (INLINE.has(child.type) || (child.type === "html" && loose.length > 0)) {
      loose.push(child);
      continue;
    }
    flush();
    if (child.type === "pageBreak") pageBreak = true;
    else if (child.type === "columnBreak") columnBreak = true;
    else add(renderBlock(child, flow, ctx, out), child);
  }
  flush();
  if (pageBreak || columnBreak) {
    out.push(paragraph(flow.role, `<w:r><w:br w:type="${pageBreak ? "page" : "column"}"/></w:r>`, flow, ctx));
  }
  return out;
}

/** A quotation whose style draws a line and leaves the space below it to whatever follows. */
function leavesNoRoom(node: AnyNode, ctx: RenderContext): boolean {
  if (MERGES[node.type] !== "quote") return false;
  const style = ctx.styles.id(node.type === "admonition" ? calloutRole(node) : "blockquote");
  return ctx.styles.bar(style) !== undefined && ctx.styles.spaceAfter(style) < AFTER_QUOTE / 2;
}

const formatOf = (flow: Flow, rtl = false): InlineFormat => ({ marks: new Set(), width: Math.max(720, flow.right - flow.left), rtl });

/** The role of ordinary text: a quotation's, a callout's, a list item's or plain. */
function textRole(flow: Flow): string {
  if (flow.quote?.role.startsWith("admonition:")) return flow.quote.role;
  if (flow.list && flow.role === "paragraph") return "list:continuation";
  return flow.quote?.role ?? flow.role;
}

const isBlank = (node: AnyNode): boolean => node.type === "text" && /^[ \t\r\n]*$/.test(stringOf(node, "value"));

/** A paragraph's worth of text. Nothing to show means no paragraph, not an empty one. */
function textParagraph(nodes: readonly AnyNode[], flow: Flow, ctx: RenderContext, role = textRole(flow)): Block[] {
  let content = [...nodes];
  // A line break at either end would only be an empty line.
  const idle = (n: AnyNode | undefined): boolean => n !== undefined && (n.type === "break" || isBlank(n) || (n.type === "html" && /^\s*<br\b[^>]*>\s*$/i.test(stringOf(n, "value"))));
  while (idle(content[0])) content = content.slice(1);
  while (idle(content.at(-1))) content = content.slice(0, -1);
  if (content.length === 0) return [];

  const only = content.length === 1 ? content[0]! : undefined;
  if (only && ((only.type === "inlineMath" && only["display"] === true) || only.type === "equationBlock")) return mathParagraph(only, flow, ctx, role);

  const caption = only && !flow.confined ? captionOf(only) : "";
  const rtl = isRtl(content.map((n) => textContent(n)).join(""));
  let runs = renderInline(content, ctx, formatOf(flow, rtl));
  if (runs === "") return [];
  // Word centres an equation that has a paragraph to itself. A space keeps it in the line.
  if (only?.type === "inlineMath" && runs.startsWith("<m:")) runs += '<w:r><w:t xml:space="preserve"> </w:t></w:r>';
  if (caption !== "" && runs.includes("<w:drawing>")) {
    return [
      paragraph("captionedFigure", runs, flow, ctx),
      paragraph("caption:figure", textRuns(caption, ctx, formatOf(flow, isRtl(caption))), flow, ctx, { rtl: isRtl(caption) }),
    ];
  }
  return [paragraph(role, runs, flow, ctx, { rtl })];
}

/**
 * A picture alone in its paragraph shows its title as a caption. Its description does not
 * become one: that is written for people who cannot see the picture.
 */
function captionOf(node: AnyNode): string {
  const picture = node.type === "link" && node.children?.length === 1 ? node.children[0]! : node;
  return picture.type === "image" ? stringOf(picture, "title").trim() : "";
}

function mathParagraph(node: AnyNode, flow: Flow, ctx: RenderContext, role = textRole(flow)): Block[] {
  const runs = equation(node, ctx, formatOf(flow), true);
  if (runs === "") return [];
  if (!runs.startsWith("<m:")) return [paragraph(role, runs, flow, ctx)];
  const { points } = ctx.styles.text(ctx.styles.id(role));
  const split = numberBelow(runs, (flow.right - flow.left) / (points * 20));
  if (!split) return [paragraph(role, runs, flow, ctx, { equation: true })];
  report(ctx, node, DiagnosticCode.RENDER_EQUATION_CONVERTED, `The equation numbered ${split.number} is too wide to have its number beside it, so the number is on the line below.`, "info");
  return [
    paragraph(role, split.equation, flow, ctx, { equation: true, keepNext: true }),
    paragraph(role, textRuns(split.number, ctx, formatOf(flow)), flow, ctx, { align: "right" }),
  ];
}

function renderBlock(node: AnyNode, flow: Flow, ctx: RenderContext, before: readonly Block[]): Block[] {
  const children = Array.isArray(node.children) ? node.children : [];
  switch (node.type) {
    case "paragraph":
      return textParagraph(children, flow, ctx);
    case "heading":
      return renderHeading(node, children, flow, ctx);
    case "list":
      return renderList(node, children, flow, ctx);
    case "blockquote":
      return quoted("blockquote", [], children, flow, ctx);
    case "admonition":
      return renderCallout(node, children, flow, ctx);
    case "code":
      return renderCode(node, flow, ctx);
    case "table":
      return renderTable(node, flow, ctx);
    case "math":
    case "equationBlock":
      return mathParagraph(node, flow, ctx);
    case "thematicBreak": {
      const { quote: _quote, ...plain } = flow;
      return [paragraph("thematicBreak", "", plain, ctx)];
    }
    case "tableOfContents":
      return tableOfContents(ctx, { min: node["minLevel"], max: node["maxLevel"], titled: !followsHeading(before), node });
    case "root":
    case "section":
    case "descriptionList":
      return renderBlocks(children, flow, ctx);
    case "figure":
      return renderFigure(children, flow, ctx);
    case "caption":
      return renderCaption(node, children, flow, ctx);
    case "descriptionTerm":
      return textParagraph(children, flow, ctx, "descriptionTerm");
    case "descriptionDetails": {
      const inner = { ...flow, left: flow.left + ctx.styles.indent(ctx.styles.id("descriptionDetails")) };
      return renderBlocks(children, { ...inner, quote: { role: "descriptionDetails", left: inner.left } }, ctx);
    }
    case "html": {
      const raw = stringOf(node, "value");
      if (/^\s*<hr\b[^>]*>\s*$/i.test(raw)) return renderBlock({ type: "thematicBreak" }, flow, ctx, before);
      const text = htmlText(node, ctx).replace(/\s+/g, " ").trim();
      return text === "" ? [] : textParagraph([{ type: "text", value: text }], flow, ctx);
    }
    case "unknown": {
      const text = unknownText(node, ctx);
      return text === "" ? [] : textParagraph([{ type: "text", value: text }], flow, ctx);
    }
    case "textBox":
      report(ctx, node, DiagnosticCode.RENDER_CONSTRUCT_DROPPED, "A text box is written as ordinary text at the place it was attached to.");
      return renderBlocks(children, flow, ctx);
    // Not shown anywhere: link addresses, and notes, which are written at their first citation.
    // Front matter is kept whole in the file's properties.
    case "definition":
    case "footnoteDefinition":
    case "yaml":
    case "toml":
      return [];
    default:
      report(
        ctx, node, DiagnosticCode.RENDER_CONSTRUCT_DROPPED,
        `Word has nothing that corresponds to "${node.type}". ${children.length > 0 ? "What it holds is written as ordinary text." : "It was left out."}`,
      );
      return renderBlocks(children, flow, ctx);
  }
}

const followsHeading = (before: readonly Block[]): boolean => {
  const last = before.at(-1);
  return last?.kind === "paragraph" && last.role.startsWith("heading:");
};

// --- Headings --------------------------------------------------------------

function renderHeading(node: AnyNode, children: readonly AnyNode[], flow: Flow, ctx: RenderContext): Block[] {
  const asked = Number(node["resolvedLevel"] ?? node["depth"] ?? 1);
  const level = headingLevel(node);
  if (asked > 9) report(ctx, node, DiagnosticCode.RENDER_DEPTH_CLAMPED, `A level ${asked} heading is written as level 9, the deepest Word has.`);
  const rtl = isRtl(textContent(node));
  const format = formatOf(flow, rtl);
  const text = renderInline(children, ctx, format);
  if (text === "") return [];
  const runs = headingNumber(node, level, ctx) === "" ? text : textRuns(headingNumber(node, level, ctx), ctx, format) + text;
  const bookmark = ctx.headings.get(node)?.bookmark;
  return [paragraph(`heading:${level}`, bookmark === undefined ? runs : ctx.bookmarks.around(bookmark, runs), flow, ctx, { rtl })];
}

/** The number a heading had in the document it came from, unless this one's style counts them. */
function headingNumber(node: AnyNode, level: number, ctx: RenderContext): string {
  const label = stringOf(node, "numberLabel").trim();
  return label === "" || ctx.styles.isNumbered(ctx.styles.id(`heading:${level}`)) ? "" : `${label} `;
}

// --- Lists -----------------------------------------------------------------

const isTask = (item: AnyNode): boolean => typeof item["checked"] === "boolean";

function renderList(node: AnyNode, items: readonly AnyNode[], flow: Flow, ctx: RenderContext, isFirstInItem = true): Block[] {
  const kind: ListKind = node["ordered"] === true ? "ordered" : items.length > 0 && items.every(isTask) ? "task" : "bullet";
  const depth = flow.list ? flow.list.level + 1 : 0;
  const level = Math.min(depth, DEEPEST_LEVEL);
  if (depth === DEEPEST_LEVEL + 1) report(ctx, node, DiagnosticCode.RENDER_DEPTH_CLAMPED, "A list goes deeper than the nine levels Word has. The deeper items are indented but share the ninth level's marks.");

  const given = typeof node["start"] === "number" ? Math.trunc(node["start"]) : 1;
  const start = Math.min(32767, Math.max(0, given));
  if (kind === "ordered" && start !== given) report(ctx, node, DiagnosticCode.RENDER_DEPTH_CLAMPED, `A list starts at ${given}, which Word cannot number, so it starts at ${start}.`);

  const parent = flow.list;
  const shares = parent !== undefined && parent.kind === kind && depth <= DEEPEST_LEVEL && (kind !== "ordered" || (start === 1 && isFirstInItem));
  const numId = shares ? parent.numId : ctx.numbering.add(kind, level, start, items.length);
  // At the edge of the page a list is indented; inside something already indented it is flush.
  const indent = flow.list || flow.quote || flow.confined || flow.left > 0 ? flow.left + LIST_STEP : LIST_INDENT;
  const left = Math.min(indent, Math.max(LIST_STEP, flow.right - 1440));
  const inner: Flow = { ...flow, left, list: { numId, level: depth, kind } };
  const hanging = kind === "task" || level === 0 || !shares ? ctx.numbering.hanging(numId) : LIST_STEP;
  const spread = node["spread"] === true || items.some((item) => item["spread"] === true);

  const out: Block[] = [];
  let ended: AnyNode | undefined;
  for (const item of items) {
    const blocks = renderItem(item.children ?? [], inner, ctx);
    let first = blocks[0];
    // Code, a table or a quotation cannot carry the number itself, and an empty item still counts.
    if (first?.kind !== "paragraph" || first.flow !== inner || first.numbering || !(first.role === textRole(inner) || first.role.startsWith("heading:"))) {
      first = paragraph(textRole(inner), "", inner, ctx, { keepNext: blocks.length > 0 });
      blocks.unshift(first);
    }
    if (first.role === "list:continuation") first.role = kind === "ordered" ? "list:ordered" : "list:unordered";
    first.numbering = { numId, level };
    first.left = left;
    // The number is as large as the heading it stands before.
    first.hanging = /^heading:[12]$/.test(first.role) ? Math.max(hanging, 500) : hanging;
    if (isTask(item)) first.runs = `${checkbox(item["checked"] === true)}<w:r>${first.rtl ? "<w:rPr><w:rtl/></w:rPr>" : ""}<w:t xml:space="preserve"> </w:t></w:r>${first.runs}`;
    for (const block of blocks) {
      if (block.kind === "paragraph" && block.flow === inner && !block.role.startsWith("heading:") && flow.role === "paragraph") block.tight = !spread;
    }
    const last = out.at(-1);
    if (spread && last?.kind === "paragraph" && last.tight === true) last.tight = false;
    if (ended && leavesNoRoom(ended, ctx)) first.before = AFTER_QUOTE;
    ended = item.children?.at(-1);
    append(out, blocks, ctx);
  }
  return out;
}

/** An item's blocks. Its second list, if it has one, must not go on counting from its first. */
function renderItem(children: readonly AnyNode[], flow: Flow, ctx: RenderContext): Block[] {
  const lists = children.filter((c) => c.type === "list");
  if (lists.length < 2) return renderBlocks(children, flow, ctx);
  const out: Block[] = [];
  let run: AnyNode[] = [];
  for (const child of children) {
    if (child.type === "list" && child !== lists[0]) {
      append(out, renderBlocks(run, flow, ctx), ctx);
      run = [];
      append(out, renderList(child, child.children ?? [], flow, ctx, false), ctx);
    } else run.push(child);
  }
  append(out, renderBlocks(run, flow, ctx), ctx);
  return out;
}

function checkbox(checked: boolean): string {
  const font = "Segoe UI Symbol";
  return (
    `<w:sdt><w:sdtPr><w14:checkbox><w14:checked w14:val="${checked ? 1 : 0}"/>` +
    `<w14:checkedState w14:val="2611" w14:font="${font}"/><w14:uncheckedState w14:val="2610" w14:font="${font}"/></w14:checkbox></w:sdtPr>` +
    `<w:sdtContent><w:r><w:rPr><w:rFonts w:ascii="${font}" w:eastAsia="${font}" w:hAnsi="${font}" w:cs="${font}"/></w:rPr>` +
    `<w:t>${checked ? "\u2611" : "\u2610"}</w:t></w:r></w:sdtContent></w:sdt>`
  );
}

// --- Quotations and callouts -----------------------------------------------

function quoted(role: string, opening: readonly { runs: string; rtl: boolean }[], children: readonly AnyNode[], flow: Flow, ctx: RenderContext): Block[] {
  const left = Math.min(flow.left + (ctx.styles.indent(ctx.styles.id(role)) || QUOTE_INDENT), Math.max(QUOTE_INDENT, flow.right - 1440));
  const { list: _list, ...rest } = flow;
  const inner: Flow = { ...rest, left, quote: { role, left } };
  const content = renderBlocks(children, inner, ctx);
  const [first] = content;
  if (opening.length > 0 && first?.kind === "paragraph" && first.role === role) first.before = 0;
  if (first?.kind === "paragraph" && first.role.startsWith("heading:")) first.before = 0;
  const blocks: Block[] = opening.map((o) => paragraph(role, o.runs, inner, ctx, { rtl: o.rtl, keepNext: true }));
  append(blocks, content, ctx);
  const last = blocks.at(-1);
  if (last?.kind === "paragraph" && last.role !== role && last.role !== "code" && ctx.styles.bar(ctx.styles.id(role))) last.after = 40;
  return blocks;
}

const CALLOUT_KINDS = new Set(["note", "tip", "important", "warning", "caution"]);

const calloutRole = (node: AnyNode): string => {
  const kind = stringOf(node, "kind").toLowerCase();
  return `admonition:${CALLOUT_KINDS.has(kind) ? kind : "custom"}`;
};

function renderCallout(node: AnyNode, children: readonly AnyNode[], flow: Flow, ctx: RenderContext): Block[] {
  const kind = stringOf(node, "kind").toLowerCase();
  const known = CALLOUT_KINDS.has(kind);
  const role = calloutRole(node);
  const word = known ? kind : stringOf(node, "customKind") || (kind === "custom" ? "note" : kind) || "note";
  const label = stringOf(node, "title") || word.charAt(0).toUpperCase() + word.slice(1);
  const style = ctx.styles.id("admonitionLabel");
  const color = ctx.styles.bar(ctx.styles.id(role))?.color;
  const rPr = `${style === undefined ? "<w:b/>" : `<w:rStyle w:val="${encodeEntities(style)}"/>`}${color === undefined || color === "auto" ? "" : `<w:color w:val="${color}"/>`}`;
  const runs = `<w:r><w:rPr>${rPr}</w:rPr><w:t xml:space="preserve">${encodeEntities(label)}</w:t></w:r>`;
  return quoted(role, [{ runs, rtl: isRtl(textContent(node) || label) }], children, flow, ctx);
}

// --- Code ------------------------------------------------------------------

/** In lines: about half a page. */
const SHORT_CODE = 25;

/**
 * Code is one paragraph per line, which Word joins into one box. The language has nowhere to be
 * seen, so it is the name of a hidden bookmark on the first line.
 */
function renderCode(node: AnyNode, flow: Flow, ctx: RenderContext): Block[] {
  const value = stringOf(node, "value");
  const { quote: _quote, ...plain } = flow;
  const format = formatOf(flow);
  const lines = value.split(/\r\n|\r|\n/).map((line) => {
    const block = paragraph("code", textRuns(line, ctx, format), plain, ctx);
    if (flow.left > 0 && value.includes("\t")) block.tabs = codeTabs(block.left);
    return block;
  });

  // Short code is read as one piece, so it moves to the next page as one.
  if (lines.length <= SHORT_CODE) for (const line of lines.slice(0, -1)) line.keepNext = true;

  const n = ctx.nextCode++;
  const language = stringOf(node, "lang");
  if (language !== "") {
    const name = `_MF_code_${n}_${language.replace(/[^A-Za-z0-9]/gu, (c) => [...new TextEncoder().encode(c)].map((b) => `_x${b.toString(16).padStart(2, "0")}`).join(""))}`;
    if (name.length <= 40) lines[0]!.runs = ctx.bookmarks.around(name, lines[0]!.runs);
    else report(ctx, node, DiagnosticCode.RENDER_CONSTRUCT_DROPPED, `The language name "${language}" of a code block is too long to keep in a Word file.`, "info");
  }
  if (stringOf(node, "meta") !== "") {
    report(ctx, node, DiagnosticCode.RENDER_CONSTRUCT_DROPPED, `The settings after a code block's language ("${stringOf(node, "meta")}") have no place in a Word file and were left out.`, "info");
  }
  return lines;
}

// --- Figures ---------------------------------------------------------------

function renderFigure(children: readonly AnyNode[], flow: Flow, ctx: RenderContext): Block[] {
  const captioned = children.some((c) => c.type === "caption");
  return renderBlocks(children, flow, ctx).map((block) =>
    block.kind === "paragraph" && block.runs.includes("<w:drawing>") && block.role === textRole(flow)
      ? { ...block, role: captioned ? "captionedFigure" : "figure" }
      : block);
}

function renderCaption(node: AnyNode, children: readonly AnyNode[], flow: Flow, ctx: RenderContext): Block[] {
  const role = node["for"] === "table" ? "caption:table" : node["for"] === "figure" ? "caption:figure" : "caption";
  const rtl = isRtl(textContent(node));
  const label = /^(.*?)\s*(\d+)$/.exec(stringOf(node, "numberLabel"));
  let number = "";
  if (label && !textContent(node).trim().startsWith(stringOf(node, "numberLabel"))) {
    // A field, so the number follows when figures are added or moved.
    const word = label[1]!.trim() || "Figure";
    const field = (type: string): string => `<w:r><w:fldChar w:fldCharType="${type}"/></w:r>`;
    number =
      textRuns(`${word} `, ctx, formatOf(flow, rtl)) + field("begin") +
      `<w:r><w:instrText xml:space="preserve"> SEQ ${encodeEntities(word.replace(/\W+/g, "_"))} \\* ARABIC </w:instrText></w:r>` +
      field("separate") + `<w:r><w:t>${label[2]!}</w:t></w:r>` + field("end") + textRuns(". ", ctx, formatOf(flow, rtl));
  }
  const runs = number + renderInline(children, ctx, formatOf(flow, rtl));
  return runs === "" ? [] : [paragraph(role, runs, flow, ctx, { rtl })];
}

// --- Table of contents -----------------------------------------------------

/**
 * A contents field with its entries already in it, so it is not blank until someone updates it.
 *
 * The entries have no page numbers: only Word knows them. Updating the field in Word adds them.
 */
export function tableOfContents(ctx: RenderContext, options: { min?: unknown; max?: unknown; titled: boolean; node?: AnyNode }): Block[] {
  const bound = (v: unknown, fallback: number): number => (typeof v === "number" && v >= 1 && v <= 9 ? Math.trunc(v) : fallback);
  const min = bound(options.min, 1);
  const max = Math.max(min, bound(options.max, 3));
  const entries = [...ctx.headings].filter(([, h]) => h.level >= min && h.level <= max && h.text !== "")
    .map(([node, h]) => ({ ...h, text: headingNumber(node, h.level, ctx) + h.text }));
  if (entries.length === 0) {
    report(ctx, options.node, DiagnosticCode.RENDER_CONSTRUCT_DROPPED, "The table of contents was left out, because the document has no headings to list.", "info");
    return [];
  }
  const field = (type: string): string => `<w:r><w:fldChar w:fldCharType="${type}"/></w:r>`;
  const flow: Flow = { left: 0, right: ctx.area.width, role: "paragraph" };
  // Word gives the top level of the list the first contents style, whatever level it starts at.
  const lines = entries.map((h, i) => {
    const text = `<w:hyperlink w:anchor="${encodeEntities(h.bookmark)}" w:history="1">${textRuns(h.text, ctx, { ...formatOf(flow, isRtl(h.text)) })}</w:hyperlink>`;
    const open = i === 0 ? `${field("begin")}<w:r><w:instrText xml:space="preserve"> TOC \\o "${min}-${max}" \\h \\z \\u </w:instrText></w:r>${field("separate")}` : "";
    return serialize(paragraph(`toc:${h.level}`, open + text + (i === entries.length - 1 ? field("end") : ""), flow, ctx, { rtl: isRtl(h.text) }), ctx);
  });
  report(ctx, options.node, DiagnosticCode.RENDER_CONSTRUCT_DROPPED, "The table of contents lists the headings without page numbers, which only Word can work out. Right-click it in Word and choose Update Field to fill them in.", "info");
  const title = options.titled ? serialize(paragraph("tocHeading", textRuns("Contents", ctx, formatOf(flow)), flow, ctx), ctx) : "";
  return [{
    kind: "raw",
    xml:
      `<w:sdt><w:sdtPr><w:docPartObj><w:docPartGallery w:val="Table of Contents"/><w:docPartUnique/></w:docPartObj></w:sdtPr>` +
      `<w:sdtContent>${title}${lines.join("")}</w:sdtContent></w:sdt>`,
  }];
}
