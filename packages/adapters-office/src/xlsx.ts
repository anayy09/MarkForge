/**
 * XLSX to IR. A sheet becomes a table that shows what Excel shows.
 *
 *   - **Values are formatted.** The file stores 46381 and a format; the reader saw 25 December.
 *   - **Hidden is hidden.** Sheets, rows and columns the author hid stay out, with a notice.
 *   - **A formula is its result**, because that is what the sheet displays.
 *   - **Empty space is not content.** The table covers the cells in use. A gap between two parts
 *     of a sheet is one empty row or column however wide it is, so a stray value in column XFD
 *     costs two columns and not sixteen thousand.
 */
import { DiagnosticBag, DiagnosticCode, emptyDocument, tableCell as makeCell, type AnyNode, type MarkForgeDocument } from "@markforge/ir";
import { OpcPackage, attr, boolVal, childNamed, childrenNamed, descendantsNamed, textOf, val, type XmlElement } from "@markforge/ooxml";
import { ADAPTER, MAX_CELLS, describeSource, externalLink, finish, phrasing, pictureOf, plural, relationships, reportComments, titleOf, type Rels, type TextRun } from "./office.js";
import { builtInFormat, formatNumber, formatText, serialOf } from "./number-format.js";

export interface XlsxParseOptions {
  path?: string;
  normalize?: boolean;
  /** Cap on rows read per sheet, so a million-row export cannot hang a conversion. */
  maxRows?: number;
}

const DEFAULT_MAX_ROWS = 5000;

/**
 * The text of all cells together. A string is stored once however many cells use it, so a small
 * file can stand for gigabytes. A hundred thousand cells of a full line each stay below this.
 */
const MAX_TEXT = 10_000_000;

/** The last cell Excel has. A reference beyond it is damage. */
const LAST_COLUMN = 16383;
const LAST_ROW = 1048575;

interface CellStyle {
  format: string;
  /** The format is one Excel spells by the region of the reader's computer. */
  regional: boolean;
  align: string | undefined;
  marks: string[];
}

interface Book {
  pkg: OpcPackage;
  doc: MarkForgeDocument;
  diagnostics: DiagnosticBag;
  strings: TextRun[][];
  styles: CellStyle[];
  date1904: boolean;
  maxRows: number;
  /** Characters that may still be read. */
  textLeft: number;
  tally: { rows: number; columns: number; formulas: number; unsaved: number; comments: number; regional: boolean };
}

interface Cell {
  runs: TextRun[];
  kind: "number" | "text" | "other";
  style: CellStyle;
}

/** Stands in for an element the file does not have. */
const NOTHING: XmlElement = { name: "", local: "", attrs: {}, children: [] };

const PLAIN: CellStyle = { format: "General", regional: false, align: undefined, marks: [] };

export function parseXlsx(
  bytes: Uint8Array,
  options: XlsxParseOptions = {},
): { document: MarkForgeDocument; diagnostics: DiagnosticBag } {
  const diagnostics = new DiagnosticBag(ADAPTER);
  const pkg = OpcPackage.open(bytes);
  const doc = emptyDocument();

  const workbook = pkg.xml("xl/workbook.xml");
  if (!workbook) {
    throw new Error("adapters-office: no xl/workbook.xml. The file is a ZIP but not a SpreadsheetML document.");
  }
  describeSource(doc, bytes, options.path ?? "workbook.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");

  const properties = childNamed(workbook, "workbookPr");
  const book: Book = {
    pkg, doc, diagnostics,
    strings: readStrings(pkg),
    styles: readStyles(pkg),
    date1904: /^(?:1|true)$/.test((properties && attr(properties, "date1904")) ?? ""),
    maxRows: options.maxRows ?? DEFAULT_MAX_ROWS,
    textLeft: MAX_TEXT,
    tally: { rows: 0, columns: 0, formulas: 0, unsaved: 0, comments: 0, regional: false },
  };

  const rels = relationships(pkg, "xl/workbook.xml");
  const list = childNamed(workbook, "sheets");
  const hiddenSheets: string[] = [];
  const sheets: AnyNode[] = [];
  (list ? childrenNamed(list, "sheet") : []).forEach((entry, index) => {
    const name = attr(entry, "name") ?? `Sheet${index + 1}`;
    if (/hidden/i.test(attr(entry, "state") ?? "")) { hiddenSheets.push(name); return; }
    // The order and the names are the workbook's. File numbers only say what was created when.
    const id = attr(entry, "id");
    const path = rels.byId.size > 0 ? rels.part(id) : `xl/worksheets/sheet${index + 1}.xml`;
    const xml = path === undefined ? undefined : pkg.xml(path);
    if (!xml || path === undefined) return;
    const children: AnyNode[] = [{ type: "heading", depth: 2, resolvedLevel: 2, children: [{ type: "text", value: name }] }];
    if (xml.local === "worksheet") children.push(...readSheet(xml, relationships(pkg, path), book, name));
    else {
      diagnostics.lost(DiagnosticCode.DOCX_EMBEDDED_OBJECT, "chartsheet", `Sheet "${name}" is a chart, which cannot be converted. Copy it into the document as a picture to keep it.`);
    }
    sheets.push({ type: "sheet", name, index, children });
  });

  const title = titleOf(pkg);
  if (title !== undefined) doc.metadata = { title };
  report(book, hiddenSheets);

  let sheet = "Sheet1";
  finish(doc, sheets, diagnostics, options, (n) => {
    if (n.type === "sheet") sheet = n["name"] as string;
    return { kind: "cell", sheet, ref: "A1" };
  });
  return { document: doc, diagnostics };
}

function report(book: Book, hiddenSheets: string[]): void {
  const { tally: t, diagnostics } = book;
  const hidden = [
    ...(hiddenSheets.length > 0 ? [`${plural(hiddenSheets.length, "sheet")} (${hiddenSheets.slice(0, 5).join(", ")}${hiddenSheets.length > 5 ? ", ..." : ""})`] : []),
    ...(t.rows > 0 ? [plural(t.rows, "row")] : []),
    ...(t.columns > 0 ? [plural(t.columns, "column")] : []),
  ];
  if (hidden.length > 0) {
    diagnostics.info(DiagnosticCode.OFFICE_HIDDEN_CONTENT_SKIPPED, `Left out what is hidden in Excel: ${hidden.join(", ")}. Unhide it there and convert again to include it.`);
  }
  if (t.formulas > 0) {
    diagnostics.degraded(DiagnosticCode.DOCX_FIELD_AS_TEXT, "formula", `${plural(t.formulas, "formula")} became the value Excel shows for ${t.formulas === 1 ? "it. The formula itself is" : "them. The formulas themselves are"} not in the document.`);
  }
  if (t.unsaved > 0) {
    diagnostics.degraded(DiagnosticCode.OFFICE_FORMAT_APPROXIMATED, "formula", `${plural(t.unsaved, "formula")} had no saved result, so the formula itself is shown. Open the file in Excel, save it, and convert again to get the value.`);
  }
  if (t.regional) {
    diagnostics.info(DiagnosticCode.OFFICE_FORMAT_APPROXIMATED, "Some dates or times use a format that Excel spells differently in each country. They are written here the American way, month/day/year.");
  }
  if (book.textLeft < 0) {
    diagnostics.degraded(DiagnosticCode.OFFICE_TABLE_CLAMPED, "worksheet", `The workbook holds more than ${MAX_TEXT / 1_000_000} million characters of text, and the cells after that were left out. Copy the part you need to a file of its own to convert it.`);
  }
  reportComments(t.comments, diagnostics);
}

// --- Shared parts of the workbook --------------------------------------------------------------

function readStrings(pkg: OpcPackage): TextRun[][] {
  const xml = pkg.xml("xl/sharedStrings.xml");
  return xml ? childrenNamed(xml, "si").map(readRuns) : [];
}

/** A string is one `t`, or several `r` with formatting of their own. Phonetic guides (`rPh`) are neither. */
function readRuns(el: XmlElement): TextRun[] {
  const direct = childNamed(el, "t");
  if (direct) return [{ text: textOf(direct), marks: [] }];
  return childrenNamed(el, "r").map((r) => {
    const t = childNamed(r, "t");
    return { text: t ? textOf(t) : "", marks: marksOf(childNamed(r, "rPr")) };
  });
}

function marksOf(font: XmlElement | undefined): string[] {
  if (!font) return [];
  const script = val(childNamed(font, "vertAlign"));
  const underline = childNamed(font, "u");
  return [
    ...(boolVal(childNamed(font, "b")) === true ? ["strong"] : []),
    ...(boolVal(childNamed(font, "i")) === true ? ["emphasis"] : []),
    ...(boolVal(childNamed(font, "strike")) === true ? ["delete"] : []),
    ...(underline && val(underline) !== "none" ? ["underline"] : []),
    ...(script === "superscript" ? ["superscript"] : script === "subscript" ? ["subscript"] : []),
  ];
}

function readStyles(pkg: OpcPackage): CellStyle[] {
  const xml = pkg.xml("xl/styles.xml");
  if (!xml) return [];
  const custom = new Map<number, string>();
  for (const f of descendantsNamed(childNamed(xml, "numFmts") ?? xml, "numFmt")) {
    const code = attr(f, "formatCode");
    if (code !== undefined) custom.set(Number(attr(f, "numFmtId")), code);
  }
  const fonts = childNamed(xml, "fonts");
  const marks = fonts ? childrenNamed(fonts, "font").map(marksOf) : [];
  const formats = childNamed(xml, "cellXfs");
  return (formats ? childrenNamed(formats, "xf") : []).map((xf) => {
    const id = Number(attr(xf, "numFmtId") ?? 0);
    const alignment = childNamed(xf, "alignment");
    return {
      format: custom.get(id) ?? builtInFormat(id) ?? "General",
      regional: !custom.has(id) && (id === 14 || id === 22 || (id >= 27 && id <= 36) || (id >= 50 && id <= 58)),
      align: alignment ? attr(alignment, "horizontal") : undefined,
      marks: marks[Number(attr(xf, "fontId") ?? 0)] ?? [],
    };
  });
}

/** `A1` to `{ col: 0, row: 0 }`. Column letters are base 26 with no zero digit. */
export function parseCellRef(ref: string): { col: number; row: number } | undefined {
  const m = /^\$?([A-Z]{1,3})\$?(\d{1,7})$/.exec(ref);
  if (!m) return undefined;
  let col = 0;
  for (const ch of m[1]!) col = col * 26 + (ch.charCodeAt(0) - 64);
  const row = Number(m[2]) - 1;
  return row < 0 || row > LAST_ROW || col - 1 > LAST_COLUMN ? undefined : { col: col - 1, row };
}

interface Range { top: number; left: number; bottom: number; right: number }

function parseRange(ref: string | undefined): Range | undefined {
  const [from, to] = (ref ?? "").split(":").map((r) => parseCellRef(r));
  if (!from) return undefined;
  const end = to ?? from;
  return { top: Math.min(from.row, end.row), left: Math.min(from.col, end.col), bottom: Math.max(from.row, end.row), right: Math.max(from.col, end.col) };
}

// --- One sheet -----------------------------------------------------------------------------------

function readSheet(root: XmlElement, rels: Rels, book: Book, name: string): AnyNode[] {
  const cells = readCells(root, rels, book);
  const hiddenRows = new Set<number>();
  const data = childNamed(root, "sheetData");
  let at = -1;
  for (const row of data ? childrenNamed(data, "row") : []) {
    at = Number(attr(row, "r") ?? at + 2) - 1;
    if (/^(?:1|true)$/.test(attr(row, "hidden") ?? "")) hiddenRows.add(at);
  }
  const hiddenColumns = new Set<number>();
  for (const col of descendantsNamed(childNamed(root, "cols") ?? NOTHING, "col")) {
    if (!/^(?:1|true)$/.test(attr(col, "hidden") ?? "")) continue;
    const last = Math.min(Number(attr(col, "max")) - 1, LAST_COLUMN);
    for (let c = Number(attr(col, "min")) - 1; c <= last; c++) hiddenColumns.add(c);
  }

  const usedRows = [...cells.keys()].filter((r) => cells.get(r)!.size > 0).sort((a, b) => a - b);
  const usedColumns = [...new Set(usedRows.flatMap((r) => [...cells.get(r)!.keys()]))].sort((a, b) => a - b);
  book.tally.rows += usedRows.filter((r) => hiddenRows.has(r)).length;
  book.tally.columns += usedColumns.filter((c) => hiddenColumns.has(c)).length;

  let rows = withGaps(usedRows, hiddenRows);
  const columns = withGaps(usedColumns, hiddenColumns);
  const limit = Math.min(book.maxRows, Math.max(1, Math.floor(MAX_CELLS / Math.max(1, columns.length))));
  if (rows.length > limit) {
    book.diagnostics.degraded(
      DiagnosticCode.OFFICE_TABLE_CLAMPED, "worksheet",
      `Sheet "${name}" has ${rows.length.toLocaleString("en-US")} rows and only the first ${limit.toLocaleString("en-US")} were converted, because a longer table is no use in a document. Copy the part you need to a sheet of its own to convert it.`,
    );
    rows = rows.slice(0, limit);
  }

  const out: AnyNode[] = [];
  if (rows.length > 0 && columns.length > 0) out.push(buildTable(root, rels, book, cells, rows, columns));
  out.push(...readDrawings(root, rels, book, name));
  if (rels.has("comments")) book.tally.comments++;
  return out;
}

/** The visible indexes in use, with one empty index standing for each visible gap between them. */
function withGaps(used: number[], hidden: Set<number>): number[] {
  const skipped = [...hidden].sort((a, b) => a - b);
  let at = 0;
  let previous: number | undefined;
  const out: number[] = [];
  for (const i of used) {
    if (hidden.has(i)) continue;
    if (previous !== undefined && i > previous + 1) {
      while (at < skipped.length && skipped[at]! <= previous) at++;
      let free = previous + 1;
      while (at < skipped.length && skipped[at] === free && free < i) { at++; free++; }
      if (free < i) out.push(free);
    }
    out.push(i);
    previous = i;
  }
  return out;
}

type Grid = Map<number, Map<number, Cell>>;

function readCells(root: XmlElement, rels: Rels, book: Book): Grid {
  const links = new Map<string, string>();
  for (const el of descendantsNamed(childNamed(root, "hyperlinks") ?? NOTHING, "hyperlink")) {
    const url = externalLink(rels, attr(el, "id"));
    const at = parseRange(attr(el, "ref"));
    // A place in the address can be stored apart from it. A link to another cell has only that.
    const place = attr(el, "location");
    if (url && at) links.set(`${at.top},${at.left}`, place && !url.includes("#") ? `${url}#${place}` : url);
  }

  const grid: Grid = new Map();
  const data = childNamed(root, "sheetData");
  let row = -1;
  for (const rowEl of data ? childrenNamed(data, "row") : []) {
    const stated = Number(attr(rowEl, "r"));
    row = Number.isInteger(stated) && stated >= 1 && stated <= LAST_ROW + 1 ? stated - 1 : row + 1;
    const cells = grid.get(row) ?? new Map<number, Cell>();
    let column = -1;
    for (const c of childrenNamed(rowEl, "c")) {
      column = parseCellRef(attr(c, "r") ?? "")?.col ?? column + 1;
      const cell = readCell(c, book, links.get(`${row},${column}`));
      book.textLeft -= cell.runs.reduce((sum, r) => sum + r.text.length, 0);
      if (book.textLeft < 0) continue;
      if (cell.runs.some((r) => r.text !== "")) cells.set(column, cell);
    }
    grid.set(row, cells);
  }
  return grid;
}

function readCell(c: XmlElement, book: Book, link: string | undefined): Cell {
  const style = book.styles[Number(attr(c, "s") ?? 0)] ?? PLAIN;
  const type = attr(c, "t") ?? "n";
  const v = childNamed(c, "v");
  const raw = v ? textOf(v) : "";
  const formula = childNamed(c, "f");
  let url = link;
  if (formula) {
    book.tally.formulas++;
    url ??= /^HYPERLINK\(\s*"([^"]+)"/i.exec(textOf(formula))?.[1];
  }
  const done = (text: string, kind: Cell["kind"]): Cell => ({ runs: [{ text, marks: [], url }], kind, style });

  const string = (runs: TextRun[]): Cell => {
    // A format can add words around text too, but not inside text with formatting of its own.
    if (runs.length === 1) return done(formatText(runs[0]!.text, style.format), "text");
    return { runs: runs.map((r) => ({ ...r, url })), kind: "text", style };
  };

  switch (type) {
    case "s": return string(book.strings[Number(raw)] ?? []);
    case "inlineStr": {
      const is = childNamed(c, "is");
      return string(is ? readRuns(is) : []);
    }
    case "b": return done(raw === "1" ? "TRUE" : "FALSE", "other");
    case "e": return done(raw, "other");
    case "str": return done(formatText(raw, style.format), "text");
    default: break;
  }
  if (raw.trim() === "") {
    // Written by a program that does not calculate. An empty cell would hide that.
    if (!formula || textOf(formula) === "") return done("", "other");
    book.tally.formulas--;
    book.tally.unsaved++;
    return done(`=${textOf(formula)}`, "text");
  }
  const number = type === "d" ? serialOf(raw, book.date1904) : Number(raw);
  if (number === undefined || Number.isNaN(number)) return done(raw, "text");
  const shown = formatNumber(number, type === "d" && style.format === "General" ? "yyyy-mm-dd" : style.format, book.date1904);
  if (shown.regional || style.regional) book.tally.regional = true;
  return done(shown.text, "number");
}

function buildTable(root: XmlElement, rels: Rels, book: Book, cells: Grid, rows: number[], columns: number[]): AnyNode {
  // Merged ranges are stated for the sheet, not on the cells. Placed on the visible grid, each
  // gives one cell its spans and removes the others.
  const spans = new Map<string, { range: Range; rowSpan: number; colSpan: number }>();
  const covered = new Set<string>();
  for (const el of descendantsNamed(childNamed(root, "mergeCells") ?? NOTHING, "mergeCell")) {
    const range = parseRange(attr(el, "ref"));
    if (!range) continue;
    const [r0, r1] = [lowerBound(rows, range.top), lowerBound(rows, range.bottom + 1)];
    const [c0, c1] = [lowerBound(columns, range.left), lowerBound(columns, range.right + 1)];
    if (r1 <= r0 || c1 <= c0) continue;
    // Excel does not allow ranges to overlap. A file that has it is damaged or hostile.
    if (covered.has(`${r0},${c0}`) || spans.has(`${r0},${c0}`)) continue;
    spans.set(`${r0},${c0}`, { range, rowSpan: r1 - r0, colSpan: c1 - c0 });
    for (let r = r0; r < r1; r++) for (let c = c0; c < c1; c++) if (r !== r0 || c !== c0) covered.add(`${r},${c}`);
  }

  const headerRows = countHeaderRows(root, rels, book, cells, rows, columns, spans.size > 0 ? spans : undefined);
  const align = columns.map((): Set<string | null> => new Set());
  const table: AnyNode = {
    type: "table",
    children: rows.map((row, r) => {
      const out: AnyNode[] = [];
      columns.forEach((column, c) => {
        if (covered.has(`${r},${c}`)) return;
        const span = spans.get(`${r},${c}`);
        const cell = span ? cells.get(span.range.top)?.get(span.range.left) : cells.get(row)?.get(column);
        const isHeader = r < headerRows;
        const node = makeCell([], { rowSpan: span?.rowSpan, colSpan: span?.colSpan, isHeader });
        node.children = cell ? cellText(cell, isHeader) : [];
        out.push(node);
        const side = cell && !isHeader && node["colSpan"] === 1 ? sideOf(cell) : undefined;
        // Words over a column of numbers are its heading, whether or not the file says so.
        if (side !== undefined && !(side === null && r === 0 && rows.length > 1)) align[c]!.add(side);
      });
      return { type: "tableRow", children: out };
    }),
  };
  if (headerRows > 0) table["headerRowCount"] = headerRows;
  const sides = align.map((seen) => (seen.size === 1 ? [...seen][0]! : null));
  if (sides.some((s) => s !== null)) table["align"] = sides;
  return table;
}

/** The first position whose value is at least `value`. */
function lowerBound(sorted: number[], value: number): number {
  let low = 0;
  let high = sorted.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (sorted[mid]! < value) low = mid + 1;
    else high = mid;
  }
  return low;
}

function cellText(cell: Cell, isHeader: boolean): AnyNode[] {
  // A header is drawn bold wherever it goes, so saying it twice only adds asterisks.
  const own = isHeader ? cell.style.marks.filter((m) => m !== "strong") : cell.style.marks;
  return phrasing(cell.runs.map((r) => ({ ...r, marks: [...new Set([...own, ...r.marks])] })));
}

/** Where Excel puts the text: numbers go right unless told otherwise. `undefined` has no say. */
function sideOf(cell: Cell): string | null | undefined {
  switch (cell.style.align) {
    case "left": case "right": case "center": return cell.style.align;
    case "centerContinuous": return "center";
    default: return cell.kind === "number" ? "right" : cell.kind === "text" ? null : undefined;
  }
}

/**
 * How many rows at the top are headings. Only what the file states or draws: an Excel table, a
 * filter, a frozen pane, or a first row set in bold over rows that are not.
 */
function countHeaderRows(root: XmlElement, rels: Rels, book: Book, cells: Grid, rows: number[], columns: number[], spans: Map<string, unknown> | undefined): number {
  const top = rows[0]!;
  const filter = parseRange(attr(childNamed(root, "autoFilter") ?? NOTHING, "ref"));
  if (filter?.top === top) return 1;
  for (const [id, rel] of rels.byId) {
    if (!rel.type.endsWith("/table")) continue;
    const table = book.pkg.xml(rels.part(id) ?? "");
    if (table && attr(table, "headerRowCount") !== "0" && parseRange(attr(table, "ref"))?.top === top) return 1;
  }
  const pane = descendantsNamed(childNamed(root, "sheetViews") ?? NOTHING, "pane")[0];
  if (pane && /^frozen/.test(attr(pane, "state") ?? "")) {
    const frozen = lowerBound(rows, Number(attr(pane, "ySplit") ?? 0));
    // A deep frozen area is a dashboard, not a heading.
    if (frozen >= 1 && frozen <= 3 && frozen < rows.length) return frozen;
  }
  const isBold = (row: number | undefined): boolean => {
    const filled = row === undefined ? [] : [...(cells.get(row)?.values() ?? [])];
    return filled.length > 0 && filled.length * 2 > columns.length && filled.every((c) => c.style.marks.includes("strong"));
  };
  if (rows.length > 1 && isBold(top) && !isBold(rows[1]) && spans?.has("0,0") !== true) return 1;
  return 0;
}

// --- Pictures and charts --------------------------------------------------------------------------

function readDrawings(root: XmlElement, rels: Rels, book: Book, name: string): AnyNode[] {
  const drawing = childNamed(root, "drawing");
  const path = rels.part(drawing && attr(drawing, "id"));
  const xml = path === undefined ? undefined : book.pkg.xml(path);
  if (!xml || path === undefined) return [];
  const own = relationships(book.pkg, path);
  const out: AnyNode[] = [];
  for (const pic of descendantsNamed(xml, "pic")) {
    const image = pictureOf(pic, book.pkg, own, book.doc);
    if (image) out.push({ type: "paragraph", children: [image] });
  }
  const charts = descendantsNamed(xml, "graphicFrame").length;
  if (charts > 0) {
    book.diagnostics.lost(DiagnosticCode.DOCX_EMBEDDED_OBJECT, "chart", `Sheet "${name}" has ${plural(charts, "chart")}, which cannot be converted. The numbers behind it are in the table if they are on a visible sheet. Copy the chart as a picture to keep it.`);
  }
  for (const shape of descendantsNamed(xml, "sp")) {
    const body = childNamed(shape, "txBody");
    for (const p of body ? childrenNamed(body, "p") : []) {
      const text = phrasing([{ text: descendantsNamed(p, "t").map(textOf).join(""), marks: [] }]);
      if (text.length > 0) out.push({ type: "paragraph", children: text });
    }
  }
  return out;
}
