/** The formula tree to Word's equation markup. */
import { encodeEntities } from "@markforge/ooxml";
import { isEmpty, type LetterStyle, type MathNode, type StrikeLine } from "./formula.js";

/** Word shows an empty slot as a dotted box. A zero-width space fills it without showing. */
const FILLER = "\u200b";
/** Half-points of the body text Word starts from. Delimiters of a fixed size are measured in it. */
const BASE_SIZE = 22;

const STRIKES: Record<StrikeLine, string> = { horizontal: "strikeH", vertical: "strikeV", up: "strikeBLTR", down: "strikeTLBR" };
/** Word requires its properties in this order. */
const STRIKE_ORDER: StrikeLine[] = ["horizontal", "vertical", "up", "down"];

export interface OmmlResult {
  markup: string;
  notes: string[];
}

/** `m:oMath` markup, without a namespace declaration. */
export function writeOmml(root: MathNode): OmmlResult {
  const writer = new OmmlWriter();
  return { markup: `<m:oMath>${writer.write(root)}</m:oMath>`, notes: [...writer.notes] };
}

const element = (name: string, content: string): string => `<m:${name}>${content}</m:${name}>`;
const property = (name: string, value: string): string => `<m:${name} m:val="${encodeEntities(value)}"/>`;
const properties = (name: string, ...content: string[]): string => (content.join("") === "" ? "" : element(`${name}Pr`, content.join("")));

class OmmlWriter {
  readonly notes = new Set<string>();
  private color: string | undefined;

  write(n: MathNode): string {
    switch (n.kind) {
      case "row":
        return n.items.map((item) => this.write(item)).join("");
      case "symbol":
        return this.run(n.text, n.style);
      case "text":
        return this.run(n.text, n.style, { words: true });
      case "space":
        return this.space(n.em);
      case "fraction":
        return element("f", properties("f", n.line ? "" : property("type", "noBar")) + element("num", this.slot(n.top)) + element("den", this.slot(n.bottom)));
      case "root":
        return element(
          "rad",
          (n.degree ? "" : properties("rad", property("degHide", "1"))) + element("deg", n.degree ? this.write(n.degree) : "") + element("e", this.slot(n.body)),
        );
      case "scripts":
        return this.scripts(n.base, n.sub, n.sup);
      case "prescripts":
        return element("sPre", element("sub", this.slot(n.sub)) + element("sup", this.slot(n.sup)) + element("e", this.slot(n.base)));
      case "limits": {
        let base = this.slot(n.base);
        if (n.below) base = element("limLow", element("e", base) + element("lim", this.slot(n.below)));
        if (n.above) base = element("limUpp", element("e", base) + element("lim", this.slot(n.above)));
        return base;
      }
      case "bigOperator":
        return element(
          "nary",
          properties(
            "nary",
            property("chr", n.symbol),
            property("limLoc", n.stacked ? "undOvr" : "subSup"),
            n.below ? "" : property("subHide", "1"),
            n.above ? "" : property("supHide", "1"),
            n.color ? element("ctrlPr", runProperties({}, n.color)) : "",
          ) +
            element("sub", n.below ? this.write(n.below) : "") +
            element("sup", n.above ? this.write(n.above) : "") +
            element("e", this.slot(n.body)),
        );
      case "function":
        return element("func", element("fName", this.write(n.name)) + element("e", this.slot(n.argument)));
      case "fence":
        return this.fence(n);
      case "delimiter":
        return this.delimiters(n.text, "", [this.strut(n.size)]);
      case "accent":
        return element("acc", properties("acc", property("chr", n.mark)) + element("e", this.slot(n.base)));
      case "line":
        return element("bar", properties("bar", property("pos", n.above ? "top" : "bot")) + element("e", this.slot(n.base)));
      case "brace":
        return element(
          "groupChr",
          properties("groupChr", property("chr", n.symbol), property("pos", n.above ? "top" : "bot"), property("vertJc", n.above ? "bot" : "top")) +
            element("e", this.slot(n.base)),
        );
      case "arrow":
        return this.arrow(n.symbol, n.above, n.below);
      case "box":
        return element("borderBox", element("e", this.slot(n.body)));
      case "strike":
        return element(
          "borderBox",
          properties(
            "borderBox",
            ...["hideTop", "hideBot", "hideLeft", "hideRight"].map((p) => property(p, "1")),
            ...STRIKE_ORDER.filter((line) => n.lines.includes(line)).map((line) => property(STRIKES[line], "1")),
          ) + element("e", this.slot(n.body)),
        );
      case "hidden":
        return element("phant", properties("phant", property("show", "0")) + element("e", this.slot(n.body)));
      case "color": {
        const before = this.color;
        this.color = n.color;
        const out = this.write(n.body);
        this.color = before;
        return out;
      }
      case "matrix":
        return this.matrix(n);
      case "equations":
        return this.equations(n.rows);
    }
  }

  /** Content for a place Word would mark as missing if it were empty. */
  private slot(n: MathNode | undefined): string {
    return n === undefined || isEmpty(n) ? this.run(FILLER, {}) : this.write(n);
  }

  private run(text: string, style: LetterStyle, options: { words?: boolean; size?: number } = {}): string {
    if (text === "") return "";
    // Temml writes `\not=` as an equals sign and a stroke. Word would draw the two side by side.
    const composed = text.normalize("NFC");
    let math = "";
    if (options.words) math = "<m:nor/>";
    else {
      if (style.alphabet) math += property("scr", style.alphabet);
      // Italic is Word's default for a letter, so only the others are stated.
      const letters = style.bold ? (style.italic ? "bi" : "b") : style.italic ? "" : "p";
      if (letters) math += property("sty", letters);
    }
    return element(
      "r",
      `${math ? element("rPr", math) : ""}${runProperties(style, this.color, options.size)}<m:t xml:space="preserve">${encodeEntities(composed)}</m:t>`,
    );
  }

  private space(em: number): string {
    if (em >= 1.8) return this.run("\u2003\u2003", {});
    if (em >= 0.9) return this.run("\u2003", {});
    if (em >= 0.25) return this.run("\u2005", {});
    return em >= 0.1 ? this.run("\u2009", {}) : "";
  }

  private scripts(base: MathNode, sub: MathNode | undefined, sup: MathNode | undefined): string {
    const name = sub && sup ? "sSubSup" : sub ? "sSub" : "sSup";
    return element(name, element("e", this.slot(base)) + (sub ? element("sub", this.write(sub)) : "") + (sup ? element("sup", this.write(sup)) : ""));
  }

  private delimiters(open: string, close: string, parts: string[], separator?: string): string {
    return element(
      "d",
      properties("d", property("begChr", open), separator === undefined ? "" : property("sepChr", separator), property("endChr", close)) +
        parts.map((p) => element("e", p)).join(""),
    );
  }

  private fence(n: Extract<MathNode, { kind: "fence" }>): string {
    const strut = n.size === undefined ? "" : this.strut(n.size);
    const [separator] = n.separators;
    if (n.separators.every((s) => s === separator)) {
      // Rules in an array become separators of the brackets around it, which Word can draw.
      const only = n.parts.length === 1 ? n.parts[0]! : undefined;
      if (only?.kind === "matrix" && only.verticalRules.length > 0 && this.canSplit(only)) {
        return this.delimiters(n.open, n.close, this.splitAtRules(only), "|");
      }
      return this.delimiters(n.open, n.close, n.parts.map((p) => strut + this.slot(p)), separator);
    }
    // Word allows one kind of separator, so a mixture keeps its signs but not their height.
    const inner = n.parts.map((p, i) => this.write(p) + this.run(n.separators[i] ?? "", {})).join("");
    return this.delimiters(n.open, n.close, [strut + inner]);
  }

  /**
   * Nothing visible, as tall as the size asked for. Word stretches brackets to their content and
   * has no fixed sizes, so this is how `\big(` stays bigger than what it holds.
   */
  private strut(size: number): string {
    return element(
      "phant",
      properties("phant", property("show", "0"), property("zeroWid", "1")) + element("e", this.run("|", {}, { size: Math.round(BASE_SIZE * size) })),
    );
  }

  private arrow(symbol: string, above: MathNode | undefined, below: MathNode | undefined): string {
    const arrow = element(
      "groupChr",
      properties("groupChr", property("chr", symbol), property("vertJc", "bot")) + element("e", above ? this.write(above) : this.space(1)),
    );
    const whole = below ? element("limLow", element("e", arrow) + element("lim", this.write(below))) : arrow;
    // The box makes Word space the arrow as a relation, not as a letter.
    return element("box", properties("box", property("opEmu", "1")) + element("e", whole));
  }

  private canSplit(n: Extract<MathNode, { kind: "matrix" }>): boolean {
    return n.horizontalRules.length === 0 && n.verticalRules.every((r) => r > 0 && r < n.columns.length);
  }

  private splitAtRules(n: Extract<MathNode, { kind: "matrix" }>): string[] {
    const edges = [0, ...n.verticalRules, n.columns.length];
    return edges.slice(1).map((end, i) => {
      const start = edges[i]!;
      const matrix = this.plainMatrix(n.rows.map((r) => r.slice(start, end)), n.columns.slice(start, end));
      // Word sets the rule tight against the columns.
      return (start > 0 ? this.space(0.25) : "") + matrix + (end < n.columns.length ? this.space(0.25) : "");
    });
  }

  private matrix(n: Extract<MathNode, { kind: "matrix" }>): string {
    const width = n.columns.length;
    const height = n.rows.length;
    if (n.verticalRules.length + n.horizontalRules.length === 0) return this.plainMatrix(n.rows, n.columns);

    const outer = {
      left: n.verticalRules.includes(0),
      right: n.verticalRules.includes(width),
      top: n.horizontalRules.includes(0),
      bottom: n.horizontalRules.includes(height),
    };
    const inner = { ...n, verticalRules: n.verticalRules.filter((r) => r > 0 && r < width), horizontalRules: [] };
    if (n.horizontalRules.some((r) => r > 0 && r < height)) {
      this.notes.add("horizontal lines between rows are left out, because Word cannot draw them inside an equation");
    }
    const content = inner.verticalRules.length > 0 ? this.delimiters("", "", this.splitAtRules(inner), "|") : this.plainMatrix(n.rows, n.columns);
    if (!Object.values(outer).includes(true)) return content;
    return element(
      "borderBox",
      properties(
        "borderBox",
        outer.top ? "" : property("hideTop", "1"),
        outer.bottom ? "" : property("hideBot", "1"),
        outer.left ? "" : property("hideLeft", "1"),
        outer.right ? "" : property("hideRight", "1"),
      ) + element("e", content),
    );
  }

  private plainMatrix(rows: MathNode[][], columns: string[]): string {
    const layout = columns.map((c) => element("mc", element("mcPr", property("count", "1") + property("mcJc", c)))).join("");
    return element(
      "m",
      element("mPr", element("mcs", layout)) + rows.map((r) => element("mr", r.map((c) => element("e", this.slot(c))).join(""))).join(""),
    );
  }

  private equations(rows: Extract<MathNode, { kind: "equations" }>["rows"]): string {
    const amp = this.run("&", {});
    const lines = rows.map((row) => {
      // Word alternates between alignment points and gaps, so each `&` pair needs its own space.
      const cells = row.cells.map((c, i) => (i === 0 ? "" : (i % 2 === 0 ? this.space(1) : "") + amp) + this.write(c));
      return cells.join("") + (row.tag ? this.run(`#${row.tag}`, {}) : "");
    });
    const tagged = rows.some((r) => r.tag !== undefined);
    if (lines.length === 1 && !tagged && !lines[0]!.includes(amp)) return lines[0]!;
    // Full width, so the number after `#` reaches the right margin.
    return element("eqArr", (tagged ? properties("eqArr", property("maxDist", "1")) : "") + lines.map((l) => element("e", l)).join(""));
  }
}

function runProperties(style: LetterStyle, color: string | undefined, size?: number): string {
  return (
    `<w:rPr><w:rFonts w:ascii="Cambria Math" w:hAnsi="Cambria Math"/>` +
    (style.bold ? "<w:b/>" : "") +
    (style.italic && style.bold ? "<w:i/>" : "") +
    (color ? `<w:color w:val="${color}"/>` : "") +
    (size ? `<w:sz w:val="${size}"/>` : "") +
    "</w:rPr>"
  );
}
