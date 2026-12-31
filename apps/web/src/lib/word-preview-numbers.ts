/** The numbers and bullets Word works out for itself and does not store in the file. */
import { attr, kid, kids, number, val } from "@/lib/word-preview-xml";

function letters(n: number): string {
  // Word goes on with aa, bb, cc after z.
  return n < 1 ? "" : String.fromCharCode(97 + ((n - 1) % 26)).repeat(Math.min(30, Math.floor((n - 1) / 26) + 1));
}

function roman(n: number): string {
  if (n < 1 || n > 9999) return String(n);
  let left = n;
  let text = "";
  for (const [value, sign] of [[1000, "m"], [900, "cm"], [500, "d"], [400, "cd"], [100, "c"], [90, "xc"], [50, "l"], [40, "xl"], [10, "x"], [9, "ix"], [5, "v"], [4, "iv"], [1, "i"]] as const) {
    while (left >= value) { text += sign; left -= value; }
  }
  return text;
}

export function formatNumber(n: number, format: string | undefined): string {
  switch (format) {
    case "none": return "";
    case "lowerLetter": return letters(n);
    case "upperLetter": return letters(n).toUpperCase();
    case "lowerRoman": return roman(n);
    case "upperRoman": return roman(n).toUpperCase();
    case "decimalZero": return String(n).padStart(2, "0");
    case "ordinal": return n + (n % 100 > 10 && n % 100 < 14 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th"));
    default: return String(n);
  }
}

const SYMBOL: Record<number, string> = {
  0xb7: "•", 0xa8: "♦", 0xae: "→", 0xde: "⇒", 0xb0: "°", 0xb1: "±", 0xb4: "×", 0xb8: "÷", 0xa3: "≤", 0xb3: "≥", 0xb9: "≠",
  0xa5: "∞", 0xd6: "√", 0xe5: "∑", 0xd2: "®", 0xd3: "©", 0xd4: "™", 0x2d: "−", 0xac: "←", 0xab: "↔", 0xbb: "≈", 0xce: "∈",
  0x61: "α", 0x62: "β", 0x67: "γ", 0x64: "δ", 0x65: "ε", 0x6c: "λ", 0x6d: "μ", 0x70: "π", 0x73: "σ", 0x71: "θ", 0x77: "ω", 0x44: "Δ", 0x53: "Σ", 0x57: "Ω",
};
const WINGDINGS: Record<number, string> = {
  0xa7: "▪", 0x6e: "■", 0x6c: "●", 0x71: "❑", 0x6f: "□", 0xa8: "◻", 0xd8: "➢", 0xfc: "✓", 0xfb: "✗", 0xfe: "☑", 0xfd: "☒", 0x76: "❖",
  0x75: "◆", 0xe0: "→", 0xdf: "←", 0xe8: "➔", 0xf0: "⇨", 0x4a: "☺", 0x4c: "☹", 0x9f: "•", 0x9e: "·", 0xa1: "○", 0x28: "☎", 0x2a: "✉", 0xab: "★", 0x46: "☞",
};

/** A character of a symbol font as the ordinary character that looks like it, where there is one. */
export function plainSymbol(code: number, font: string | undefined): string | undefined {
  const table = /^symbol$/i.test(font ?? "") ? SYMBOL : /^wingdings$/i.test(font ?? "") ? WINGDINGS : undefined;
  return table?.[code >= 0xf000 && code <= 0xf0ff ? code - 0xf000 : code];
}

export interface Level {
  element: Element;
  format: string | undefined;
  start: number;
  /** The level whose numbers restart this one. */
  restart: number | undefined;
}

interface List {
  key: string;
  levels: Map<number, Level>;
  starts: Map<number, number>;
}

export interface Label {
  text: string;
  level: Level;
  isBullet: boolean;
  suffix: string;
}

/** Counts through the document in reading order. */
export class Lists {
  private readonly lists = new Map<string, List>();
  private readonly counts = new Map<string, number[]>();
  private readonly begun = new Set<string>();

  constructor(numbering: Document | undefined) {
    const root = numbering?.documentElement;
    const shared = new Map(kids(root, "abstractNum").map((a) => [attr(a, "abstractNumId"), a]));
    const byStyle = new Map(kids(root, "abstractNum").map((a) => [val(a, "styleLink"), a]));
    for (const num of kids(root, "num")) {
      const id = attr(num, "numId");
      let source = shared.get(val(num, "abstractNumId"));
      const link = val(source, "numStyleLink");
      if (link !== undefined) source = byStyle.get(link) ?? source;
      if (id === undefined || !source) continue;
      const list: List = { key: attr(source, "abstractNumId") ?? id, levels: new Map(), starts: new Map() };
      for (const lvl of kids(source, "lvl")) list.levels.set(number(attr(lvl, "ilvl")) ?? 0, readLevel(lvl));
      for (const change of kids(num, "lvlOverride")) {
        const at = number(attr(change, "ilvl")) ?? 0;
        const lvl = kid(change, "lvl");
        if (lvl) list.levels.set(at, readLevel(lvl));
        const start = number(val(change, "startOverride"));
        if (start !== undefined) list.starts.set(at, start);
      }
      this.lists.set(id, list);
    }
  }

  level(id: string, at: number): Level | undefined {
    return this.lists.get(id)?.levels.get(at);
  }

  /** The level that names a paragraph style as its own. */
  levelOfStyle(id: string, style: string | undefined): number | undefined {
    for (const [at, level] of this.lists.get(id)?.levels ?? []) if (val(level.element, "pStyle") === style) return at;
    return undefined;
  }

  next(id: string, at: number): Label | undefined {
    const list = this.lists.get(id);
    const level = list?.levels.get(at);
    if (!list || !level) return undefined;
    let counts = this.counts.get(list.key);
    if (!counts) this.counts.set(list.key, (counts = []));

    // Lists that share a definition go on counting, unless this one says where it starts.
    if (!this.begun.has(id)) {
      this.begun.add(id);
      for (const [l, start] of list.starts) counts[l] = start - 1;
      if (list.starts.size > 0) counts.length = Math.min(counts.length, Math.max(...list.starts.keys()) + 1);
    }
    counts[at] = (counts[at] ?? level.start - 1) + 1;
    for (let deeper = at + 1; deeper < counts.length; deeper++) {
      const restart = list.levels.get(deeper)?.restart;
      if (restart !== 0 && (restart === undefined || at < restart)) delete counts[deeper];
    }

    const isBullet = level.format === "bullet";
    const legal = kid(level.element, "isLgl") !== undefined;
    const pattern = val(level.element, "lvlText") ?? "";
    const text = isBullet ? pattern : pattern.replace(/%(\d)/g, (_, digit: string) => {
      const l = Number(digit) - 1;
      const other = list.levels.get(l);
      return formatNumber(counts[l] ?? other?.start ?? 1, legal && l !== at ? "decimal" : other?.format);
    });
    return { text, level, isBullet, suffix: val(level.element, "suff") ?? "tab" };
  }
}

function readLevel(element: Element): Level {
  return { element, format: val(element, "numFmt"), start: number(val(element, "start")) ?? 1, restart: number(val(element, "lvlRestart")) };
}
