/**
 * Word's equations as MathML.
 *
 * `docx-preview` writes equations with the wrong elements, so the preview reads them itself. The
 * engine's own reader ends in TeX and would need a TeX library in the page to be drawn.
 *
 * Elements are made through the DOM, so nothing in an equation can become markup.
 */
import { attr, kid, kids, number, on, val } from "@/lib/word-preview-xml";

const MATHML = "http://www.w3.org/1998/Math/MathML";
/** Deeper than any real equation. A file nested further is shown as its letters. */
const DEEPEST = 60;

const SKIP = /Pr$|^(del|moveFrom|bookmarkStart|bookmarkEnd|proofErr|commentRangeStart|commentRangeEnd|lastRenderedPageBreak)$/;

const ALPHABETS: Record<string, [upper: number, lower: number, digits?: number]> = {
  bold: [0x1d400, 0x1d41a, 0x1d7ce], "bold-italic": [0x1d468, 0x1d482, 0x1d7ce],
  script: [0x1d49c, 0x1d4b6], "bold-script": [0x1d4d0, 0x1d4ea], fraktur: [0x1d504, 0x1d51e], "bold-fraktur": [0x1d56c, 0x1d586],
  "double-struck": [0x1d538, 0x1d552, 0x1d7d8], "sans-serif": [0x1d5a0, 0x1d5ba, 0x1d7e2], monospace: [0x1d670, 0x1d68a, 0x1d7f6],
};
const GREEK_BOLD = { upper: 0x1d6a8, lower: 0x1d6c2 };
const GREEK_BOLD_ITALIC = { upper: 0x1d71c, lower: 0x1d736 };
/** Letters Unicode had already given a place of their own. */
const PLACED: Record<string, Record<string, string>> = {
  script: { B: "ℬ", E: "ℰ", F: "ℱ", H: "ℋ", I: "ℐ", L: "ℒ", M: "ℳ", R: "ℛ", e: "ℯ", g: "ℊ", o: "ℴ" },
  fraktur: { C: "ℭ", H: "ℌ", I: "ℑ", R: "ℜ", Z: "ℨ" },
  "double-struck": { C: "ℂ", H: "ℍ", N: "ℕ", P: "ℙ", Q: "ℚ", R: "ℝ", Z: "ℤ" },
};

/** A letter in another alphabet. Browsers no longer do this themselves. */
export function styledLetter(char: string, alphabet: string): string {
  const placed = PLACED[alphabet]?.[char];
  if (placed) return placed;
  const code = char.codePointAt(0)!;
  const [upper, lower, digits] = ALPHABETS[alphabet] ?? [];
  if (upper !== undefined && code >= 65 && code <= 90) return String.fromCodePoint(upper + code - 65);
  if (lower !== undefined && code >= 97 && code <= 122) return String.fromCodePoint(lower + code - 97);
  if (digits !== undefined && code >= 48 && code <= 57) return String.fromCodePoint(digits + code - 48);
  const greek = alphabet === "bold" ? GREEK_BOLD : alphabet === "bold-italic" ? GREEK_BOLD_ITALIC : undefined;
  if (greek && code >= 0x391 && code <= 0x3a9) return String.fromCodePoint(greek.upper + code - 0x391);
  if (greek && code >= 0x3b1 && code <= 0x3c9) return String.fromCodePoint(greek.lower + code - 0x3b1);
  return char;
}

/** Accents are stored as marks that combine, and drawn as the free-standing sign. */
const ACCENTS: Record<string, string> = {
  "\u0302": "^", "\u0303": "~", "\u0304": "¯", "\u0305": "¯", "\u0306": "˘", "\u0307": "˙", "\u0308": "¨", "\u030a": "˚", "\u030c": "ˇ",
  "\u0300": "`", "\u0301": "´", "\u20d7": "→", "\u20d6": "←", "\u20e1": "↔", "\u20d1": "⇀", "\u20d0": "↼", "\u20db": "⃛",
};

export interface MathOptions {
  /** The colour of a run on the paper in use, when it has one. */
  colour?: (run: Element) => string | undefined;
}

export function mathml(source: Element, doc: Document, options: MathOptions = {}): Element {
  const writer = new Writer(doc, options);
  if (source.localName !== "oMathPara") return writer.equation(source, false);
  const holder = doc.createElement("span");
  holder.setAttribute("class", "eq");
  const place = val(kid(source, "oMathParaPr"), "jc");
  if (place === "left" || place === "right") holder.setAttribute("style", `justify-content:${place === "left" ? "start" : "end"}`);
  const equations = kids(source, "oMath");
  const numbered = equations.length === 1 ? writer.numbered(equations[0]!) : undefined;
  if (numbered) {
    holder.appendChild(numbered.equation);
    const no = doc.createElement("span");
    no.setAttribute("class", "no");
    no.appendChild(numbered.number);
    holder.appendChild(no);
  } else if (equations.length > 1) {
    const column = doc.createElement("span");
    for (const e of equations) column.appendChild(writer.equation(e, true));
    holder.appendChild(column);
  } else for (const e of equations) holder.appendChild(writer.equation(e, true));
  return holder;
}

class Writer {
  private depth = 0;

  constructor(private readonly doc: Document, private readonly options: MathOptions) {}

  private el(name: string, attributes: Record<string, string> = {}, ...children: (Element | string)[]): Element {
    const made = this.doc.createElementNS(MATHML, name);
    for (const [k, v] of Object.entries(attributes)) made.setAttribute(k, v);
    for (const c of children) made.appendChild(typeof c === "string" ? this.doc.createTextNode(c) : c);
    return made;
  }

  equation(source: Element, isDisplay: boolean): Element {
    return this.el("math", isDisplay ? { display: "block" } : {}, ...this.parts(source));
  }

  /** An equation with `#(1)` at its end is one line of an array, and the number goes to the margin. */
  numbered(source: Element): { equation: Element; number: Element } | undefined {
    const inside = kids(source).filter((e) => !SKIP.test(e.localName));
    const lines = inside.length === 1 && inside[0]!.localName === "eqArr" ? kids(inside[0], "e") : [];
    if (lines.length !== 1) return undefined;
    const items = kids(lines[0]);
    const at = items.findIndex((r) => r.localName === "r" && textOf(r).includes("#"));
    if (at === -1) return undefined;
    const [before, after] = split(textOf(items[at]!), "#");
    const equation = this.el("math", { display: "block" }, ...withSigns([...items.slice(0, at).flatMap((e) => this.read(e)), ...this.letters(items[at]!, before)]));
    const number = this.el("math", {}, ...this.letters(items[at]!, after), ...items.slice(at + 1).flatMap((e) => this.read(e)));
    return { equation, number };
  }

  private parts(source: Element | undefined): Element[] {
    const made: Element[] = [];
    for (const e of kids(source)) {
      const isName = e.localName === "func" && made.length > 0 && !/^(mo|mspace)$/.test(made.at(-1)!.localName);
      if (isName) made.push(this.el("mspace", { width: "0.167em" }));
      made.push(...this.read(e));
    }
    return withSigns(made);
  }

  /** A script or a limit. Signs in one stand close to their neighbours. */
  private small(source: Element | undefined): Element {
    const made = this.one(source);
    const signs = made.localName === "mo" ? [made] : Array.from(made.getElementsByTagNameNS(MATHML, "mo"));
    for (const sign of signs) for (const side of ["lspace", "rspace"]) sign.setAttribute(side, "0");
    return made;
  }

  /** One element, whatever is inside. A script or a fraction takes exactly one. */
  private one(source: Element | undefined): Element {
    const parts = this.parts(source);
    return parts.length === 1 ? parts[0]! : this.el("mrow", {}, ...parts);
  }

  private read(n: Element): Element[] {
    if (SKIP.test(n.localName)) return [];
    if (this.depth >= DEEPEST) return [this.el("mtext", {}, (n.textContent ?? "").slice(0, 2000))];
    this.depth++;
    try {
      return this.structure(n);
    } finally {
      this.depth--;
    }
  }

  private structure(n: Element): Element[] {
    const settings = kid(n, `${n.localName}Pr`);
    const setting = (name: string): string | undefined => val(settings, name);
    const body = kid(n, "e");
    const part = (name: string): Element => (/^(sub|sup|lim)$/.test(name) ? this.small(kid(n, name)) : this.one(kid(n, name)));

    switch (n.localName) {
      case "r":
        return this.letters(n, textOf(n));
      case "f": {
        const type = setting("type");
        if (type === "lin") return [part("num"), this.el("mo", {}, "/"), part("den")];
        return [this.el("mfrac", type === "noBar" ? { linethickness: "0" } : {}, part("num"), part("den"))];
      }
      case "sSup": return [this.el("msup", {}, this.one(body), part("sup"))];
      case "sSub": return [this.el("msub", {}, this.one(body), part("sub"))];
      case "sSubSup": return [this.el("msubsup", {}, this.one(body), part("sub"), part("sup"))];
      case "sPre": return [this.el("mmultiscripts", {}, this.one(body), this.el("mprescripts"), part("sub"), part("sup"))];
      case "rad": {
        const degree = kid(n, "deg");
        const isSquare = on(kid(settings, "degHide")) === true || this.parts(degree).length === 0;
        return [isSquare ? this.el("msqrt", {}, ...this.parts(body)) : this.el("mroot", {}, this.one(body), this.one(degree))];
      }
      case "nary": return this.bigOperator(n, setting);
      case "d": return [this.delimited(n, setting)];
      case "m": return [this.matrix(n)];
      case "eqArr": return [this.lines(n)];
      case "func": return [part("fName"), this.el("mspace", { width: startsWithBracket(body) ? "0" : "0.167em" }), ...this.parts(body)];
      case "limLow": return [this.el("munder", {}, this.one(body), part("lim"))];
      case "limUpp": return [this.el("mover", {}, this.one(body), part("lim"))];
      case "acc": {
        const sign = setting("chr") ?? "\u0302";
        if (/[\u0304\u0305¯‾]/.test(sign)) return [this.ruled("top", body)];
        const isWide = (body?.textContent ?? "").trim().length > 1;
        const arrow = /[\u20d0\u20d1\u20d6\u20d7\u20e1]/.test(sign) && !isWide ? { style: "font-size:.65em" } : {};
        return [this.el("mover", { accent: "true" }, this.one(body), this.el("mo", { stretchy: String(isWide), ...arrow }, ACCENTS[sign] ?? sign))];
      }
      case "bar": return [this.ruled(setting("pos") === "top" ? "top" : "bottom", body)];
      case "groupChr": {
        const isTop = setting("pos") === "top";
        return [this.el(isTop ? "mover" : "munder", {}, this.one(body), this.el("mo", { stretchy: "true" }, setting("chr") ?? "⏟"))];
      }
      case "borderBox": {
        const sides = [["hideTop", "top"], ["hideBot", "bottom"], ["hideLeft", "left"], ["hideRight", "right"]] as const;
        const lines = sides.filter(([hide]) => on(kid(settings, hide)) !== true).map(([, side]) => `border-${side}:.5pt solid`);
        const struck = ["strikeH", "strikeBLTR", "strikeTLBR"].some((s) => on(kid(settings, s)) === true) ? ["text-decoration:line-through"] : [];
        return [this.el("mrow", { style: [...lines, "padding:2pt", ...struck].join(";") }, ...this.parts(body))];
      }
      case "phant":
        return on(kid(settings, "show")) === false ? [this.el("mphantom", {}, ...this.parts(body))] : this.parts(body);
      default:
        return this.parts(n);
    }
  }

  /** A line over or under. The sign for it does not stretch in every font. */
  private ruled(side: "top" | "bottom", body: Element | undefined): Element {
    return this.el("mrow", { style: `border-${side}:.06em solid;padding-${side}:.1em` }, ...this.parts(body));
  }

  private letters(run: Element, text: string): Element[] {
    if (text === "") return [];
    const math = kids(run, "rPr").find((p) => kids(p).some((c) => /^(sty|scr|nor|lit|brk|aln)$/.test(c.localName)));
    const word = kids(run, "rPr").find((p) => p !== math);
    const style = val(math, "sty") ?? "i";
    const isBold = style === "b" || style === "bi" || (math === undefined && on(kid(word, "b")) === true);
    const colour = this.options.colour?.(run);
    const made = on(kid(math, "nor")) === true
      ? [this.el("mtext", { style: "font-family:inherit" }, text.replace(/ /g, "\u00a0"))]
      : this.tokens(text, val(math, "scr"), style, isBold);
    if (colour) for (const e of made) e.setAttribute("style", `color:${colour}`);
    return made;
  }

  private tokens(text: string, script: string | undefined, style: string, isBold: boolean): Element[] {
    const isUpright = style === "p" || style === "b";
    const alphabet = script && script !== "roman" ? (isBold && ALPHABETS[`bold-${script}`] ? `bold-${script}` : script)
      : isBold ? (isUpright ? "bold" : "bold-italic") : undefined;
    const drawn = (s: string): string => (alphabet ? [...s].map((c) => styledLetter(c, alphabet)).join("") : s);
    // A name such as "max" is one word when upright, and a row of variables when not.
    const pieces = text.match(isUpright && !alphabet ? /\p{L}+|\d+(?:[.,]\d+)*|\s|./gsu : /\p{L}\p{M}*|\d+(?:[.,]\d+)*|\s|./gsu) ?? [];
    return pieces.map((s) => {
      if (/^\s$/.test(s)) return this.el("mspace", { width: SPACES[s] ?? "0.25em" });
      if (/^\p{L}/u.test(s)) return this.el("mi", isUpright && !alphabet || (alphabet && [...s].length === 1) ? { mathvariant: "normal" } : {}, drawn(s));
      if (/^\d/.test(s)) return this.el("mn", {}, drawn(s));
      if (/^[∂∇∞∅ℏ…⋯⋮⋱°%]$/u.test(s)) return this.el("mi", { mathvariant: "normal" }, s);
      return this.el("mo", s === "|" || s === "/" ? { stretchy: "false" } : /^[()[\]{}]$/.test(s) ? { stretchy: "false" } : {}, s === "-" ? "−" : s);
    });
  }

  private bigOperator(n: Element, setting: (name: string) => string | undefined): Element[] {
    const sign = setting("chr") ?? "∫";
    const isIntegral = /[∫∬∭∮∯∰]/u.test(sign);
    const isBeside = (setting("limLoc") ?? (isIntegral ? "subSup" : "undOvr")) === "subSup";
    const settings = kid(n, "naryPr");
    const limit = (name: string, hide: string): Element | undefined => {
      const isEmpty = on(kid(settings, hide)) === true || (kid(n, name)?.textContent ?? "").trim() === "";
      return isEmpty ? undefined : this.small(kid(n, name));
    };
    const [below, above] = [limit("sub", "subHide"), limit("sup", "supHide")];
    const operator = this.el("mo", isBeside ? {} : { movablelimits: "true" }, sign);
    const names = isBeside ? ["msub", "msup", "msubsup"] : ["munder", "mover", "munderover"];
    const whole = below && above ? this.el(names[2]!, {}, operator, below, above)
      : below ? this.el(names[0]!, {}, operator, below) : above ? this.el(names[1]!, {}, operator, above) : operator;
    return [whole, this.el("mrow", {}, ...this.parts(kid(n, "e")))];
  }

  private delimited(n: Element, setting: (name: string) => string | undefined): Element {
    const stretch = String(on(kid(n, "dPr", "grow")) !== false && isTall(n));
    const fence = (sign: string, form: string): Element[] => (sign === "" ? [] : [this.el("mo", { fence: "true", form, stretchy: stretch }, sign)]);
    const between = setting("sepChr") ?? "|";
    const inside = kids(n, "e").flatMap((e, i) => [
      ...(i > 0 && between !== "" ? [this.el("mo", { stretchy: stretch }, between)] : []), ...this.parts(e),
    ]);
    return this.el("mrow", {}, ...fence(setting("begChr") ?? "(", "prefix"), ...inside, ...fence(setting("endChr") ?? ")", "postfix"));
  }

  private matrix(n: Element): Element {
    const sides = kids(kid(n, "mPr", "mcs"), "mc").flatMap((mc) => {
      const count = Math.min(64, Math.max(1, number(val(kid(mc, "mcPr"), "count")) ?? 1));
      return Array<string>(count).fill(val(kid(mc, "mcPr"), "mcJc") ?? "center");
    });
    return this.el("mtable", {}, ...kids(n, "mr").map((row) => this.el("mtr", {}, ...kids(row, "e").map((cell, i) => {
      const side = sides[i] === "left" || sides[i] === "right" ? sides[i] : "center";
      return this.el("mtd", { style: `text-align:${side};padding:.1em ${i === kids(row, "e").length - 1 ? "0" : "1em"} .1em 0` }, ...this.parts(cell));
    }))));
  }

  /** Lines of equations. Every `&` is a place where they line up, or a gap, in turn. */
  private lines(n: Element): Element {
    const rows = kids(n, "e").map((line) => {
      const cells: Element[][] = [[]];
      for (const item of kids(line)) {
        const text = item.localName === "r" ? textOf(item) : "";
        if (!text.includes("&")) cells[cells.length - 1]!.push(...this.read(item));
        else text.split("&").forEach((s, i) => {
          if (i > 0) cells.push([]);
          cells[cells.length - 1]!.push(...this.letters(item, s));
        });
      }
      return cells;
    });
    const isAligned = rows.some((r) => r.length > 1);
    return this.el("mtable", { displaystyle: "true" }, ...rows.map((cells) => this.el("mtr", {}, ...cells.map((cell, i) =>
      this.el("mtd", { style: `text-align:${!isAligned ? "center" : i % 2 === 0 ? "right" : "left"};padding:.12em 0` },
        // An empty start keeps the space around the sign that opens the second half.
        ...(i % 2 === 1 ? [this.el("mrow")] : []), ...cell)))));
  }
}

const isOperator = (e: Element): boolean => e.localName === "mo" && !/^[)\]}!′]$/.test(e.textContent ?? "") && e.getAttribute("form") !== "postfix";

/** A minus that nothing stands before is a sign and not a subtraction. */
function withSigns(made: Element[]): Element[] {
  made.forEach((e, i) => {
    if (e.localName === "mo" && /^[−+±∓]$/.test(e.textContent ?? "") && (i === 0 || isOperator(made[i - 1]!))) e.setAttribute("form", "prefix");
  });
  return made;
}

/** Brackets grow with these and stay their own size round letters and scripts, as in Word. */
const isTall = (n: Element): boolean => ["f", "nary", "m", "eqArr", "rad", "limLow", "limUpp", "groupChr"].some((name) => n.getElementsByTagNameNS("*", name).length > 0);

const SPACES: Record<string, string> = {
  "\u2003": "1em", "\u2002": "0.5em", "\u2004": "0.333em", "\u2005": "0.25em", "\u2006": "0.167em", "\u2009": "0.167em", "\u200a": "0.1em", "\u205f": "0.222em",
};

const textOf = (run: Element): string => kids(run, "t").map((t) => t.textContent ?? "").join("");

function split(text: string, at: string): [string, string] {
  const i = text.indexOf(at);
  return [text.slice(0, i), text.slice(i + at.length)];
}

function startsWithBracket(body: Element | undefined): boolean {
  const first = kids(body).find((e) => !SKIP.test(e.localName));
  return first?.localName === "d" || (first?.localName === "r" && /^[([{]/.test(textOf(first)));
}
