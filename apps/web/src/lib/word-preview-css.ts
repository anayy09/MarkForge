/**
 * Word's formatting as CSS.
 *
 * Everything written here is built from numbers, six-digit colours and cleaned font names, never
 * from the document's own words, so a file cannot put CSS of its own into the page.
 *
 * Word settles formatting in this order: document defaults, table style, paragraph style, character
 * style, then what was set by hand. CSS inheritance gives the same order when each is put on its own
 * element (page, cell, paragraph, run), so spacing and indents are written as variables, which are
 * inherited too, and one rule turns them into margins.
 */
import { attr, kid, kids, number, on, points, val } from "@/lib/word-preview-xml";
import { luminance, mix, type Paint, type Use } from "@/lib/word-preview-colour";

export type Css = Record<string, string>;

const HIGHLIGHTS: Record<string, string> = {
  black: "#000000", blue: "#0000ff", cyan: "#00ffff", darkBlue: "#000080", darkCyan: "#008080", darkGray: "#808080",
  darkGreen: "#008000", darkMagenta: "#800080", darkRed: "#800000", darkYellow: "#808000", green: "#00ff00",
  lightGray: "#c0c0c0", magenta: "#ff00ff", red: "#ff0000", white: "#ffffff", yellow: "#ffff00",
};
const THEME_NAMES: Record<string, string> = {
  text1: "dk1", dark1: "dk1", tx1: "dk1", background1: "lt1", light1: "lt1", bg1: "lt1",
  text2: "dk2", dark2: "dk2", tx2: "dk2", background2: "lt2", light2: "lt2", bg2: "lt2",
  hyperlink: "hlink", followedHyperlink: "folHlink",
};

/** Height of a line over the size of the letters, for the fonts Office brings. Others are measured. */
const LINE_HEIGHTS: Record<string, number> = {
  calibri: 1.2207, "calibri light": 1.2207, cambria: 1.1724, "cambria math": 1.1724, aptos: 1.2207,
  "aptos display": 1.2207, "aptos narrow": 1.2207, consolas: 1.1709, arial: 1.1499, "times new roman": 1.1499,
  "courier new": 1.1328, georgia: 1.1362, verdana: 1.2153, "segoe ui": 1.3301, "segoe ui symbol": 1.3301, tahoma: 1.207,
};
/** Drawn with a font every machine has, at the width of the one that is missing, so lines still end alike. */
const STAND_INS: Record<string, [stand: string, size: number]> = {
  calibri: ["sans", 91.6], "calibri light": ["sans", 91], aptos: ["sans", 96.3], "aptos display": ["sans", 90.1],
  "aptos narrow": ["sans", 88.5], cambria: ["serif", 105.5],
};
const LOCAL = {
  sans: [["Arial", "ArialMT", "Liberation Sans", "Helvetica Neue", "Roboto"], ["Arial Bold", "Arial-BoldMT", "Liberation Sans Bold", "Helvetica Neue Bold", "Roboto Bold"]],
  serif: [["Times New Roman", "TimesNewRomanPSMT", "Liberation Serif", "Noto Serif"], ["Times New Roman Bold", "TimesNewRomanPS-BoldMT", "Liberation Serif Bold", "Noto Serif Bold"]],
} as const;
const GENERIC = {
  sans: "Arial,\"Helvetica Neue\",sans-serif",
  serif: "\"Times New Roman\",Times,serif",
  mono: "Consolas,Menlo,\"Courier New\",monospace",
};

const cleanName = (name: string): string => name.replace(/[^\p{L}\p{N} _.-]/gu, "").trim().slice(0, 60);
export const pt = (n: number): string => `${Math.round(n * 100) / 100}pt`;

export interface LookParts {
  styles?: Document | undefined;
  theme?: Document | undefined;
  fontTable?: Document | undefined;
}

export class Look {
  private readonly byId = new Map<string, Element>();
  private readonly chains = new Map<string, Element[]>();
  private readonly themeColours = new Map<string, string>();
  private readonly themeFonts = new Map<string, string>();
  private readonly families = new Map<string, string>();
  private readonly fonts = new Map<string, number>();
  readonly defaultRun: Element | undefined;
  readonly defaultParagraph: Element | undefined;
  private readonly defaultIds: Record<string, string | undefined> = {};

  constructor(parts: LookParts, readonly paint: Paint) {
    const root = parts.styles?.documentElement;
    for (const style of kids(root, "style")) {
      const id = attr(style, "styleId");
      if (id === undefined) continue;
      this.byId.set(id, style);
      if (/^(1|true|on)$/.test(attr(style, "default") ?? "")) this.defaultIds[attr(style, "type") ?? ""] ??= id;
    }
    this.defaultRun = kid(root, "docDefaults", "rPrDefault", "rPr");
    this.defaultParagraph = kid(root, "docDefaults", "pPrDefault", "pPr");

    const theme = parts.theme?.documentElement;
    for (const slot of kids(kid(theme, "themeElements", "clrScheme"))) {
      const colour = kids(slot)[0];
      const hex = attr(colour, "lastClr") ?? attr(colour, "val");
      if (hex && /^[0-9a-f]{6}$/i.test(hex)) this.themeColours.set(slot.localName, `#${hex}`);
    }
    for (const kind of ["major", "minor"]) {
      const font = kid(theme, "themeElements", "fontScheme", `${kind}Font`);
      const name = attr(kid(font, "latin"), "typeface");
      if (name) this.themeFonts.set(kind, name);
      const eastern = attr(kid(font, "ea"), "typeface");
      if (eastern) this.themeFonts.set(`${kind}EastAsia`, eastern);
    }
    for (const font of kids(parts.fontTable?.documentElement, "font")) {
      this.families.set((attr(font, "name") ?? "").toLowerCase(), val(font, "family") ?? "");
    }
  }

  // Styles

  defaultStyle(type: string): string | undefined {
    return this.defaultIds[type];
  }

  /** A style and everything it is based on, the most general first. */
  chain(id: string | undefined): Element[] {
    if (id === undefined) return [];
    const known = this.chains.get(id);
    if (known) return known;
    const chain: Element[] = [];
    const seen = new Set<string>();
    for (let at: string | undefined = id; at !== undefined && !seen.has(at); ) {
      seen.add(at);
      const style = this.byId.get(at);
      if (!style) break;
      chain.unshift(style);
      at = val(style, "basedOn");
    }
    this.chains.set(id, chain);
    return chain;
  }

  /** Where a paragraph's property is set last: by hand, in its style, or in the defaults. */
  paragraphProperty(pPr: Element | undefined, style: string | undefined, name: string): Element | undefined {
    const direct = kid(pPr, name);
    if (direct) return direct;
    const chain = this.chain(style);
    for (let i = chain.length - 1; i >= 0; i--) {
      const found = kid(chain[i], "pPr", name);
      if (found) return found;
    }
    return kid(this.defaultParagraph, name);
  }

  /** The same for an attribute such as `after`, which styles set one at a time. */
  paragraphValue(pPr: Element | undefined, style: string | undefined, name: string, attribute: string): string | undefined {
    const chain = this.chain(style);
    const places = [kid(pPr, name), ...chain.map((s) => kid(s, "pPr", name)).reverse(), kid(this.defaultParagraph, name)];
    for (const el of places) {
      const v = attr(el, attribute);
      if (v !== undefined) return v;
    }
    return undefined;
  }

  styleRun(id: string | undefined, name: string): Element | undefined {
    const chain = this.chain(id);
    for (let i = chain.length - 1; i >= 0; i--) {
      const found = kid(chain[i], "rPr", name);
      if (found) return found;
    }
    return undefined;
  }

  // Colours

  theme(name: string | undefined): string | undefined {
    return name === undefined ? undefined : this.themeColours.get(THEME_NAMES[name] ?? name);
  }

  /** The colour an element names, before it is adapted to the paper. `auto` when Word chooses. */
  colour(el: Element | undefined, attribute: string, themeAttribute = "themeColor"): string | undefined {
    const said = attr(el, attribute);
    if (said && /^[0-9a-f]{6}$/i.test(said)) return `#${said}`;
    const prefix = themeAttribute === "themeColor" ? "theme" : themeAttribute;
    const base = this.theme(attr(el, themeAttribute));
    if (base) {
      const tint = attr(el, `${prefix}Tint`);
      const shade = attr(el, `${prefix}Shade`);
      if (tint) return mix(base, "#ffffff", Number.parseInt(tint, 16) / 255 || 0);
      if (shade) return mix(base, "#000000", Number.parseInt(shade, 16) / 255 || 0);
      return base;
    }
    return said === undefined ? undefined : (HIGHLIGHTS[said] ?? "auto");
  }

  private ink(el: Element, attribute: string, use: Use, auto: string): string {
    const hex = this.colour(el, attribute);
    return hex === undefined || hex === "auto" ? auto : this.paint(hex, use);
  }

  /** The colour behind text or in a cell, from `w:shd`. */
  shading(shd: Element | undefined): string | undefined {
    const pattern = attr(shd, "val");
    if (!shd || pattern === "nil") return undefined;
    const fill = this.colour(shd, "fill", "themeFill");
    const amount = pattern === "solid" ? 1 : (number(/^pct(\d+)$/.exec(pattern ?? "")?.[1]) ?? 0) / 100;
    if (amount === 0) return fill;
    const front = this.colour(shd, "color");
    return mix(front === undefined || front === "auto" ? "#000000" : front, fill === undefined || fill === "auto" ? "#ffffff" : fill, amount);
  }

  fillCss(shd: Element | undefined): Css {
    const hex = this.shading(shd);
    if (hex === undefined) return {};
    if (hex === "auto") return { "background-color": "transparent" };
    // Text without a colour of its own turns white on a dark fill, as it does in Word.
    const flips = luminance(hex) < 0.06 && this.paint("#000000", "text") === "#000000";
    return { "background-color": this.paint(hex, "fill"), ...(flips ? { "--auto": "#ffffff", color: "#ffffff" } : {}) };
  }

  /** One side of a border, or `none`. */
  border(el: Element | undefined): string | undefined {
    const kind = attr(el, "val");
    if (!el || kind === undefined) return undefined;
    if (kind === "nil" || kind === "none") return "none";
    const style = /^dash|^dotDash|^dotDotDash/.test(kind) ? "dashed" : kind === "dotted" ? "dotted" : /double|triple|thinThick|thickThin/i.test(kind) ? "double" : "solid";
    const size = Math.min(12, Math.max(0.25, (number(attr(el, "sz")) ?? 4) / 8));
    const width = style === "double" ? Math.max(size * 3, 2.25) : Math.max(size, 0.5);
    return `${pt(width)} ${style} ${this.ink(el, "color", "line", this.paint("#000000", "line"))}`;
  }

  // Fonts

  private family(name: string): { list: string; index: number } {
    const clean = cleanName(name) || "Calibri";
    const key = clean.toLowerCase();
    if (!this.fonts.has(key)) this.fonts.set(key, this.fonts.size);
    const kind = /mono|consolas|courier|code/i.test(key) || this.families.get(key) === "modern" ? "mono"
      : this.families.get(key) === "roman" || /times|cambria|georgia|garamond|serif|book|palatino|roman|minch?o/i.test(key) && !/sans/i.test(key) ? "serif" : "sans";
    const stand = STAND_INS[key] ? `,"stand-in ${key}"` : "";
    return { list: `"${clean}"${stand},${GENERIC[kind]}`, index: this.fonts.get(key)! };
  }

  fontCss(rFonts: Element, isRightToLeft = false): Css {
    const themed = (attribute: string): string | undefined => {
      const name = attr(rFonts, attribute);
      return name === undefined ? undefined : this.themeFonts.get(name.startsWith("major") ? "major" : "minor");
    };
    const latin = themed("asciiTheme") ?? attr(rFonts, "ascii") ?? themed("hAnsiTheme") ?? attr(rFonts, "hAnsi");
    const name = isRightToLeft ? (attr(rFonts, "cs") ?? latin) : latin;
    const eastern = attr(rFonts, "eastAsia");
    if (name === undefined) return {};
    const { list, index } = this.family(name);
    const second = eastern && cleanName(eastern) && eastern !== name ? list.replace(",", `,"${cleanName(eastern)}",`) : list;
    return { "font-family": second, "--lh": `var(--f${index})` };
  }

  hasFont(name: string): boolean {
    return this.fonts.has(name);
  }

  /** Values for the line heights the rules above point at, and the names still to be measured. */
  fontMetrics(): { css: Css; measure: { variable: string; family: string }[] } {
    const css: Css = {};
    const measure: { variable: string; family: string }[] = [];
    for (const [key, index] of this.fonts) {
      css[`--f${index}`] = String(LINE_HEIGHTS[key] ?? 1.2);
      if (LINE_HEIGHTS[key] === undefined) measure.push({ variable: `--f${index}`, family: `"${key}",${GENERIC.sans}` });
    }
    return { css, measure };
  }

  standIns(): string {
    return [...this.fonts.keys()].flatMap((key) => {
      const [stand, size] = STAND_INS[key] ?? [];
      if (!stand) return [];
      return LOCAL[stand as keyof typeof LOCAL].map((names, bold) =>
        `@font-face{font-family:"stand-in ${key}";font-weight:${bold ? 700 : 400};src:${names.map((n) => `local("${n}")`).join(",")};size-adjust:${size}%}`);
    }).join("\n");
  }

  // Runs and paragraphs

  runCss(rPr: Element | undefined): Css {
    const css: Css = {};
    if (!rPr) return css;
    const isRightToLeft = on(kid(rPr, "rtl")) === true;
    for (const el of kids(rPr)) {
      switch (el.localName) {
        case "rFonts": Object.assign(css, this.fontCss(el, isRightToLeft)); break;
        case "b": css["font-weight"] = on(el) ? "bold" : "normal"; break;
        case "i": css["font-style"] = on(el) ? "italic" : "normal"; break;
        case "caps": css["text-transform"] = on(el) ? "uppercase" : "none"; break;
        case "smallCaps": css["font-variant-caps"] = on(el) ? "small-caps" : "normal"; break;
        case "strike": case "dstrike": css["--s"] = on(el) ? "line-through" : " "; break;
        case "u": css["--u"] = underline(attr(el, "val")); break;
        case "color": css["color"] = this.ink(el, "val", "text", `var(--auto,${this.paint("#000000", "text")})`); break;
        case "sz": {
          const size = number(val(rPr, isRightToLeft ? "szCs" : "sz")) ?? number(attr(el, "val"));
          if (size !== undefined) css["font-size"] = pt(Math.min(1638, Math.max(1, size / 2)));
          break;
        }
        case "highlight": {
          const hex = HIGHLIGHTS[attr(el, "val") ?? ""];
          css["background-color"] = hex ? this.paint(hex, "fill") : "transparent";
          break;
        }
        case "shd": if (!kid(rPr, "highlight")) Object.assign(css, this.fillCss(el)); break;
        case "spacing": css["letter-spacing"] = pt(points(attr(el, "val")) ?? 0); break;
        case "position": css["vertical-align"] = pt((number(attr(el, "val")) ?? 0) / 2); break;
        case "kern": css["font-kerning"] = (number(attr(el, "val")) ?? 0) > 0 ? "normal" : "none"; break;
        case "ligatures": css["font-variant-ligatures"] = /none/.test(attr(el, "val") ?? "none") ? "none" : "normal"; break;
        case "vanish": if (on(el)) css["display"] = "none"; break;
        case "bdr": { const line = this.border(el); if (line) css["border"] = line; break; }
        case "bCs": if (isRightToLeft) css["font-weight"] = on(el) ? "bold" : "normal"; break;
        case "iCs": if (isRightToLeft) css["font-style"] = on(el) ? "italic" : "normal"; break;
      }
    }
    return css;
  }

  paragraphCss(pPr: Element | undefined): Css {
    const css: Css = {};
    for (const el of kids(pPr)) {
      switch (el.localName) {
        case "jc": css["text-align"] = alignment(attr(el, "val")); break;
        case "bidi": css["direction"] = on(el) ? "rtl" : "ltr"; break;
        case "ind": Object.assign(css, indents(el)); break;
        case "spacing": Object.assign(css, spacing(el)); break;
        case "shd": Object.assign(css, this.fillCss(el)); break;
        case "pBdr": Object.assign(css, this.paragraphBorders(el)); break;
      }
    }
    return css;
  }

  /** Word draws a paragraph's lines outside its text, so the box grows outwards by the same amount. */
  private paragraphBorders(el: Element): Css {
    const css: Css = {};
    for (const side of kids(el)) {
      const name = ({ start: "left", end: "right" } as Css)[side.localName] ?? side.localName;
      if (!/^(top|left|bottom|right)$/.test(name)) continue;
      const line = this.border(side);
      if (line === undefined) continue;
      const space = line === "none" ? 0 : Math.min(31, Math.max(0, number(attr(side, "space")) ?? 0));
      css[`border-${name}`] = line;
      const isSide = name === "left" || name === "right";
      // Beside the text Word leaves a point more than it says.
      const padding = line === "none" ? 0 : space + (isSide ? 1 : 0);
      if (isSide) css[`--p${name[0]}`] = pt(padding);
      else css[`padding-${name}`] = pt(padding);
      if (isSide) css[`--b${name[0]}`] = pt(line === "none" ? 0 : padding + Number.parseFloat(line));
    }
    return css;
  }

  /** The colour of a drawing's fill or line, from DrawingML. */
  drawingColour(holder: Element | undefined): string | undefined {
    return this.schemeColour(kids(kid(holder, "solidFill"))[0]);
  }

  /** One DrawingML colour, with what it says about being lighter or darker. */
  schemeColour(el: Element | undefined): string | undefined {
    if (!el) return undefined;
    const said = attr(el, "lastClr") ?? attr(el, "val");
    const hex = el.localName === "schemeClr" ? this.theme(attr(el, "val"))
      : said && /^[0-9a-f]{6}$/i.test(said) ? `#${said}` : (HIGHLIGHTS[said ?? ""] ?? undefined);
    if (!hex) return undefined;
    const part = (name: string): number | undefined => { const n = number(val(el, name)); return n === undefined ? undefined : Math.min(1, Math.max(0, n / 100000)); };
    const kept = part("lumMod") ?? part("shade");
    const dark = kept === undefined ? hex : mix(hex, "#000000", kept);
    const lift = part("lumOff") ?? (part("tint") === undefined ? undefined : 1 - part("tint")!);
    return lift === undefined ? dark : mix("#ffffff", kept === undefined ? dark : hex, lift);
  }
}

function underline(kind: string | undefined): string {
  if (kind === undefined || kind === "none") return " ";
  const style = /^dotted/.test(kind) ? " dotted" : /^(dash|dot)/.test(kind) ? " dashed" : /^wav/.test(kind) ? " wavy" : kind === "double" ? " double" : "";
  return `underline${style}`;
}

/** Left and right mean start and end in Word: they swap in a paragraph that runs right to left. */
export function alignment(jc: string | undefined): string {
  return jc === "center" ? "center" : jc === "right" || jc === "end" ? "end" : jc === "both" || jc === "distribute" ? "justify" : "start";
}

export function indents(el: Element): Css {
  const css: Css = {};
  const start = points(attr(el, "start") ?? attr(el, "left"));
  const end = points(attr(el, "end") ?? attr(el, "right"));
  const hanging = points(attr(el, "hanging"));
  const first = points(attr(el, "firstLine"));
  if (start !== undefined) css["--il"] = pt(start);
  if (end !== undefined) css["--ir"] = pt(end);
  if (hanging !== undefined) css["--ti"] = pt(-hanging);
  else if (first !== undefined) css["--ti"] = pt(first);
  return css;
}

function spacing(el: Element): Css {
  const css: Css = {};
  const isOn = (name: string): boolean => /^(1|true|on)$/.test(attr(el, name) ?? "");
  const before = isOn("beforeAutospacing") ? 14 : points(attr(el, "before"));
  const after = isOn("afterAutospacing") ? 14 : points(attr(el, "after"));
  if (before !== undefined) css["--sb"] = pt(Math.max(0, before));
  if (after !== undefined) css["--sa"] = pt(Math.max(0, after));
  const line = number(attr(el, "line"));
  if (line !== undefined && line > 0) {
    const rule = attr(el, "lineRule") ?? "auto";
    css["--lx"] = rule === "exact" ? pt(line / 20) : rule === "atLeast" ? `max(${pt(line / 20)},calc(var(--lh)*1em))` : "initial";
    // Word puts what is added to a line below the letters when it multiplies, and above when it counts points.
    css["--dy"] = rule === "auto" ? "initial" : `calc((${css["--lx"]} - var(--lh)*1em)/2)`;
    if (rule === "auto") css["--line"] = String(Math.round((line / 240) * 1000) / 1000);
  }
  return css;
}

/** Rules every page starts from. */
export function baseCss(paper: { page: string; text: string }): string {
  return `
.docx-wrapper{display:flex;flex-direction:column;align-items:center}
section{position:relative;box-sizing:border-box;flex:none;overflow:hidden;background:${paper.page};color:${paper.text};--line:1;--lh:1.2207;font-kerning:none;font-variant-ligatures:none;text-rendering:geometricPrecision;hyphens:manual;overflow-wrap:break-word;box-shadow:0 1px 3px rgb(0 0 0/.14),0 8px 28px rgb(0 0 0/.1)}
article{display:flow-root;position:static}
p{margin-block:var(--sb,0) var(--sa,0);margin-inline:calc(var(--il,0pt) + min(var(--ti,0pt),0pt) - var(--bl,0pt)) calc(var(--ir,0pt) - var(--br,0pt));padding-inline:calc(var(--pl,0pt) - min(var(--ti,0pt),0pt)) var(--pr,0pt);text-indent:var(--ti,0);position:relative;top:var(--dy,calc((1 - var(--line))*var(--lh)*.5em));line-height:var(--lx,calc(var(--line)*var(--lh)));min-height:1lh;tab-size:36pt}
p.rtl{margin-inline:calc(var(--il,0pt) + min(var(--ti,0pt),0pt) - var(--br,0pt)) calc(var(--ir,0pt) - var(--bl,0pt));padding-inline:calc(var(--pr,0pt) - min(var(--ti,0pt),0pt)) var(--pl,0pt)}
p span{line-height:var(--lx,calc(var(--line)*var(--lh)));text-decoration:var(--u,) var(--s,);white-space:pre-wrap}
sup,sub{font-size:.65em;line-height:0;vertical-align:baseline;position:relative}sup{top:-.5em}sub{top:.22em}
a{color:inherit;text-decoration:none}
table{border-collapse:collapse;border-spacing:0;text-indent:0;line-height:normal}
td{vertical-align:top;padding:0 5.4pt;overflow-wrap:anywhere}
td>p:last-child{margin-bottom:calc(var(--sa,0pt) - .33px)}
img{display:block;max-width:none;background:#fff}
.tab{display:inline-block;width:0;text-indent:0;white-space:pre;overflow:hidden;vertical-align:bottom}
.dot::before{content:"${".".repeat(300)}"}.hyphen::before{content:"${"-".repeat(200)}"}.underscore{border-bottom:.5pt solid}
.label{display:inline-block;text-indent:0;white-space:pre;text-align:start}
.over{position:absolute;z-index:1}.under{position:absolute;z-index:0}
.holds{position:static}
.pic{line-height:0}
.eq{padding-block:.2em 0;display:flex;justify-content:center;align-items:center;position:relative;text-indent:0}
.eq>.no{position:absolute;inset-inline-end:0;white-space:nowrap}
math{font-family:"Cambria Math","STIX Two Math","Latin Modern Math",math;line-height:normal;text-indent:0}
math mtd{padding:0}
.lost{display:inline-block;box-sizing:border-box;border:1px dashed #888}
.mark{display:inline-block;width:0}.break-page,.break-column{display:block;height:0}
header,footer{position:absolute}
.separator{width:144pt;border-top:.5pt solid;margin:6pt 0 4pt}.notes{margin-top:auto}
`;
}
