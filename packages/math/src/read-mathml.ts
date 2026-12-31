/** Temml's MathML to the formula tree. */
import { childElements, isElement, textOf, type XmlElement } from "@markforge/ooxml";
import {
  BIG_OPERATORS,
  EMPTY,
  INTEGRALS,
  isEmpty,
  plainLetter,
  type ColumnAlign,
  type EquationRow,
  type LetterStyle,
  type MathNode,
  type StrikeLine,
} from "./formula.js";

/** Marks "the thing before is applied to the thing after". Invisible. */
const APPLY = "\u2061";
/** A sum's body ends at the first of these. */
const BODY_ENDS = new Set("=≠<>≤≥≈≃≅≡∼∝+−-±∓,;→⇒⟹⇔∈⊂⊆");
const ARROW = /^[←-⇿⟵-⟿⥂-⥐]$/u;
const BRACES = new Set("⏞⏟⏠⏡⎴⎵⏜⏝");
const LINES = new Set("‾¯_―─");

/** The combining mark for each character Temml sets above a letter. */
const ACCENTS: Record<string, string> = {
  "ˆ": "\u0302", "^": "\u0302", "ˇ": "\u030c", "˜": "\u0303", "~": "\u0303",
  "´": "\u0301", "ˊ": "\u0301", "`": "\u0300", "ˋ": "\u0300", "˘": "\u0306",
  "˙": "\u0307", ".": "\u0307", "¨": "\u0308", "˚": "\u030a", "→": "\u20d7",
  "\u20d7": "\u20d7", "←": "\u20d6", "↔": "\u20e1", "\u20db": "\u20db", "\u20dc": "\u20dc",
  "…": "\u20db", "….": "\u20dc",
};
const ACCENT_BAR = "\u0305";

const STRIKES: Record<string, StrikeLine> = {
  updiagonalstrike: "up",
  downdiagonalstrike: "down",
  horizontalstrike: "horizontal",
  verticalstrike: "vertical",
};

/** Stops before a tree so deep that a later walk, or Word itself, would give up on it. */
const MAX_DEPTH = 80;

export interface Formula {
  root: MathNode;
  /** What was left out, in words a reader can act on. */
  notes: string[];
}

export function readFormula(math: XmlElement): Formula {
  const reader = new Reader();
  return { root: reader.row(childElements(math)), notes: [...reader.notes] };
}

const style = (n: XmlElement): string => n.attrs["style"] ?? "";
const className = (n: XmlElement): string => n.attrs["class"] ?? "";
const is = (n: XmlElement | undefined, ...names: string[]): boolean => n !== undefined && names.includes(n.local);
const plainText = (n: XmlElement): string => textOf(n).replace(/[\ufe0e\ufe0f]/g, "").replace(/[ \t\r\n]+/g, " ").trim();
const isApply = (n: XmlElement | undefined): boolean => n?.local === "mo" && textOf(n) === APPLY;
const isFenceSign = (n: XmlElement): boolean => is(n, "mo") && n.attrs["fence"] === "true";
const isBoxed = (n: XmlElement): boolean => /border\s*:/.test(style(n));

/** Text that prints. A phantom takes up room but shows nothing. */
function visibleText(n: XmlElement): string {
  if (n.local === "mphantom") return "";
  return n.children.map((c) => (isElement(c) ? visibleText(c) : c.text)).join("").trim();
}

function colorOf(n: XmlElement): string | undefined {
  const hex = /(?:^|;)\s*color:\s*#([0-9a-f]{6})/i.exec(style(n)) ?? /^#([0-9a-f]{6})$/i.exec(n.attrs["mathcolor"] ?? "");
  return hex?.[1]!.toUpperCase();
}

/** Steps through wrappers that hold one thing and add nothing to it. */
function unwrap(n: XmlElement): XmlElement {
  let current = n;
  while (is(current, "mrow", "mstyle", "mpadded", "semantics") && !isBoxed(current) && colorOf(current) === undefined) {
    const inner = childElements(current);
    if (inner.length !== 1) break;
    current = inner[0]!;
  }
  return current;
}

/** A row that starts and ends with a pair of delimiters. */
function isFence(n: XmlElement): boolean {
  if (n.local !== "mrow") return false;
  const inner = childElements(n);
  const first = inner[0];
  const last = inner.at(-1);
  return (
    inner.length >= 2 && first !== undefined && last !== undefined &&
    isFenceSign(first) && first.attrs["form"] !== "postfix" &&
    isFenceSign(last) && last.attrs["form"] !== "prefix"
  );
}

function isBigOperator(n: XmlElement): boolean {
  let op = unwrap(n);
  if (is(op, "msub", "msup", "msubsup", "munder", "mover", "munderover")) op = unwrap(childElements(op)[0]!);
  return op.local === "mo" && BIG_OPERATORS.has(plainText(op));
}

/** The base of a script is empty when TeX wrote `{}_a` or, in chemistry, a phantom. */
const hasEmptyBase = (n: XmlElement): boolean => is(n, "msub", "msup", "msubsup") && visibleText(childElements(n)[0]!) === "";

const isLabelledArrow = (n: XmlElement | undefined): boolean => {
  const base = n && is(n, "mover", "munder", "munderover") ? unwrap(childElements(n)[0]!) : undefined;
  return base?.local === "mo" && base.attrs["stretchy"] === "true" && ARROW.test(plainText(base));
};

/** TeX spaces function names and labelled arrows by itself, and so do Word and Typst. */
function isAutomaticSpace(nodes: XmlElement[], i: number): boolean {
  if (nodes[i]!.local !== "mspace" || emWidth(nodes[i]!) >= 0.3) return false;
  return isApply(nodes[i + 2]) || isLabelledArrow(nodes[i + 1]) || isLabelledArrow(nodes[i - 1]);
}

function emWidth(n: XmlElement): number {
  const width = n.attrs["width"] ?? "0";
  const value = Number.parseFloat(width) || 0;
  return width.endsWith("pt") ? value / 10 : value;
}

function makeRow(items: MathNode[]): MathNode {
  return items.length === 1 ? items[0]! : { kind: "row", items };
}

class Reader {
  readonly notes = new Set<string>();
  private depth = 0;
  /** Set inside the scripts before an isotope symbol, where phantoms only fake alignment. */
  private skipHidden = false;

  row(elements: XmlElement[]): MathNode {
    const nodes = this.flatten(elements);
    const items: MathNode[] = [];
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i]!;
      if (isApply(n) || isAutomaticSpace(nodes, i)) continue;

      if (isBigOperator(n)) {
        let end = i + 1;
        while (end < nodes.length && !(is(nodes[end], "mo") && !isFenceSign(nodes[end]!) && BODY_ENDS.has(plainText(nodes[end]!)))) end++;
        items.push(this.bigOperator(n, nodes.slice(i + 1, end)));
        i = end - 1;
        continue;
      }

      if (isApply(nodes[i + 1])) {
        let from = i + 2;
        while (is(nodes[from], "mspace")) from++;
        let end = from;
        while (end < nodes.length && !this.endsArgument(nodes, end)) end++;
        const name = this.node(n);
        if (end > from) items.push({ kind: "function", name, argument: this.row(nodes.slice(from, end)) });
        else items.push(name, ...(end < nodes.length ? [{ kind: "space", em: 0.17 } as const] : []));
        i = end - 1;
        continue;
      }

      if (hasEmptyBase(n)) {
        if (visibleText(n) === "") continue;
        i += this.looseScripts(nodes, i, items);
        continue;
      }
      const item = this.node(n);
      if (!isEmpty(item)) items.push(item);
    }
    return makeRow(items);
  }

  /** Inlines plain rows and drops what holds nothing, so neighbours can be compared. */
  private flatten(elements: XmlElement[]): XmlElement[] {
    const out: XmlElement[] = [];
    for (const element of elements) {
      const n = unwrap(element);
      const inner = childElements(n);
      if (n.local === "mspace" && emWidth(n) === 0) continue;
      if (is(n, "mrow", "mstyle", "mpadded") && inner.length === 0) continue;
      if (n.local === "mrow" && !isBoxed(n) && !isFence(n) && colorOf(n) === undefined) out.push(...this.flatten(inner));
      else out.push(n);
    }
    return out;
  }

  private endsArgument(nodes: XmlElement[], i: number): boolean {
    const n = nodes[i]!;
    return n.local === "mspace" || (n.local === "mo" && !isFenceSign(n)) || isApply(nodes[i + 1]) || isBigOperator(n);
  }

  /**
   * Scripts with nothing under them belong to a neighbour: `H{}_2` to the one before, and
   * `{}^{14}C` to the one after. Returns how many extra nodes were used.
   */
  private looseScripts(nodes: XmlElement[], i: number, items: MathNode[]): number {
    const n = nodes[i]!;
    const previous = nodes[i - 1];
    const next = nodes[i + 1];
    const attaches =
      items.length > 0 && previous !== undefined && previous.local !== "mspace" &&
      (previous.local !== "mo" || previous.attrs["form"] === "postfix");
    let { sub, sup } = this.scriptsOf(n);
    if (attaches) {
      let used = 0;
      if (sub && !sup && next && next.local === "msup" && hasEmptyBase(next)) {
        sup = this.scriptsOf(next).sup;
        used = 1;
      }
      items.push(withScripts("scripts", items.pop()!, sub, sup));
      return used;
    }
    if (next && next.local !== "mo") {
      this.skipHidden = true;
      ({ sub, sup } = this.scriptsOf(n));
      this.skipHidden = false;
      items.push(withScripts("prescripts", this.node(next), sub, sup));
      return 1;
    }
    items.push(withScripts("scripts", EMPTY, sub, sup));
    return 0;
  }

  private scriptsOf(n: XmlElement): { sub: MathNode | undefined; sup: MathNode | undefined } {
    const parts = childElements(n);
    return {
      sub: n.local === "msup" ? undefined : this.node(parts[1]!),
      sup: n.local === "msub" ? undefined : this.node(parts.at(-1)!),
    };
  }

  private bigOperator(element: XmlElement, body: XmlElement[]): MathNode {
    const n = unwrap(element);
    const parts = childElements(n);
    const op = n.local === "mo" ? n : unwrap(parts[0]!);
    const symbol = plainText(op);
    const below = is(n, "msub", "msubsup", "munder", "munderover") ? this.node(parts[1]!) : undefined;
    const above = is(n, "msup", "msubsup", "mover", "munderover") ? this.node(parts.at(-1)!) : undefined;
    const color = colorOf(op) ?? colorOf(n);
    return {
      kind: "bigOperator",
      symbol,
      ...(below && !isEmpty(below) ? { below } : {}),
      ...(above && !isEmpty(above) ? { above } : {}),
      stacked: is(n, "munder", "mover", "munderover") || (n.local === "mo" && !INTEGRALS.has(symbol)),
      body: this.row(body),
      ...(color !== undefined ? { color } : {}),
    };
  }

  node(element: XmlElement): MathNode {
    const n = unwrap(element);
    if (++this.depth > MAX_DEPTH) throw new RangeError("formula nested too deeply");
    try {
      // One that stands apart from any row, as the base of a script does, has nothing to apply to.
      const node = n.local !== "mo" && isBigOperator(n) ? this.bigOperator(n, []) : this.read(n);
      const color = colorOf(n);
      return color === undefined || node.kind === "bigOperator" ? node : { kind: "color", color, body: node };
    } finally {
      this.depth--;
    }
  }

  private read(n: XmlElement): MathNode {
    const parts = childElements(n);
    const part = (i: number): MathNode => (parts[i] ? this.node(parts[i]) : EMPTY);
    switch (n.local) {
      case "math":
      case "mrow":
      case "mstyle":
      case "mpadded":
      case "semantics":
        if (n.attrs["mathbackground"]) this.notes.add("a background colour is left out");
        if (n.attrs["mathsize"]) this.notes.add("a change of text size is left out");
        if (isBoxed(n)) return { kind: "box", body: this.row(parts) };
        return isFence(n) ? this.fence(parts) : this.row(parts);
      case "annotation":
      case "annotation-xml":
      case "none":
      case "mprescripts":
        return EMPTY;
      case "mi":
        return this.identifier(n);
      case "mn":
        return makeRow(splitByStyle(plainText(n), {}));
      case "mo":
        return this.operator(n);
      case "mtext":
      case "ms":
        return words(n);
      case "mspace":
        if (n.attrs["mathbackground"]) this.notes.add("a drawn bar is left out");
        return { kind: "space", em: emWidth(n) };
      case "mphantom":
        return this.skipHidden ? EMPTY : { kind: "hidden", body: this.row(parts) };
      case "menclose": {
        const notation = (n.attrs["notation"] ?? "box").split(/\s+/);
        if (notation.includes("box")) return { kind: "box", body: this.row(parts) };
        const lines = Object.keys(STRIKES).filter((name) => notation.includes(name)).map((name) => STRIKES[name]!);
        if (lines.length === 0) this.notes.add("a frame around part of the equation is left out");
        return lines.length === 0 ? this.row(parts) : { kind: "strike", lines, body: this.row(parts) };
      }
      case "mfrac":
        return { kind: "fraction", top: part(0), bottom: part(1), line: !/^0/.test(n.attrs["linethickness"] ?? "") };
      case "msqrt":
        return { kind: "root", body: this.row(parts) };
      case "mroot":
        return { kind: "root", body: part(0), degree: part(1) };
      case "msub":
      case "msup":
      case "msubsup": {
        const { sub, sup } = this.scriptsOf(n);
        return withScripts("scripts", part(0), sub, sup);
      }
      case "mover":
      case "munder":
        return this.overOrUnder(n, parts);
      case "munderover": {
        const base = unwrap(parts[0]!);
        if (is(base, "mo") && ARROW.test(plainText(base))) {
          return arrow(plainText(base), this.arrowLabel(parts[2]!), this.arrowLabel(parts[1]!));
        }
        return { kind: "limits", base: part(0), below: part(1), above: part(2) };
      }
      case "mtable":
        return this.table(n);
      case "mmultiscripts":
        return this.multiscripts(parts);
      default:
        this.notes.add("part of the equation is shown without its layout");
        return this.row(parts);
    }
  }

  private identifier(n: XmlElement): MathNode {
    const text = plainText(n);
    const single = [...text].length === 1;
    const italic = single && n.attrs["mathvariant"] !== "normal" && /\p{L}/u.test(text);
    return makeRow(splitByStyle(text, italic ? { italic: true } : {}));
  }

  private operator(n: XmlElement): MathNode {
    const text = plainText(n).replaceAll(APPLY, "");
    const size = Number.parseFloat(n.attrs["minsize"] ?? "");
    if (size > 0 && text !== "") return { kind: "delimiter", text, size };
    // A word used as an operator, such as "mod", needs the room an operator sign would have.
    if (/^\p{L}{2,}$/u.test(text)) {
      const gap: MathNode = { kind: "space", em: 0.28 };
      return { kind: "row", items: [gap, { kind: "symbol", text, style: {} }, gap] };
    }
    // Temml gives a relation bar its own spacing. A bar that is a bracket has none.
    if (text === "|" && n.attrs["lspace"]) return { kind: "symbol", text: "∣", style: {} };
    return { kind: "symbol", text, style: {} };
  }

  private fence(parts: XmlElement[]): MathNode {
    const open = parts[0]!;
    const close = parts.at(-1)!;
    const groups: XmlElement[][] = [[]];
    const separators: string[] = [];
    for (const n of this.flatten(parts.slice(1, -1))) {
      // `\middle|` stretches with the brackets. An ordinary bar does not.
      if (n.local === "mo" && n.attrs["stretchy"] === "true" && n.attrs["form"] === "infix") {
        separators.push(plainText(n));
        groups.push([]);
      } else groups.at(-1)!.push(n);
    }
    const size = Number.parseFloat(open.attrs["minsize"] ?? "");
    return {
      kind: "fence",
      open: plainText(open),
      close: plainText(close),
      parts: groups.map((g) => this.row(g)),
      separators,
      grows: open.attrs["stretchy"] !== "false",
      ...(size > 0 ? { size } : {}),
    };
  }

  private overOrUnder(n: XmlElement, children: XmlElement[]): MathNode {
    const above = n.local === "mover";
    // Temml leaves an invisible sign and a space between a function name and what is below it.
    const parts = children.length > 2 ? [children[0]!, children.at(-1)!] : children;
    const mark = unwrap(parts[1]!);
    const symbol = plainText(mark);
    const base = (): MathNode => this.node(parts[0]!);
    if (mark.local === "mo") {
      if (BRACES.has(symbol)) return { kind: "brace", symbol, above, base: base() };
      if (LINES.has(symbol) && (!above || mark.attrs["stretchy"] !== "false")) return { kind: "line", above, base: base() };
      const accent = LINES.has(symbol) ? ACCENT_BAR : ACCENTS[symbol];
      if (above && accent !== undefined) return { kind: "accent", mark: accent, base: base() };
    }
    const under = unwrap(parts[0]!);
    if (under.local === "mo" && ARROW.test(plainText(under)) && under.attrs["stretchy"] !== "false" && parts[1]!.local !== "mo") {
      const label = this.arrowLabel(parts[1]!);
      return above ? arrow(plainText(under), label, undefined) : arrow(plainText(under), undefined, label);
    }
    return { kind: "limits", base: base(), ...(above ? { above: this.node(parts[1]!) } : { below: this.node(parts[1]!) }) };
  }

  /** Temml pads an arrow's label with spaces and a minimum width. Neither is content. */
  private arrowLabel(element: XmlElement): MathNode {
    let n = unwrap(element);
    if (is(n, "mover", "munder") && childElements(n)[1]?.local === "mspace") n = unwrap(childElements(n)[0]!);
    const parts = n.local === "mrow" ? childElements(n) : [n];
    return this.row(parts.filter((p) => p.local !== "mspace"));
  }

  private multiscripts(parts: XmlElement[]): MathNode {
    const split = parts.findIndex((p) => p.local === "mprescripts");
    const after = parts.slice(1, split === -1 ? undefined : split);
    const before = split === -1 ? [] : parts.slice(split + 1);
    if (after.length > 2 || before.length > 2) this.notes.add("only the first pair of side scripts is kept");
    const pair = (p: XmlElement[]): [MathNode | undefined, MathNode | undefined] => [p[0] && this.node(p[0]), p[1] && this.node(p[1])];
    let node = this.node(parts[0]!);
    if (after.length > 0) {
      const [sub, sup] = pair(after);
      node =
        node.kind === "symbol" && BIG_OPERATORS.has(node.text)
          ? { kind: "bigOperator", symbol: node.text, ...(sub ? { below: sub } : {}), ...(sup ? { above: sup } : {}), stacked: false, body: EMPTY }
          : withScripts("scripts", node, sub, sup);
    }
    if (before.length > 0) node = withScripts("prescripts", node, ...pair(before));
    return node;
  }

  private table(n: XmlElement): MathNode {
    const rows: EquationRow[] = [];
    const cells: XmlElement[][] = [];
    for (const row of childElements(n).filter((r) => is(r, "mtr", "mlabeledtr"))) {
      let tag = "";
      // The outer columns only push the equation to the middle. The last one holds its number.
      const own = childElements(row).filter((cell) => {
        if (!/padding:0;width:[\d.]+%/.test(style(cell).replace(/\s/g, ""))) return true;
        tag ||= plainText(cell);
        return false;
      });
      cells.push(own);
      rows.push({ cells: own.map((cell) => this.row(childElements(cell))), ...(tag ? { tag } : {}) });
    }
    if (rows.length === 0) return EMPTY;
    const width = Math.max(...rows.map((r) => r.cells.length));

    const verticalRules = new Set<number>();
    const horizontalRules = new Set<number>();
    cells.forEach((row, r) => row.forEach((cell, c) => {
      const css = style(cell);
      if (/border-left:/.test(css)) verticalRules.add(c);
      if (/border-right:/.test(css)) verticalRules.add(c + 1);
      if (/border-top:/.test(css)) horizontalRules.add(r);
      if (/border-bottom:/.test(css)) horizontalRules.add(r + 1);
    }));
    const hasRules = verticalRules.size + horizontalRules.size > 0;

    const alignOf = (cell: XmlElement | undefined): ColumnAlign =>
      cell && /tml-left/.test(className(cell)) ? "left" : cell && /tml-right/.test(className(cell)) ? "right" : "center";
    const columns = Array.from({ length: width }, (_, c) => alignOf(cells.find((r) => r[c])?.[c]));

    const isEquations =
      !hasRules && (/tml-jot/.test(className(n)) || /width:100%/.test(style(n)) || rows.some((r) => r.tag) ||
        (width === 1 && (n.attrs["displaystyle"] === "true" || /tml-small/.test(className(n)))) ||
        // `split` and `aligned` have no gap at the alignment point, unlike an `rl` array.
        (columns[0] === "right" && columns[1] === "left" && /padding-right:0em/.test(style(cells[0]![0]!))));
    if (isEquations) {
      const only = rows[0]!;
      return rows.length === 1 && only.tag === undefined && width === 1 ? only.cells[0]! : { kind: "equations", rows };
    }
    return {
      kind: "matrix",
      rows: rows.map((r) => Array.from({ length: width }, (_, c) => r.cells[c] ?? EMPTY)),
      columns,
      verticalRules: [...verticalRules].sort((a, b) => a - b),
      horizontalRules: [...horizontalRules].sort((a, b) => a - b),
    };
  }
}

function withScripts(kind: "scripts" | "prescripts", base: MathNode, sub: MathNode | undefined, sup: MathNode | undefined): MathNode {
  const hasSub = sub !== undefined && !isEmpty(sub);
  const hasSup = sup !== undefined && !isEmpty(sup);
  if (!hasSub && !hasSup) return base;
  return { kind, base, ...(hasSub ? { sub } : {}), ...(hasSup ? { sup } : {}) };
}

function arrow(symbol: string, above: MathNode | undefined, below: MathNode | undefined): MathNode {
  return {
    kind: "arrow",
    symbol,
    ...(above && !isEmpty(above) ? { above } : {}),
    ...(below && !isEmpty(below) ? { below } : {}),
  };
}

/** Consecutive characters of one alphabet become one symbol. */
function splitByStyle(text: string, fallback: LetterStyle): MathNode[] {
  return runsByStyle(text, fallback).map((r) => ({ kind: "symbol", ...r }));
}

function runsByStyle(text: string, fallback: LetterStyle): { text: string; style: LetterStyle }[] {
  const runs: { text: string; style: LetterStyle }[] = [];
  for (const char of text) {
    const found = plainLetter(char);
    const next = found ? { text: found.letter, style: found.style } : { text: char, style: fallback };
    const last = runs.at(-1);
    if (last && sameStyle(last.style, next.style)) last.text += next.text;
    else runs.push(next);
  }
  return runs;
}

const sameStyle = (a: LetterStyle, b: LetterStyle): boolean =>
  a.alphabet === b.alphabet && a.bold === b.bold && a.italic === b.italic;

function words(n: XmlElement): MathNode {
  const text = textOf(n).replace(/[\ufe0e\ufe0f]/g, "");
  if (/^\u00a0$/.test(text)) return { kind: "space", em: 0.33 };
  const fallback: LetterStyle = n.attrs["mathvariant"] === "monospace" ? { alphabet: "monospace" } : {};
  return makeRow(runsByStyle(text.replaceAll("\u00a0", " "), fallback).map((r) => ({ kind: "text", ...r })));
}
