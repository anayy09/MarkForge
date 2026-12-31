/**
 * A formula as a small tree of the things mathematics is made of.
 *
 * MathML says how a formula is laid out, and Temml's MathML also carries browser workarounds.
 * Reading it once into this tree keeps those out of the writers, so Word markup and Typst are
 * each a plain walk and cannot disagree about what an expression means.
 */

export type Alphabet = "double-struck" | "script" | "fraktur" | "sans-serif" | "monospace";

/** How a letter is drawn. A plain variable is `{ italic: true }`; a function name is `{}`. */
export interface LetterStyle {
  alphabet?: Alphabet;
  bold?: boolean;
  italic?: boolean;
}

export type ColumnAlign = "left" | "center" | "right";

export type MathNode =
  | { kind: "row"; items: MathNode[] }
  /** Letters, digits or one operator. */
  | { kind: "symbol"; text: string; style: LetterStyle }
  /** Ordinary words inside a formula. */
  | { kind: "text"; text: string; style: LetterStyle }
  | { kind: "space"; em: number }
  | { kind: "fraction"; top: MathNode; bottom: MathNode; line: boolean }
  | { kind: "root"; body: MathNode; degree?: MathNode }
  | { kind: "scripts"; base: MathNode; sub?: MathNode; sup?: MathNode }
  | { kind: "prescripts"; base: MathNode; sub?: MathNode; sup?: MathNode }
  /** Something set above or below its base, such as the `n → ∞` under a limit. */
  | { kind: "limits"; base: MathNode; below?: MathNode; above?: MathNode }
  /** A sum, product or integral, together with what it applies to. */
  | { kind: "bigOperator"; symbol: string; below?: MathNode; above?: MathNode; stacked: boolean; body: MathNode; color?: string }
  /** A named function and its argument. */
  | { kind: "function"; name: MathNode; argument: MathNode }
  /**
   * Brackets. An empty `open` or `close` is an invisible one. `grows` is TeX's `\left`, and
   * `size` a fixed height in em.
   */
  | { kind: "fence"; open: string; close: string; parts: MathNode[]; separators: string[]; grows: boolean; size?: number }
  /** One delimiter of a fixed size on its own, from `\big|`. */
  | { kind: "delimiter"; text: string; size: number }
  /** `mark` is a combining character. */
  | { kind: "accent"; mark: string; base: MathNode }
  | { kind: "line"; above: boolean; base: MathNode }
  | { kind: "brace"; symbol: string; above: boolean; base: MathNode }
  | { kind: "arrow"; symbol: string; above?: MathNode; below?: MathNode }
  | { kind: "box"; body: MathNode }
  | { kind: "strike"; lines: StrikeLine[]; body: MathNode }
  | { kind: "hidden"; body: MathNode }
  | { kind: "color"; color: string; body: MathNode }
  | {
      kind: "matrix";
      rows: MathNode[][];
      columns: ColumnAlign[];
      /** Position 0 is before the first column or row, position n after the last. */
      verticalRules: number[];
      horizontalRules: number[];
    }
  /** Lines of equations. Cells alternate right and left aligned, as in `align`. */
  | { kind: "equations"; rows: EquationRow[] };

export type StrikeLine = "up" | "down" | "horizontal" | "vertical";

export interface EquationRow {
  cells: MathNode[];
  /** The equation number as displayed, parentheses included. */
  tag?: string;
}

export const EMPTY: MathNode = { kind: "row", items: [] };

export const isEmpty = (n: MathNode | undefined): boolean =>
  n === undefined || (n.kind === "row" && n.items.every(isEmpty)) || ((n.kind === "symbol" || n.kind === "text") && n.text === "");

/** Operators that take a body: sums, products, integrals and large set operations. */
export const BIG_OPERATORS = new Set("∑∏∐∫∬∭⨌∮∯∰⋃⋂⋁⋀⨀⨁⨂⨄⨆");
export const INTEGRALS = new Set("∫∬∭⨌∮∯∰");

/**
 * Unicode's mathematical alphabets, as first code point and style. A letter's plain form comes
 * from compatibility normalisation, so only the style has to be looked up.
 */
const ALPHABET_BLOCKS: [number, LetterStyle][] = [
  [0x1d400, { bold: true }],
  [0x1d434, { italic: true }],
  [0x1d468, { bold: true, italic: true }],
  [0x1d49c, { alphabet: "script" }],
  [0x1d4d0, { alphabet: "script", bold: true }],
  [0x1d504, { alphabet: "fraktur" }],
  [0x1d538, { alphabet: "double-struck" }],
  [0x1d56c, { alphabet: "fraktur", bold: true }],
  [0x1d5a0, { alphabet: "sans-serif" }],
  [0x1d5d4, { alphabet: "sans-serif", bold: true }],
  [0x1d608, { alphabet: "sans-serif", italic: true }],
  [0x1d63c, { alphabet: "sans-serif", bold: true, italic: true }],
  [0x1d670, { alphabet: "monospace" }],
  [0x1d6a8, { bold: true }],
  [0x1d6e2, { italic: true }],
  [0x1d71c, { bold: true, italic: true }],
  [0x1d756, { alphabet: "sans-serif", bold: true }],
  [0x1d790, { alphabet: "sans-serif", bold: true, italic: true }],
  [0x1d7ca, { bold: true }],
  [0x1d7d8, { alphabet: "double-struck" }],
  [0x1d7e2, { alphabet: "sans-serif" }],
  [0x1d7ec, { alphabet: "sans-serif", bold: true }],
  [0x1d7f6, { alphabet: "monospace" }],
];

/** Letters of those alphabets that Unicode had already encoded elsewhere. */
const LETTERLIKE: [string, Alphabet][] = [
  ["ℝℂℕℙℚℤℍ", "double-struck"],
  ["ℬℰℱℋℐℒℳℛℯℊℴ", "script"],
  ["ℭℌℨ", "fraktur"],
];

/** The plain letter and style behind a mathematical alphabet character, if it is one. */
export function plainLetter(char: string): { letter: string; style: LetterStyle } | undefined {
  const letterlike = LETTERLIKE.find(([letters]) => letters.includes(char));
  if (letterlike) return { letter: char.normalize("NFKC"), style: { alphabet: letterlike[1] } };
  const code = char.codePointAt(0)!;
  if (code < 0x1d400 || code > 0x1d7ff) return undefined;
  const block = ALPHABET_BLOCKS.findLast(([first]) => code >= first)!;
  return { letter: char.normalize("NFKC"), style: block[1] };
}
