/** Word's equation markup to TeX. */
import { attr, boolVal, childElements, childNamed, childrenNamed, parseXml, table, textOf, val, type XmlElement } from "@markforge/ooxml";
import { plainLetter } from "./formula.js";
import { commandFor, FUNCTIONS } from "./symbols.js";

const ACCENTS = table<string>({
  "\u0302": "hat", "^": "hat", "\u030c": "check", "\u0303": "tilde", "~": "tilde", "\u0301": "acute", "\u0300": "grave",
  "\u0306": "breve", "\u0307": "dot", "\u0308": "ddot", "\u20db": "dddot", "…": "dddot", "\u20dc": "ddddot", "\u030a": "mathring",
  "\u20d7": "vec", "→": "vec", "\u20d1": "vec", "\u20d6": "overleftarrow", "\u20e1": "overleftrightarrow",
  "\u0305": "bar", "¯": "bar", "‾": "bar", "\u0304": "bar",
});
/** What each accent is called when it spans several letters. */
const WIDE_ACCENTS = table<string>({ hat: "widehat", tilde: "widetilde", vec: "overrightarrow", bar: "overline" });

const BIG_OPERATORS = table<string>({
  "∫": "\\int", "∬": "\\iint", "∭": "\\iiint", "∮": "\\oint", "∯": "\\oiint", "∰": "\\oiiint", "∑": "\\sum", "∏": "\\prod", "∐": "\\coprod",
  "⋃": "\\bigcup", "⋂": "\\bigcap", "⋁": "\\bigvee", "⋀": "\\bigwedge", "⨁": "\\bigoplus", "⨂": "\\bigotimes", "⨀": "\\bigodot",
  "⨄": "\\biguplus", "⨆": "\\bigsqcup",
});
const DELIMITERS = table<string>({
  "(": "(", ")": ")", "[": "[", "]": "]", "{": "\\{", "}": "\\}", "|": "|", "∣": "|", "‖": "\\|", "∥": "\\|",
  "⟨": "\\langle", "⟩": "\\rangle", "〈": "\\langle", "〉": "\\rangle", "⌊": "\\lfloor", "⌋": "\\rfloor", "⌈": "\\lceil", "⌉": "\\rceil", "/": "/",
});
const MATRIX_ENVIRONMENTS = table<string>({
  "()": "pmatrix", "[]": "bmatrix", "{}": "Bmatrix", "||": "vmatrix", "∣∣": "vmatrix", "‖‖": "Vmatrix", "∥∥": "Vmatrix", "{": "cases",
});
const LABELLED_ARROWS = table<string>({
  "→": "xrightarrow", "⟶": "xrightarrow", "←": "xleftarrow", "⟵": "xleftarrow", "⇒": "xRightarrow", "⇐": "xLeftarrow",
  "↔": "xleftrightarrow", "⇔": "xLeftrightarrow", "⇌": "xrightleftharpoons", "↪": "xhookrightarrow", "↩": "xhookleftarrow", "↦": "xmapsto",
});
const GROUP_SIGNS = table<[above: string, below: string]>({
  "⏞": ["overbrace", "overbrace"], "⏟": ["underbrace", "underbrace"], "⏜": ["overparen", "overparen"], "⏝": ["underparen", "underparen"],
});
const ALPHABETS = table<string>({
  "double-struck": "mathbb", script: "mathcal", fraktur: "mathfrak", "sans-serif": "mathsf", monospace: "mathtt",
});
/** The sizes `\big` and its relatives stand for, in em, largest first. */
const BIG_SIZES: [number, string][] = [[2.7, "Bigg"], [2.1, "bigg"], [1.5, "Big"], [0, "big"]];
/** Matches `BASE_SIZE` in the writer: half-points a fixed-size delimiter is measured in. */
const BASE_SIZE = 22;

/** Carries properties or nothing at all. None of these print. */
const SILENT = new Set(["del", "moveFrom", "ctrlPr", "oMathParaPr", "argPr", "bookmarkStart", "bookmarkEnd", "proofErr", "rPr", "sdtPr", "sdtEndPr", "commentRangeStart", "commentRangeEnd", "lastRenderedPageBreak"]);
const TRANSPARENT = new Set(["oMath", "oMathPara", "e", "num", "den", "sub", "sup", "deg", "lim", "fName", "sdt", "sdtContent", "ins", "moveTo", "smartTag", "hyperlink", "box"]);

/** Stands for Word's `#`, which starts an equation number, until the line is complete. */
const NUMBER_SIGN = "\u0001";

export interface TexResult {
  tex: string;
  notes: string[];
}

export function readOmml(source: XmlElement | string): TexResult {
  const root = typeof source === "string" ? parseXml(source) : source;
  const equations = root.local === "oMathPara" ? childrenNamed(root, "oMath") : [root];
  const reader = new OmmlReader();
  const parts = equations.map((e) => reader.equation(e)).filter((tex) => tex !== "");
  return {
    tex: parts.length > 1 ? `\\begin{gathered} ${parts.join(" \\\\ ")} \\end{gathered}` : (parts[0] ?? ""),
    notes: [...reader.notes],
  };
}

/** Joins TeX, keeping a space where a command name or a bare script would run into the next. */
function join(...parts: string[]): string {
  return parts.reduce((a, b) => {
    const touches = (/\\[a-zA-Z]+$/.test(a) && /^[a-zA-Z]/.test(b)) || (/[_^][a-zA-Z0-9]$/.test(a) && /^[a-zA-Z0-9]/.test(b));
    return touches ? `${a} ${b}` : a + b;
  }, "");
}

const TEXT_ESCAPES: Record<string, string> = { "\\": "\\textbackslash{}", "^": "\\^{}", "~": "\\~{}" };
const escapeText = (s: string): string => s.replace(/[\\{}$%#_&^~]/g, (c) => TEXT_ESCAPES[c] ?? `\\${c}`);

const group = (tex: string): string => `{${tex}}`;

/** Commands TeX replaces by several others, so that a script would take in only the first. */
const LONG_COMMANDS = new Set([...FUNCTIONS, "ldots", "cdots", "vdots", "ddots", "neq", "notin"]);

/** A script of one letter, digit or symbol needs no braces: `x_i^2`. */
function script(tex: string): string {
  const command = /^\\([a-zA-Z]+)$/.exec(tex)?.[1];
  return /^[a-zA-Z0-9]$/.test(tex) || (command !== undefined && !LONG_COMMANDS.has(command)) ? tex : group(tex);
}

/** A stroke through the character before it. */
const STROKE = "\u0338";

/** TeX accepts one letter or one command as a script's base. Most others need braces. */
function scriptBase(tex: string, element: XmlElement | undefined): string {
  if (/^\d+$/.test(tex) || (element && onlyChild(element)?.local === "d")) return tex;
  const single = /^(?:[^\\{}\s]|\\[|{}]|\\[a-zA-Z]+|\\(?:mathbb|mathbf|mathrm|mathcal|mathfrak|mathsf|mathtt|boldsymbol|hat|vec|bar|text)\{[^{}]*\})$/u;
  return single.test(tex) ? tex : group(tex);
}

function superscript(tex: string): string {
  return /^'+$/.test(tex) ? tex : `^${script(tex)}`;
}

/** A delimiter ending in a command name needs a space before a letter. */
const spaced = (delimiter: string): string => (/[a-zA-Z]$/.test(delimiter) ? `${delimiter} ` : delimiter);

const isTall = (tex: string): boolean => /\\(?:frac|genfrac|binom|sum|prod|int|begin|sqrt|over|under|lim|big)/.test(tex);

interface NumberedLine {
  tex: string;
  tag?: string;
}

class OmmlReader {
  readonly notes = new Set<string>();
  private inLines = 0;
  /** The number of a one-line equation, which TeX writes after it. */
  private tag: string | undefined;

  equation(n: XmlElement): string {
    this.tag = undefined;
    const tex = tidy(this.read(n));
    return this.tag === undefined ? tex : `${tex} \\tag{${this.tag}}`;
  }

  private all(n: XmlElement | undefined): string {
    if (!n) return "";
    const parts: string[] = [];
    let color: string | undefined;
    for (const c of childElements(n)) {
      const tex = this.read(c);
      // Word splits coloured text into runs. One command for all of them reads better.
      const next = c.local === "r" && tex !== "" ? colorOf(c) : undefined;
      if (next !== undefined && next === color) parts.push(join(parts.pop()!.slice(0, -1), tex) + "}");
      else parts.push(next === undefined ? tex : `\\textcolor{#${next}}{${tex}}`);
      if (tex !== "") color = next;
    }
    return join(...parts);
  }

  private read(n: XmlElement): string {
    if (SILENT.has(n.local)) return "";
    if (TRANSPARENT.has(n.local)) return this.all(n);
    const settings = childNamed(n, `${n.local}Pr`);
    const setting = (name: string): string | undefined => (settings ? val(childNamed(settings, name)) : undefined);
    const isOn = (name: string): boolean => settings !== undefined && boolVal(childNamed(settings, name)) === true;
    const part = (name: string): string => this.all(childNamed(n, name));
    const body = childNamed(n, "e");

    switch (n.local) {
      case "r":
        return this.run(n);
      case "f": {
        const type = setting("type");
        if (type === "noBar") return `\\genfrac{}{}{0pt}{}{${part("num")}}{${part("den")}}`;
        if (type === "lin") return `{${part("num")}}/{${part("den")}}`;
        return `\\frac{${part("num")}}{${part("den")}}`;
      }
      case "sSup":
        return scriptBase(this.all(body), body) + superscript(part("sup"));
      case "sSub":
        return `${scriptBase(this.all(body), body)}_${script(part("sub"))}`;
      case "sSubSup":
        return `${scriptBase(this.all(body), body)}_${script(part("sub"))}${superscript(part("sup"))}`;
      case "sPre":
        return join(`{}_${script(part("sub"))}^${script(part("sup"))}`, scriptBase(this.all(body), body));
      case "rad": {
        const degree = isOn("degHide") ? "" : part("deg");
        return `\\sqrt${degree === "" ? "" : `[${degree}]`}${group(this.all(body))}`;
      }
      case "nary":
        return this.bigOperator(n, setting("chr") ?? "∫", setting("limLoc"));
      case "d":
        return this.delimited(n, setting("begChr") ?? "(", setting("endChr") ?? ")", setting("sepChr") ?? "|");
      case "m": {
        const columns = columnLetters(n);
        if (/^c*$/.test(columns)) return `\\begin{matrix} ${this.matrixRows(n)} \\end{matrix}`;
        return `\\begin{array}{${columns}} ${this.matrixRows(n)} \\end{array}`;
      }
      case "eqArr":
        return this.equationLines(n);
      case "func": {
        const applied = join(this.functionName(childNamed(n, "fName")), this.all(body));
        return applied.replace(/^(\\[a-zA-Z]+)(?=[^\sa-zA-Z{(\\^_[*])/, "$1 ");
      }
      case "acc":
        return this.accent(setting("chr") ?? "\u0302", body);
      case "bar":
        return `\\${setting("pos") === "top" ? "overline" : "underline"}${group(this.all(body))}`;
      case "groupChr":
        return this.groupSign(setting("chr") ?? "⏟", setting("pos") ?? "bot", this.all(body));
      case "limLow":
      case "limUpp":
        return this.limit(n.local === "limLow", this.all(body), part("lim"));
      case "borderBox":
        return this.borderBox(isOn, body);
      case "phant":
        // Without `show` a phantom prints. The writer's own invisible props are dropped here.
        if (settings && boolVal(childNamed(settings, "show")) === false) {
          return isOn("zeroWid") ? "" : `\\phantom${group(this.all(body))}`;
        }
        return this.all(body);
      default:
        if (n.local.endsWith("Pr")) return "";
        if (textOf(n).trim() === "") return "";
        this.notes.add("part of the equation was kept as plain words, because its layout is not known");
        return `\\text{${escapeText(textOf(n))}}`;
    }
  }

  private characters(text: string): string {
    return join(
      ...(text.normalize("NFC").match(/.\u0338?/gsu) ?? []).map((char): string => {
        const command = commandFor(char);
        if (command !== undefined) return command;
        // Most struck-out signs have no name of their own: `\not\subset`.
        const [struck, stroke] = char.normalize("NFD");
        if (stroke === STROKE) return join("\\not", this.characters(struck!));
        const styled = plainLetter(char);
        if (styled) {
          const { alphabet, bold, italic } = styled.style;
          return `\\${alphabet ? ALPHABETS[alphabet] : bold ? (italic ? "boldsymbol" : "mathbf") : "mathit"}{${styled.letter}}`;
        }
        // Inside lines of equations Word gives `&` and `#` the meaning TeX has for them.
        if (this.inLines > 0 && char === "&") return "&";
        if (this.inLines > 0 && char === "#") return NUMBER_SIGN;
        if (char === "\\") return "\\backslash";
        if (char === "^") return "\\hat{}";
        if (char === "~") return "\\sim";
        if (/[#$%&_{}]/.test(char)) return `\\${char}`;
        return /[\u0000-\u001f]/.test(char) ? " " : char;
      }),
    );
  }

  private run(n: XmlElement): string {
    const text = childrenNamed(n, "t").map(textOf).join("");
    if (text === "") return "";
    const math = childElements(n).find((c) => c.name === "m:rPr");
    const word = childElements(n).find((c) => c.name === "w:rPr");
    const isBold = boolVal(word && childNamed(word, "b")) === true;
    const isItalic = boolVal(word && childNamed(word, "i")) === true;

    if (boolVal(math && childNamed(math, "nor")) === true) {
      return `\\text${isBold ? "bf" : isItalic ? "it" : ""}{${escapeText(text)}}`;
    }
    return this.styledRun(text, val(math && childNamed(math, "scr")), val(math && childNamed(math, "sty")) ?? "i");
  }

  private styledRun(text: string, script: string | undefined, style: string): string {
    // One run can hold operators as well as letters, and only the letters take a command.
    const wrap = (command: string, letters: RegExp): string =>
      join(...text.split(letters).filter(Boolean).map((s) => (letters.test(s) ? `\\${command}{${this.characters(s)}}` : this.characters(s))));
    const lettersAndDigits = /([\p{L}\p{N}]+)/u;

    if (text.normalize("NFC").includes(STROKE)) return this.characters(text);

    const alphabet = script === undefined ? undefined : ALPHABETS[script];
    if (alphabet) return wrap(alphabet, lettersAndDigits);
    if (style === "bi") return wrap("boldsymbol", lettersAndDigits);
    if (style === "b") return wrap(/\p{Script=Greek}/u.test(text) ? "boldsymbol" : "mathbf", lettersAndDigits);
    if (style !== "p" || !/\p{L}/u.test(text)) return this.characters(text);

    const name = text.trim();
    // "arg max" and "lim sup" are one operator with a thin space in it.
    if (/^lim[\s\u2009\u00a0](?:sup|inf)$/.test(name)) return `\\lim${name.slice(-3)}`;
    if (/^\p{L}+[\s\u2009\u00a0]\p{L}+$/u.test(name)) return `\\operatorname{${name.replace(/[\s\u2009\u00a0]/gu, "\\,")}}`;
    if (FUNCTIONS.has(name)) return `\\${name}`;
    // Only Latin letters differ between upright and italic in what TeX prints by default.
    return wrap("mathrm", /((?:(?![ℏℓℜℑ])\p{Script=Latin})+)/u);
  }

  private functionName(n: XmlElement | undefined): string {
    if (!n) return "";
    const tex = this.all(n);
    const parts = childElements(n).filter((c) => c.local !== "ctrlPr");
    const plain = parts.length === 1 && parts[0]!.local === "r" ? /^\\mathrm\{([^{}]*)\}$/.exec(tex) : null;
    return plain ? `\\operatorname{${plain[1]}}` : tex;
  }

  private bigOperator(n: XmlElement, symbol: string, limitPosition: string | undefined): string {
    const below = this.all(childNamed(n, "sub")).replace(/^\\begin\{gathered\} (.*) \\end\{gathered\}$/s, "\\substack{$1}");
    const above = this.all(childNamed(n, "sup"));
    const isIntegral = /[∫∬∭⨌∮∯∰]/.test(symbol);
    // A sum beside its limits is what TeX does by itself wherever Word had a reason to.
    const position = limitPosition === "undOvr" && isIntegral ? "\\limits" : "";
    const limits = (below === "" ? "" : `_${script(below)}`) + (above === "" ? "" : `^${script(above)}`);
    return `${BIG_OPERATORS[symbol] ?? this.characters(symbol)}${position}${limits} ${this.all(childNamed(n, "e"))}`.trimEnd();
  }

  private delimiter(char: string): string {
    return char === "" ? "." : (DELIMITERS[char] ?? this.characters(char));
  }

  private delimited(n: XmlElement, open: string, close: string, separator: string): string {
    const parts = childrenNamed(n, "e");
    const single = parts.length === 1 ? onlyChild(parts[0]!) : undefined;

    if (single?.local === "f" && open === "(" && close === ")" && typeOf(single) === "noBar") {
      return `\\binom{${this.all(childNamed(single, "num"))}}{${this.all(childNamed(single, "den"))}}`;
    }
    if (single?.local === "m") {
      const environment = MATRIX_ENVIRONMENTS[open + close];
      if (environment) return `\\begin{${environment}} ${this.matrixRows(single)} \\end{${environment}}`;
    }
    if (single?.local === "eqArr" && open === "{" && close === "") {
      return `\\begin{cases} ${this.lines(single).map((l) => l.tex).join(" \\\\ ")} \\end{cases}`;
    }

    const size = sizeOfStrut(parts[0]);
    const contents = parts.map((p) => this.all(p));
    const left = this.delimiter(open);
    const right = this.delimiter(close);
    if (size !== undefined && parts.length === 1) {
      if (close === "" && contents[0] === "") return `\\${size}${left}`;
      return `\\${size}l${spaced(left)}${contents[0]}\\${size}r${right}`;
    }

    const array = this.ruledArray(parts, separator);
    if (array !== undefined) return open + close === "" ? array : `\\left${spaced(left)}${array}\\right${right}`;
    if (parts.length === 1 && open !== "" && close !== "" && !isTall(contents[0]!)) return `${spaced(left)}${contents[0]}${right}`;
    return `\\left${spaced(left)}${contents.join(`\\middle${spaced(this.delimiter(separator))}`)}\\right${right}`;
  }

  /** Matrices side by side with bars between them are one array with vertical rules. */
  private ruledArray(parts: XmlElement[], separator: string): string | undefined {
    if (parts.length < 2 || separator !== "|") return undefined;
    const matrices = parts.map(onlyChild);
    if (!matrices.every((m) => m?.local === "m")) return undefined;
    const rows = matrices.map((m) => this.matrixCells(m!));
    if (new Set(rows.map((r) => r.length)).size !== 1) return undefined;
    const columns = matrices.map((m) => columnLetters(m!)).join("|");
    const lines = rows[0]!.map((_, i) => rows.flatMap((r) => r[i]!).join(" & "));
    return `\\begin{array}{${columns}} ${lines.join(" \\\\ ")} \\end{array}`;
  }

  private matrixCells(m: XmlElement): string[][] {
    return childrenNamed(m, "mr").map((row) => childrenNamed(row, "e").map((cell) => this.all(cell)));
  }

  private matrixRows(m: XmlElement): string {
    return this.matrixCells(m).map((cells) => cells.join(" & ")).join(" \\\\ ");
  }

  private lines(n: XmlElement): NumberedLine[] {
    this.inLines++;
    const lines = childrenNamed(n, "e").map((e): NumberedLine => {
      const tex = this.all(e).replace(/(?:\\quad ?)?\s*&\s*/g, " & ").replace(/ & (?=[=<>])/g, " &").trim();
      const at = tex.lastIndexOf(NUMBER_SIGN);
      if (at === -1) return { tex };
      const tag = tex.slice(at + 1).replace(/^\((.*)\)$/s, "$1").replace(/\\(?:mathrm|text)\{([^{}]*)\}/g, "$1");
      return { tex: tex.slice(0, at).trim(), tag };
    });
    this.inLines--;
    return lines;
  }

  private equationLines(n: XmlElement): string {
    const lines = this.lines(n);
    if (lines.length === 1) {
      const [line] = lines;
      if (line!.tag !== undefined) this.tag = line!.tag;
      return line!.tex.includes("&") ? `\\begin{aligned} ${line!.tex} \\end{aligned}` : line!.tex;
    }
    if (lines.some((l) => l.tag !== undefined)) {
      return `\\begin{align} ${lines.map((l) => l.tex + (l.tag === undefined ? " \\notag" : ` \\tag{${l.tag}}`)).join(" \\\\ ")} \\end{align}`;
    }
    const environment = lines.some((l) => l.tex.includes("&")) ? "aligned" : "gathered";
    return `\\begin{${environment}} ${lines.map((l) => l.tex).join(" \\\\ ")} \\end{${environment}}`;
  }

  private accent(char: string, body: XmlElement | undefined): string {
    const tex = this.all(body);
    const name = ACCENTS[char];
    if (name === undefined) {
      this.notes.add("an accent TeX has no name for was left out");
      return tex;
    }
    const isWide = body !== undefined && [...textOf(body)].filter((c) => c.trim() !== "").length > 1;
    return `\\${isWide ? (WIDE_ACCENTS[name] ?? name) : name}${group(tex)}`;
  }

  private groupSign(char: string, position: string, tex: string): string {
    const sign = GROUP_SIGNS[char];
    if (sign) return `\\${sign[position === "top" ? 0 : 1]}${group(tex)}`;
    const arrow = LABELLED_ARROWS[char];
    if (arrow) return `\\${arrow}${group(tex.replace(/^\\quad\s*$/, ""))}`;
    this.notes.add("a sign over part of the equation was left out");
    return tex;
  }

  private limit(isBelow: boolean, base: string, limit: string): string {
    const labelled = isBelow ? /^\\(x[a-zA-Z]+)(\{.*\})$/s.exec(base) : null;
    if (labelled) return `\\${labelled[1]}[${limit}]${labelled[2]}`;
    const mark = isBelow ? "_" : "^";
    if (/^\\(?:under|over)brace\{/.test(base) || /^\\(?:lim|limsup|liminf|max|min|sup|inf|det|gcd|Pr)(?![a-zA-Z])/.test(base)) {
      return `${base}${mark}${group(limit)}`;
    }
    const name = /^\\(?:mathrm|operatorname)\{([^{}]*)\}$/.exec(base);
    if (name && [...name[1]!].length > 1 && isBelow) return `\\operatorname*{${name[1]}}_${group(limit)}`;
    return `\\${isBelow ? "underset" : "overset"}${group(limit)}${group(base)}`;
  }

  private borderBox(isOn: (name: string) => boolean, body: XmlElement | undefined): string {
    const tex = this.all(body);
    const hidden = ["hideTop", "hideBot", "hideLeft", "hideRight"].filter(isOn).length;
    if (hidden === 4) {
      const up = isOn("strikeBLTR");
      const down = isOn("strikeTLBR");
      if (up || down) return `\\${up && down ? "xcancel" : up ? "cancel" : "bcancel"}${group(tex)}`;
      return isOn("strikeH") ? `\\sout${group(tex)}` : tex;
    }
    if (hidden > 0) this.notes.add("a frame with some sides missing became a full frame");
    return `\\boxed${group(tex)}`;
  }
}

/** The one equation part an element holds, ignoring formatting and spaces. */
function onlyChild(n: XmlElement): XmlElement | undefined {
  const parts = childElements(n).filter((c) => c.local !== "ctrlPr" && c.local !== "argPr" && !(c.local === "r" && textOf(c).trim() === ""));
  return parts.length === 1 ? parts[0] : undefined;
}

function colorOf(run: XmlElement): string | undefined {
  const word = childElements(run).find((c) => c.name === "w:rPr");
  const color = val(word && childNamed(word, "color"));
  return color && /^[0-9a-f]{6}$/i.test(color) && color !== "000000" ? color.toUpperCase() : undefined;
}

/** `l`, `c` or `r` for each column of a matrix. */
function columnLetters(m: XmlElement): string {
  const settings = childNamed(m, "mPr");
  const groups = settings && childNamed(settings, "mcs");
  const letters = (groups ? childrenNamed(groups, "mc") : []).flatMap((mc) => {
    const column = childNamed(mc, "mcPr");
    const align = (column && val(childNamed(column, "mcJc"))) ?? "center";
    const count = Number((column && val(childNamed(column, "count"))) ?? 1);
    return Array<string>(Math.min(Math.max(count, 1), 64)).fill(align === "left" ? "l" : align === "right" ? "r" : "c");
  });
  const width = Math.max(1, ...childrenNamed(m, "mr").map((row) => childrenNamed(row, "e").length));
  return letters.join("").slice(0, width).padEnd(width, "c");
}

/** Puts back the commands whose spacing Temml spells out. */
function tidy(tex: string): string {
  return tex
    .trim()
    .replace(/ {2,}/g, " ")
    .replace(/\\;\\Longrightarrow\\;/g, "\\implies ")
    .replace(/\\;\\Longleftarrow\\;/g, "\\impliedby ")
    .replace(/\\;\\Longleftrightarrow\\;/g, "\\iff ")
    .replace(/\\quad\(\\mathrm\{mod\}\\;([^()]*)\)/g, "\\pmod{$1}")
    .replace(/\\;\\mathrm\{mod\}\\; ?/g, "\\bmod ");
}

function typeOf(fraction: XmlElement): string | undefined {
  const settings = childNamed(fraction, "fPr");
  return settings && val(childNamed(settings, "type"));
}

/** The `\big` size our own writer recorded as an invisible prop, if this starts with one. */
function sizeOfStrut(n: XmlElement | undefined): string | undefined {
  const first = n && childElements(n)[0];
  const settings = first?.local === "phant" ? childNamed(first, "phantPr") : undefined;
  if (!first || !settings || boolVal(childNamed(settings, "zeroWid")) !== true) return undefined;
  const find = (e: XmlElement): XmlElement | undefined => childElements(e).reduce<XmlElement | undefined>((f, c) => f ?? (c.local === "sz" ? c : find(c)), undefined);
  const size = find(first);
  if (!size) return undefined;
  const em = Number(attr(size, "val")) / BASE_SIZE;
  return BIG_SIZES.find(([minimum]) => em >= minimum)![1];
}
