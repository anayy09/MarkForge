/** Tables: the grid Word wants, and column widths worked out from what is in the columns. */
import { DiagnosticCode, LONGEST_WORD, cellSpan, columnNeeds, headerRowCount, shareRoom, textContent, type AnyNode } from "@markforge/ir";
import { encodeEntities } from "@markforge/ooxml";
import { closeWithParagraph, paragraph, renderBlocks, serialize, type Block, type Flow } from "./blocks.js";
import { report, type RenderContext } from "./context.js";
import { isRtl } from "./inline.js";

/** Word's own limit. It refuses a file with a wider table. */
const MOST_COLUMNS = 63;

interface Placed {
  cells: AnyNode[];
  row: number;
  column: number;
  rowSpan: number;
  colSpan: number;
  isHeader: boolean;
}

interface Grid {
  placed: Placed[];
  columns: number;
}

/**
 * Lays every cell on a grid of rows and columns.
 *
 * Word has no tall cell: a merge down is a first cell and an empty one in every row below it, so
 * the positions a cell covers have to be known before anything is written.
 */
function layOut(rows: readonly AnyNode[], node: AnyNode, ctx: RenderContext): Grid {
  // Someone who writes `colspan="999"` means "all of them", so such a span has no say in how
  // many columns there are.
  const count = rows.map((row) => (row.children ?? []).reduce((n, cell) => n + (cellSpan(cell).colSpan > MOST_COLUMNS ? 1 : Math.max(1, cellSpan(cell).colSpan)), 0));
  const limit = Math.min(MOST_COLUMNS, count.reduce((a, b) => Math.max(a, b), 1));
  const placed: Placed[] = [];
  const covered = new Map<string, Placed>();
  let clamped = false;
  let columns = 1;

  rows.forEach((row, r) => {
    let column = 0;
    let last: Placed | undefined;
    for (const cell of row.children ?? []) {
      while (covered.has(`${r}:${column}`)) column += 1;
      const span = cellSpan(cell);
      if (column >= MOST_COLUMNS) {
        // No room left in the row: the text joins the last cell and is not lost.
        last?.cells.push(cell);
        clamped = true;
        continue;
      }
      const free = Math.max(1, Math.max(limit, span.colSpan <= MOST_COLUMNS ? Math.min(MOST_COLUMNS, column + span.colSpan) : 0) - column);
      const colSpan = Math.min(Math.max(1, Math.trunc(span.colSpan) || 1), free);
      // Zero means "to the end" in HTML.
      const rowSpan = Math.min(span.rowSpan === 0 ? rows.length : Math.max(1, Math.trunc(span.rowSpan) || 1), rows.length - r);
      if (colSpan !== span.colSpan || (rowSpan !== span.rowSpan && span.rowSpan !== 0)) clamped = true;
      const p: Placed = { cells: [cell], row: r, column, rowSpan, colSpan, isHeader: span.isHeader };
      placed.push(p);
      last = p;
      for (let dr = 0; dr < rowSpan; dr += 1) for (let dc = 0; dc < colSpan; dc += 1) covered.set(`${r + dr}:${column + dc}`, p);
      column += colSpan;
      columns = Math.max(columns, column);
    }
  });
  if (clamped) report(ctx, node, DiagnosticCode.RENDER_TABLE_CLAMPED, "A table asks for more columns or rows than it has, or than Word can hold. Its merged cells were cut to fit; no text was lost.", "info");
  return { placed, columns: Math.min(MOST_COLUMNS, columns) };
}

/** Nothing in it and nothing reaching down from it. */
const isBlankRow = (row: AnyNode): boolean =>
  (row.children ?? []).every((cell) => cellSpan(cell).rowSpan <= 1 && textContent(cell).trim() === "" && !/"type":"(image|inlineMath|math|equationBlock|html|unknown)"/.test(JSON.stringify(cell.children ?? [])));

export function renderTable(node: AnyNode, flow: Flow, ctx: RenderContext): Block[] {
  const all = (node.children ?? []).filter((row) => row.type === "tableRow");
  // Markdown cannot write a table without a heading row, so people leave it empty. Word can.
  const asked = headerRowCount(node);
  const blank = asked > 0 && asked < all.length && all.slice(0, asked).every(isBlankRow);
  const rows = blank ? all.slice(asked) : all;
  if (rows.length === 0) return [];
  const { placed, columns } = layOut(rows, node, ctx);
  const at = new Map(placed.map((p) => [`${p.row}:${p.column}`, p]));
  const below = new Map<string, Placed>();
  for (const p of placed) for (let dr = 1; dr < p.rowSpan; dr += 1) below.set(`${p.row + dr}:${p.column}`, p);

  let headerRows = blank ? 0 : asked;
  if (headerRows === 0) {
    // The rows at the top that hold heading cells and nothing else.
    const mixed = placed.find((p) => !p.isHeader)?.row ?? rows.length;
    const last = placed.at(-1)?.row ?? -1;
    headerRows = Math.min(mixed, last + 1);
  }
  const headerColumns = typeof node["headerColCount"] === "number" ? node["headerColCount"] : 0;
  const align = Array.isArray(node["align"]) ? (node["align"] as unknown[]) : [];
  const rtl = isRtl(placed.map((p) => textContent(p.cells[0]!)).find((t) => /\p{L}/u.test(t)) ?? "");

  const room = Math.max(1440, flow.right - flow.left);
  const { widths, size, fixed } = columnWidths(placed, columns, room, headerRows, ctx);
  const { role, padding } = size;
  const style = ctx.styles.id("table");
  // Some templates' table styles do nothing for the heading row, and then its text must.
  const headerRole = ctx.styles.marksHeaderRow(style) && !ctx.styles.isMapped("tableHeaderCell") ? role : "tableHeaderCell";

  const body = rows.map((_, r) => {
    let cells = "";
    for (let c = 0; c < columns; ) {
      const continued = below.get(`${r}:${c}`);
      const here = continued ?? at.get(`${r}:${c}`);
      const span = here?.colSpan ?? 1;
      const width = widths.slice(c, c + span).reduce((a, b) => a + b, 0);
      const tcPr =
        `<w:tcPr><w:tcW w:w="${width}" w:type="dxa"/>${span > 1 ? `<w:gridSpan w:val="${span}"/>` : ""}` +
        `${continued ? "<w:vMerge/>" : here && here.rowSpan > 1 ? '<w:vMerge w:val="restart"/>' : ""}</w:tcPr>`;
      const cellRole = r < headerRows ? headerRole : role;
      const cellFlow: Flow = { left: 0, right: Math.max(360, width - 2 * (padding ?? STYLE_PADDING)), role: cellRole, confined: true };
      const blocks = here && !continued ? here.cells.flatMap((cell) => renderBlocks(cell.children ?? [], cellFlow, ctx)) : [];
      if (blocks.length === 0) blocks.push(paragraph(cellRole, "", cellFlow, ctx));
      closeWithParagraph(blocks, ctx);
      blocks.forEach((block, i) => {
        if (block.kind !== "paragraph" || block.flow !== cellFlow) return;
        // A number reads with the table it is in.
        if (rtl && !block.runs.includes("<w:rtl/>") && !/\p{L}/u.test(block.runs.replace(/<[^>]*>/g, ""))) block.rtl = true;
        const side = sideFor(align[c], block.rtl);
        if (side !== undefined) block.align = side;
        // Table text has no space of its own, so two paragraphs in one cell would run together.
        if (i > 0 && block.role === cellRole) block.before = 80;
      });
      cells += `<w:tc>${tcPr}${blocks.map((b) => serialize(b, ctx)).join("")}</w:tc>`;
      c += span;
    }
    const isHeader = r < headerRows && headerRows < rows.length;
    return `<w:tr><w:trPr><w:cantSplit/>${isHeader ? "<w:tblHeader/>" : ""}</w:trPr>${cells}</w:tr>`;
  });

  const total = widths.reduce((a, b) => a + b, 0);
  return [{
    kind: "table",
    xml:
      `<w:tbl><w:tblPr>${style === undefined ? "" : `<w:tblStyle w:val="${encodeEntities(style)}"/>`}${rtl ? "<w:bidiVisual/>" : ""}` +
      `<w:tblW w:w="${total}" w:type="dxa"/>${flow.left > 0 ? `<w:tblInd w:w="${flow.left}" w:type="dxa"/>` : ""}` +
      `${fixed ? '<w:tblLayout w:type="fixed"/>' : ""}` +
      `${padding === undefined ? "" : `<w:tblCellMar><w:left w:w="${padding}" w:type="dxa"/><w:right w:w="${padding}" w:type="dxa"/></w:tblCellMar>`}` +
      `<w:tblLook w:val="${(0x0600 | (headerRows > 0 ? 0x20 : 0) | (headerColumns > 0 ? 0x80 : 0)).toString(16).padStart(4, "0").toUpperCase()}" ` +
      `w:firstRow="${headerRows > 0 ? 1 : 0}" w:lastRow="0" w:firstColumn="${headerColumns > 0 ? 1 : 0}" w:lastColumn="0" w:noHBand="1" w:noVBand="1"/></w:tblPr>` +
      `<w:tblGrid>${widths.map((w) => `<w:gridCol w:w="${w}"/>`).join("")}</w:tblGrid>${body.join("")}</w:tbl>`,
  }];
}

/** In a right-to-left paragraph Word reads "left" as the side the text starts from. */
function sideFor(value: unknown, rtl: boolean): string | undefined {
  if (value === "center") return "center";
  if (value === "right") return rtl ? "left" : "right";
  if (value === "left" && rtl) return "right";
  return undefined;
}

// --- Column widths ---------------------------------------------------------

interface Size {
  role: string;
  /** Space beside the text of a cell, on each side. Unset means the table style's. */
  padding?: number;
}

const STYLE_PADDING = 110;
/** The smaller two are for tables that will not fit otherwise. */
const SIZES: readonly Size[] = [
  { role: "tableCell" },
  { role: "tableCell:small", padding: 70 },
  { role: "tableCell:tiny", padding: 50 },
];
/**
 * Widths that fill the room there is and break no word.
 *
 * Every column gets at least its longest word, and what is left over goes to the columns with
 * more to say. A table whose longest words do not fit is tried in smaller text. One that does
 * not fit even then, or that holds a word no column could, is held to its widths: left to itself
 * Word widens a column to its longest word, and pushes the rest of the table off the page.
 */
function columnWidths(placed: readonly Placed[], columns: number, room: number, headerRows: number, ctx: RenderContext): { widths: number[]; size: Size; fixed: boolean } {
  const { word: least, line: most } = columnNeeds(placed.map((p) => ({ ...p, isBold: p.row < headerRows })), columns);

  const breaks = least.some((ems) => ems > LONGEST_WORD);
  for (const size of SIZES) {
    const { points, font } = ctx.styles.text(ctx.styles.id(size.role));
    // The widths of characters below are Calibri's, and nearly every other font is wider.
    // Held to its widths a table cannot make up for a guess that was too narrow.
    const em = points * 20 * (font === "Calibri" ? 1 : 1.1) * (breaks ? 1.05 : 1);
    const inTwips = (ems: number): number => ems * em + 2 * (size.padding ?? STYLE_PADDING);
    const min = least.map((v) => Math.max(300, inTwips(Math.min(v, LONGEST_WORD))));
    if (sum(min) > room && size !== SIZES.at(-1)) continue;
    const max = most.map((v, i) => Math.max(min[i]!, inTwips(v)));
    return { widths: whole(shareRoom(min, max, room), room), size, fixed: breaks || sum(min) > room };
  }
  throw new Error("render-docx: no table size left to try");
}

const sum = (values: readonly number[]): number => values.reduce((a, b) => a + b, 0);

/** Whole numbers that add up to the room exactly. */
function whole(widths: readonly number[], room: number): number[] {
  const out = widths.map(Math.floor);
  out[out.length - 1]! += Math.max(0, room - sum(out));
  return out;
}
