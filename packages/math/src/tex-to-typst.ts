/**
 * The formula tree to Typst's equation language.
 *
 * Text from a document must never be read as Typst code, so nothing is written bare except
 * single letters and plain numbers. Every other character is escaped or inside a string.
 */
import { isEmpty, type LetterStyle, type MathNode, type StrikeLine } from "./formula.js";

const ALPHABETS: Record<NonNullable<LetterStyle["alphabet"]>, string> = {
  "double-struck": "bb",
  script: "cal",
  fraktur: "frak",
  "sans-serif": "sans",
  monospace: "mono",
};

const BRACES: Record<string, string> = {
  "⏞": "overbrace", "⏟": "underbrace", "⏠": "overshell", "⏡": "undershell",
  "⎴": "overbracket", "⎵": "underbracket", "⏜": "overparen", "⏝": "underparen",
};

const PRIMES: Record<string, number> = { "′": 1, "″": 2, "‴": 3, "⁗": 4 };

const STRIKES: Record<StrikeLine, string> = {
  up: "",
  down: "inverted: #true, ",
  horizontal: "angle: #90deg, ",
  vertical: "angle: #0deg, ",
};

export interface TypstMath {
  source: string;
  /** The equation number, when there is exactly one. The page layout places it at the margin. */
  tag?: string;
}

export function writeTypst(root: MathNode): TypstMath {
  if (root.kind !== "equations") return { source: write(root) };
  const tags = root.rows.map((r) => r.tag).filter((t) => t !== undefined);
  const inline = tags.length > 1;
  const lines = root.rows.map((row) => {
    const cells = row.cells.map((cell, i) => (i > 0 && i % 2 === 0 ? "#h(2em)" : "") + relationStart(cell, i) + write(cell));
    // Several numbers cannot each reach the margin, so they form a last column instead.
    if (inline && row.tag !== undefined) cells.push(...(cells.length % 2 === 1 ? [""] : []), `#h(2em)${string(row.tag)}`);
    return cells.join("&");
  });
  return { source: lines.join(" \\ "), ...(tags.length === 1 ? { tag: tags[0]! } : {}) };
}

/** A Typst string literal, which no text can end early. Shared with the PDF renderer. */
export const string = (s: string): string =>
  `"${s.replace(/[\r\n\t]+/g, " ").replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;

/**
 * Keeps two tokens from becoming one name. A space would do, except that Typst prints one beside
 * words, so a function call is set apart by an empty string instead.
 */
function join(tokens: string[]): string {
  return tokens.reduce((a, b) => {
    if (!/[\p{L}\p{N}]$/u.test(a) || !/^[\p{L}\p{N}]/u.test(b)) return a + b;
    return `${a}${/^[a-z]{2,}\(/.test(b) ? '""' : " "}${b}`;
  }, "");
}

/** An argument that is never empty, because Typst rejects a missing one. */
const slot = (n: MathNode | undefined): string => (n === undefined || isEmpty(n) ? '""' : write(n));

/** A relation at the start of a cell gets no space before it unless something is there. */
function relationStart(cell: MathNode, column: number): string {
  const first = cell.kind === "row" ? cell.items[0] : cell;
  return column % 2 === 1 && first?.kind === "symbol" && !/[\p{L}\p{N}]/u.test(first.text) ? '""' : "";
}

function write(n: MathNode): string {
  switch (n.kind) {
    case "row":
      return join(n.items.map(write));
    case "symbol":
      return symbol(n.text, n.style);
    case "text":
      return styled(string(n.text), { ...n.style, italic: n.style.italic ?? false });
    case "space":
      return `#h(${n.em}em)`;
    case "fraction":
      return n.line ? `frac(${slot(n.top)}, ${slot(n.bottom)})` : `mat(delim: #none, ${slot(n.top)}; ${slot(n.bottom)})`;
    case "root":
      return n.degree ? `root(${slot(n.degree)}, ${slot(n.body)})` : `sqrt(${slot(n.body)})`;
    case "scripts":
      return scripts(n);
    case "prescripts":
      return attach(slot(n.base), { tl: n.sup, bl: n.sub });
    case "limits":
      return attach(`limits(${slot(n.base)})`, { t: n.above, b: n.below });
    case "bigOperator": {
      const sign = n.color ? colored(n.color, symbol(n.symbol, {})) : symbol(n.symbol, {});
      return join([attach(`${n.stacked ? "limits" : "scripts"}(${sign})`, { t: n.above, b: n.below }), write(n.body)]);
    }
    case "function":
      return join([functionName(n.name), write(n.argument)]);
    case "fence":
      return fence(n);
    case "delimiter":
      return `lr(size: #${n.size}em, ${symbol(n.text, {})})`;
    case "accent":
      return `accent(${slot(n.base)}, #${string(n.mark)})`;
    case "line":
      return `${n.above ? "overline" : "underline"}(${slot(n.base)})`;
    case "brace":
      return `${BRACES[n.symbol] ?? (n.above ? "overbrace" : "underbrace")}(${slot(n.base)})`;
    case "arrow": {
      const hasLabel = n.above !== undefined || n.below !== undefined;
      const sign = `stretch(${symbol(n.symbol, {})}, size: #${hasLabel ? "(100% + 0.8em)" : "2em"})`;
      return `class("relation", ${attach(sign, { t: n.above, b: n.below })})`;
    }
    case "box":
      // Shifted so the middle of the box meets the line fractions sit on.
      return `#box(stroke: 0.5pt, inset: 3pt, baseline: 50% - 0.25em, $${slot(n.body)}$)`;
    case "strike":
      if (n.lines.includes("up") && n.lines.includes("down")) return `cancel(cross: #true, ${slot(n.body)})`;
      return `cancel(${STRIKES[n.lines[0] ?? "up"]}${slot(n.body)})`;
    case "hidden":
      return `#hide($${slot(n.body)}$)`;
    case "color":
      return colored(n.color, write(n.body));
    case "matrix":
      return matrix(n);
    case "equations":
      // Inside another construct Typst has no line breaks, so the lines become a table.
      return `mat(delim: #none, column-gap: #0pt, ${n.rows
        .map((row) =>
          row.cells
            .map((c, i) => {
              const gap = i > 0 && i % 2 === 0 ? "#h(2em)" : "";
              if (row.cells.length === 1) return slot(c);
              return i % 2 === 0 ? `${gap}${slot(c)}&` : `&${relationStart(c, i)}${slot(c)}`;
            })
            .join(", "),
        )
        .join("; ")})`;
  }
}

function attach(base: string, places: Record<string, MathNode | undefined>): string {
  const given = Object.entries(places).filter(([, n]) => n !== undefined);
  return given.length === 0 ? base : `attach(${base}, ${given.map(([place, n]) => `${place}: ${slot(n)}`).join(", ")})`;
}

const colored = (hex: string, content: string): string => `text(fill: #rgb("#${hex}"), ${content})`;

function functionName(n: MathNode): string {
  if (n.kind === "symbol") return `op(${string(n.text)})`;
  if (n.kind === "limits") return attach(`limits(${functionName(n.base)})`, { t: n.above, b: n.below });
  if (n.kind === "scripts") return attach(functionName(n.base), { t: n.sup, b: n.sub });
  return write(n);
}

function scripts(n: Extract<MathNode, { kind: "scripts" }>): string {
  // Typst would put a script on a relation above it. TeX puts it to the side.
  const base = n.base.kind === "symbol" && !/[\p{L}\p{N}]/u.test(n.base.text) ? `scripts(${write(n.base)})` : slot(n.base);
  const primes = n.sup?.kind === "symbol" ? PRIMES[n.sup.text] : undefined;
  if (primes === undefined) return attach(base, { t: n.sup, b: n.sub });
  return `attach(${base}, tr: primes(#${primes})${n.sub ? `, b: ${slot(n.sub)}` : ""})`;
}

function fence(n: Extract<MathNode, { kind: "fence" }>): string {
  const parts = n.parts.flatMap((p, i) => [write(p), n.separators[i] ? `mid(${symbol(n.separators[i], {})})` : ""]);
  const whole = join([symbol(n.open, {}), ...parts, symbol(n.close, {})]);
  if (!n.grows) return whole;
  return `lr(${n.size ? `size: #${n.size}em, ` : ""}${whole || '""'})`;
}

function matrix(n: Extract<MathNode, { kind: "matrix" }>): string {
  const list = (positions: number[]): string => `(${positions.map((p) => `${p},`).join("")})`;
  const rules =
    n.verticalRules.length + n.horizontalRules.length > 0
      ? `augment: #(hline: ${list(n.horizontalRules)}, vline: ${list(n.verticalRules)}, stroke: 0.5pt), `
      : "";
  // An alignment mark after a cell pushes it right, and one before pushes it left.
  const cell = (c: MathNode, i: number): string =>
    n.columns[i] === "right" ? `${slot(c)}&` : n.columns[i] === "left" ? `&${slot(c)}` : slot(c);
  return `mat(delim: #none, ${rules}${n.rows.map((r) => r.map(cell).join(", ")).join("; ")})`;
}

function symbol(text: string, style: LetterStyle): string {
  if (/^\d+(?:\.\d+)?$/.test(text) && !style.bold && !style.alphabet) return text;
  if (/[\p{L}\p{N}]/u.test(text)) {
    if (style.italic && !style.bold && !style.alphabet && [...text].length === 1) return text;
    return styled(string(text), style);
  }
  if (/\p{M}/u.test(text)) return string(text);
  // Typst counts this as a sign that takes one operand, which squeezes the operator after it.
  if (text === "∇") return 'class("normal", \\∇)';
  return [...text].filter((c) => c.trim() !== "" && !/\p{C}/u.test(c)).map((c) => `\\${c === "-" ? "−" : c}`).join("");
}

function styled(content: string, style: LetterStyle): string {
  let out = `${style.italic ? "italic" : "upright"}(${content})`;
  if (style.alphabet) out = `${ALPHABETS[style.alphabet]}(${style.italic ? out : content})`;
  return style.bold ? `bold(${out})` : out;
}
