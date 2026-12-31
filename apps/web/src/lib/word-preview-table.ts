/** Which parts of a table style a cell takes, and which lines are drawn round it. */
import { attr, kid, kids, number } from "@/lib/word-preview-xml";

export interface TableLook {
  firstRow: boolean;
  lastRow: boolean;
  firstColumn: boolean;
  lastColumn: boolean;
  bandRows: boolean;
  bandColumns: boolean;
}

/** The ticks under "Table Style Options". Newer files spell them out, older ones pack them in one number. */
export function readLook(tblLook: Element | undefined): TableLook {
  const packed = Number.parseInt(attr(tblLook, "val") ?? "0", 16) || 0;
  const flag = (name: string, bit: number): boolean => {
    const said = attr(tblLook, name);
    return said === undefined ? (packed & bit) !== 0 : /^(1|true|on)$/.test(said);
  };
  return {
    firstRow: flag("firstRow", 0x20), lastRow: flag("lastRow", 0x40),
    firstColumn: flag("firstColumn", 0x80), lastColumn: flag("lastColumn", 0x100),
    bandRows: !flag("noHBand", 0x200), bandColumns: !flag("noVBand", 0x400),
  };
}

export interface Shape {
  look: TableLook;
  rows: number;
  columns: number;
  rowBand: number;
  columnBand: number;
}

/** The parts of the style that apply to a cell. A later one wins over an earlier one. */
export function rolesAt(shape: Shape, row: number, column: number): string[] {
  const { look, rows, columns } = shape;
  const isFirstRow = look.firstRow && row === 0;
  const isLastRow = look.lastRow && row === rows - 1 && !isFirstRow;
  const isFirstColumn = look.firstColumn && column === 0;
  const isLastColumn = look.lastColumn && column === columns - 1 && !isFirstColumn;
  const roles: string[] = [];
  if (look.bandColumns && !isFirstColumn && !isLastColumn) {
    const band = Math.floor((column - (look.firstColumn ? 1 : 0)) / shape.columnBand);
    roles.push(band % 2 === 0 ? "band1Vert" : "band2Vert");
  }
  if (look.bandRows && !isFirstRow && !isLastRow) {
    const band = Math.floor((row - (look.firstRow ? 1 : 0)) / shape.rowBand);
    roles.push(band % 2 === 0 ? "band1Horz" : "band2Horz");
  }
  if (isFirstColumn) roles.push("firstCol");
  if (isLastColumn) roles.push("lastCol");
  if (isFirstRow) roles.push("firstRow");
  if (isLastRow) roles.push("lastRow");
  if (isFirstRow && isLastColumn) roles.push("neCell");
  if (isFirstRow && isFirstColumn) roles.push("nwCell");
  if (isLastRow && isLastColumn) roles.push("seCell");
  if (isLastRow && isFirstColumn) roles.push("swCell");
  return roles;
}

export interface Place {
  row: number;
  rowEnd: number;
  column: number;
  columnEnd: number;
}

export type Sides<T> = Partial<Record<"top" | "right" | "bottom" | "left", T>>;

/** A set of lines, and the part of the table it goes round: a role, one `cell`, or the whole. */
export interface LineLayer {
  lines: Element | undefined;
  role: string | undefined;
}

/**
 * The line each side of a cell takes. `top` and its fellows are the outer edge of the part they
 * were set for, and the lines within it are `insideH` and `insideV`.
 */
export function cellLines(shape: Shape, place: Place, layers: readonly LineLayer[]): Sides<Element> {
  const isIn = (role: string | undefined, row: number, column: number): boolean =>
    role !== "cell" && row >= 0 && column >= 0 && row < shape.rows && column < shape.columns && (role === undefined || rolesAt(shape, row, column).includes(role));
  const found: Sides<Element> = {};
  for (const { lines, role } of layers) {
    if (!lines) continue;
    const take = (side: keyof Sides<Element>, isInside: boolean, inner: string, ...outer: string[]): void => {
      const line = isInside ? kid(lines, inner) : outer.map((name) => kid(lines, name)).find(Boolean);
      if (line) found[side] = line;
    };
    take("top", isIn(role, place.row - 1, place.column), "insideH", "top");
    take("bottom", isIn(role, place.rowEnd + 1, place.column), "insideH", "bottom");
    take("left", isIn(role, place.row, place.column - 1), "insideV", "left", "start");
    take("right", isIn(role, place.row, place.columnEnd + 1), "insideV", "right", "end");
  }
  return found;
}

export interface Cell extends Place {
  element: Element;
  span: number;
  merge: "start" | "goesOn" | undefined;
}

/** Where every cell sits on the grid, with merged cells reaching to their last row. */
export function layCells(rows: readonly Element[], cellsOf: (row: Element) => Element[]): { cells: Cell[][]; columns: number } {
  const open = new Map<number, Cell>();
  let columns = 1;
  const cells = rows.map((tr, row) => {
    let column = clampSpan(kid(kid(tr, "trPr"), "gridBefore"), 0);
    return cellsOf(tr).map((element) => {
      const span = clampSpan(kid(element, "tcPr", "gridSpan"), 1);
      const vMerge = kid(element, "tcPr", "vMerge");
      const above = open.get(column);
      const merge = !vMerge ? undefined : attr(vMerge, "val") === "restart" || !above ? "start" : "goesOn";
      const cell: Cell = { element, span, merge, row, rowEnd: row, column, columnEnd: column + span - 1 };
      if (merge === "goesOn") above!.rowEnd = row;
      else if (merge === "start") open.set(column, cell);
      else open.delete(column);
      column += span;
      columns = Math.max(columns, column);
      return cell;
    });
  });
  return { cells, columns };
}

function clampSpan(el: Element | undefined, least: number): number {
  return Math.min(200, Math.max(least, Math.floor(number(attr(el, "val")) ?? least)));
}

export const rowsOf = (tbl: Element): Element[] => gather(tbl, "tr");
export const cellsOf = (tr: Element): Element[] => gather(tr, "tc");

/** Rows and cells can be wrapped in content controls and tracked insertions. */
function gather(parent: Element, name: string): Element[] {
  return kids(parent).flatMap((el) => {
    if (el.localName === name) return kid(el, "trPr", "del") ? [] : [el];
    return /^(sdt|sdtContent|ins|moveTo|customXml)$/.test(el.localName) ? gather(el, name) : [];
  });
}
