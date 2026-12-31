/**
 * How wide the columns of a table should be, for the writers that have to say so. Word and PDF
 * share it, so a table has the same shape in both.
 */
import type { AnyNode } from "./traverse.js";

/** What every column asks for, in ems. */
export interface ColumnNeeds {
  /** Its longest word. Any narrower, and the word breaks or runs into the next column. */
  word: number[];
  /** Its longest line. Any wider is empty space. */
  line: number[];
}

export interface PlacedCell {
  /** The cell, or several that were put in one place. */
  cells: readonly AnyNode[];
  column: number;
  colSpan: number;
  isBold: boolean;
}

/** A word longer than this, in ems, is an address or a hash and may be broken. */
export const LONGEST_WORD = 14;

export function columnNeeds(placed: readonly PlacedCell[], columns: number, widthOf: LetterWidth = roughWidth): ColumnNeeds {
  const word = new Array<number>(columns).fill(0);
  const line = new Array<number>(columns).fill(0);
  const measured = placed.map((p) => ({ p, needs: measure(p.cells, p.isBold, widthOf) }));
  for (const { p, needs } of measured) {
    if (p.colSpan > 1) continue;
    word[p.column] = Math.max(word[p.column]!, needs.word);
    line[p.column] = Math.max(line[p.column]!, needs.line);
  }
  for (const { p, needs } of measured) {
    if (p.colSpan === 1) continue;
    const share = (have: number[], need: number): void => {
      const missing = need - sum(have.slice(p.column, p.column + p.colSpan));
      if (missing > 0) for (let c = p.column; c < p.column + p.colSpan; c += 1) have[c]! += missing / p.colSpan;
    };
    share(word, needs.word);
    share(line, needs.line);
  }
  return { word, line };
}

/**
 * Widths that fill the room. Every column gets its least, and what is left over goes to the
 * columns with more to say.
 */
export function shareRoom(min: readonly number[], max: readonly number[], room: number): number[] {
  if (sum(min) <= room) return spread(min, max, room);
  // Too wide. Only the longest words are broken: the widest columns come down to a common width
  // and the rest keep what they need.
  let rest = room;
  const ascending = [...min].sort((x, y) => x - y);
  let limit = room / min.length;
  for (const [i, v] of ascending.entries()) {
    limit = rest / (min.length - i);
    if (v > limit) break;
    rest -= v;
  }
  return min.map((v) => Math.min(v, limit));
}

function spread(min: readonly number[], max: readonly number[], room: number): number[] {
  if (sum(max) <= room) return max.map((v) => v + ((room - sum(max)) * v) / sum(max));
  // One very long cell should not squeeze the short columns beside it into two lines each.
  const cap = max.map((v, i) => Math.max(min[i]!, Math.min(v, room * 0.5)));
  if (sum(cap) <= room) {
    const wanting = max.map((v, i) => v - cap[i]!);
    return cap.map((v, i) => v + ((room - sum(cap)) * wanting[i]!) / (sum(wanting) || 1));
  }
  const slack = cap.map((v, i) => v - min[i]!);
  return min.map((v, i) => v + ((room - sum(min)) * slack[i]!) / (sum(slack) || 1));
}

const sum = (values: readonly number[]): number => values.reduce((a, b) => a + b, 0);

/** How wide a letter is, in ems. */
export type LetterWidth = (letter: string, style: { isBold: boolean; isCode: boolean }) => number;

/** A line can end after a hyphen, but not inside 2026-01-05. */
export const HYPHEN_BREAK = /(?<=-)(?!\d)/u;

/** The longest word and the longest line of a cell, in ems. */
function measure(cells: readonly AnyNode[], bold: boolean, widthOf: LetterWidth): { word: number; line: number } {
  let longestWord = 0;
  let longestLine = 0;
  let word = 0;
  let line = 0;
  const endWord = (): void => {
    longestWord = Math.max(longestWord, word);
    word = 0;
  };
  const endLine = (): void => {
    endWord();
    longestLine = Math.max(longestLine, line);
    line = 0;
  };
  const text = (value: string, mono: boolean, heavy: boolean): void => {
    let isAfterHyphen = false;
    for (const ch of value) {
      if (isAfterHyphen && !/\d/.test(ch)) endWord();
      isAfterHyphen = ch === "-";
      if (/[\s\u200b]/.test(ch) && ch !== "\u00a0") {
        endWord();
        line += 0.27;
        continue;
      }
      const width = widthOf(ch, { isBold: heavy, isCode: mono });
      // Between these a line can end anywhere.
      if (!mono && WIDE.test(ch)) endWord();
      word += width;
      line += width;
    }
  };
  const walk = (node: AnyNode, heavy: boolean): void => {
    if (node.type === "text") text(typeof node["value"] === "string" ? node["value"] : "", false, heavy);
    else if (node.type === "inlineCode") text(String(node["value"] ?? ""), true, heavy);
    else if (node.type === "code") {
      for (const l of String(node["value"] ?? "").split("\n")) {
        text(l, true, false);
        endLine();
      }
    } else if (node.type === "inlineMath" || node.type === "math" || node.type === "equationBlock") {
      const ems = Math.min(20, String(node["value"] ?? node["source"] ?? "").replace(/\\[A-Za-z]+/g, "x").length * 0.5);
      word += ems;
      line += ems;
    } else if (node.type === "image") {
      const px = typeof node["widthPx"] === "number" ? node["widthPx"] : 192;
      longestWord = Math.max(longestWord, Math.min(9, px / 13.3));
      line += Math.min(28, px / 13.3);
    } else if (node.type === "break") endLine();
    else if (node.type === "table") {
      longestWord = Math.max(longestWord, 7);
      for (const row of node.children ?? []) {
        for (const cell of row.children ?? []) {
          walk(cell, heavy);
          line += 1.2;
        }
        endLine();
      }
    } else {
      const isBlock = ["paragraph", "heading", "listItem", "blockquote", "descriptionTerm", "descriptionDetails"].includes(node.type);
      if (isBlock) endLine();
      if (node.type === "listItem") line += 1.8;
      for (const child of node.children ?? []) walk(child, heavy || node.type === "strong");
      if (isBlock) endLine();
    }
  };
  for (const cell of cells) {
    walk(cell, bold);
    endLine();
  }
  // A list item's indent stands beside its longest word as well.
  return { word: longestWord + (cells.some((c) => c.children?.some((k) => k.type === "list")) ? 1.8 : 0), line: longestLine };
}

const WIDE = /[\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uff60]|(?![0-9#*])\p{Extended_Pictographic}/u;

/** For when the font is not known. A little generous: too narrow would break words. */
export const roughWidth: LetterWidth = (letter, { isBold, isCode }) => (isCode ? 0.56 : roughLetter(letter) * (isBold ? 1.08 : 1));

function roughLetter(ch: string): number {
  if (WIDE.test(ch)) return 1;
  if (/[iljtfrI.,:;'|!()[\]{}`/\\]/.test(ch)) return 0.34;
  if (/[mwMW@%]/.test(ch)) return 0.86;
  if (/[A-Z]/.test(ch)) return 0.64;
  return 0.54;
}
