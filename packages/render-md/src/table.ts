/** Laying out a pipe table. Shared by the renderer and `fmt`, so the two agree. */

export type Align = "left" | "right" | "center" | null | undefined;

/** Beyond this many columns of text a padded table is harder to read in source, not easier. */
const MAX_WIDTH = 120;

/** One line per row, the delimiter row second. `cells` already have their pipes escaped. */
export function layoutTable(cells: string[][], align: Align[]): string[] {
  const columns = Math.max(...cells.map((row) => row.length), align.length);
  const widths = columnWidths(cells, columns);
  const padded = isNarrow(widths);
  const line = (row: string[], length: number): string =>
    `| ${Array.from({ length }, (_, c) => (padded ? pad(row[c] ?? "", widths[c]!, align[c]) : (row[c] ?? ""))).join(" | ")} |`.replace(/\|  (?=\|)/g, "| ");
  const rule = Array.from({ length: columns }, (_, c) => {
    const width = padded ? widths[c]! : 3;
    const a = align[c];
    return `${a === "left" || a === "center" ? ":" : "-"}${"-".repeat(width - 2)}${a === "right" || a === "center" ? ":" : "-"}`;
  });
  const [head, ...body] = cells;
  return [line(head ?? [], columns), `| ${rule.join(" | ")} |`, ...body.map((row) => line(row, row.length))];
}

/** Whether the table is narrow enough for its columns to be lined up in the source. */
export const canLineUp = (cells: string[][]): boolean => isNarrow(columnWidths(cells, Math.max(...cells.map((row) => row.length))));

const isNarrow = (widths: number[]): boolean => widths.reduce((n, w) => n + w + 3, 1) <= MAX_WIDTH;

const columnWidths = (cells: string[][], columns: number): number[] =>
  Array.from({ length: columns }, (_, c) => Math.max(3, ...cells.map((row) => displayWidth(row[c] ?? ""))));

function pad(text: string, width: number, align: Align): string {
  const gap = width - displayWidth(text);
  const left = align === "right" ? gap : align === "center" ? Math.floor(gap / 2) : 0;
  return " ".repeat(left) + text + " ".repeat(gap - left);
}

/** Width in terminal cells: East Asian text and emoji take two, marks and joiners none. */
export function displayWidth(text: string): number {
  let width = 0;
  for (const char of text) {
    if (/[\p{Mn}\p{Me}\p{Cf}\ufe0f]/u.test(char)) continue;
    const wide = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Emoji_Presentation}\u3000-\u303f\uff01-\uff60]/u.test(char);
    width += wide ? 2 : 1;
  }
  return width;
}
