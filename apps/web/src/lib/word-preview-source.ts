/**
 * Says out loud what Word works out for itself.
 *
 * A Word file leaves much unsaid: which cells are a heading, what number an item has, where a tab
 * ends. `docx-preview` draws what is written and guesses the rest. So the document is rewritten
 * before it is drawn: only the structure is left for `docx-preview`, and every element carries a
 * number in `w:lang`, the one property it hands on untouched. The number leads to a `Note` with
 * the formatting worked out here.
 */
import { attr, emu, empty, kid, kids, make, number, on, points, val, within } from "@/lib/word-preview-xml";
import { alignment, indents, pt, type Css, type Look } from "@/lib/word-preview-css";
import { mathml } from "@/lib/word-preview-math";
import { plainSymbol, type Lists } from "@/lib/word-preview-numbers";
import { cellLines, cellsOf, layCells, readLook, rolesAt, rowsOf, type Cell, type LineLayer, type Shape } from "@/lib/word-preview-table";

export interface Note {
  className: string;
  lang?: string | undefined;
  /** Drawn in place of the element. */
  node?: Node;
  /** Tab stops of a paragraph that has tabs. */
  stops?: string;
}

type Kind = "default" | "first" | "even";
type Part = "header" | "footer";

export interface Section {
  width: number;
  height: number;
  top: number;
  right: number;
  bottom: number;
  left: number;
  header: number;
  footer: number;
  columns: number;
  gap: number;
  hasColumnLine: boolean;
  isContinuous: boolean;
  hasFirstPage: boolean;
  refs: Partial<Record<`${Part}-${Kind}`, string>>;
  start: number | undefined;
  format: string | undefined;
}

const DEEPEST_TABLE = 20;
const UNREADABLE = /\.(emf|wmf|tiff?|wdp|pcx|pict)$/i;

/** Turns formatting into classes, one for each set that differs. */
export class Rules {
  private readonly names = { s: new Map<string, string>(), d: new Map<string, string>() };

  /** `s` for what a style says, `d` for what was set by hand and wins over it. */
  add(css: Css, rank: "s" | "d"): string {
    const text = Object.entries(css).filter(([, v]) => !/[<>{};@\\]/.test(v)).map(([k, v]) => `${k}:${v}`).join(";");
    if (text === "") return "";
    let name = this.names[rank].get(text);
    if (!name) this.names[rank].set(text, (name = `${rank}${this.names[rank].size}`));
    return name;
  }

  text(): string {
    return [this.names.s, this.names.d].flatMap((group) => [...group].map(([css, name]) => `.${name}{${css}}`)).join("\n");
  }
}

interface Paragraph {
  element: Element;
  style: string | undefined;
  css: Css;
  classes: string[];
  isContextual: boolean;
  before: number;
  after: number;
  /** What its frame and fill look like, if it has any. Neighbours with the same one share a box. */
  box: string | undefined;
  hasLineBetween: boolean;
  edges: string;
  stops?: string;
}

type Block = { element: Element; paragraph?: Paragraph };

interface Field { code: string; isResult: boolean; isDone: boolean }

export interface SourceOptions {
  look: Look;
  lists: Lists;
  rules: Rules;
  notes: Map<string, Note>;
  /** Where drawn nodes are made. */
  out: Document;
  compatibility: number;
}

export class Source {
  readonly sections: Section[] = [];
  /** Headers and footers, each drawn once at the front and copied to the pages that need it. */
  readonly stock: { part: Part; id: string }[] = [];
  private fields: Field[] = [];
  private doc!: Document;
  private targets = new Map<string, string>();
  private at = 0;
  private place: "body" | Part = "body";
  private inCell = 0;
  /** The paragraph has a drawing that is placed on the page and not in the text. */
  private isHolding = false;
  /** Text boxes met in a paragraph. They are drawn as one-cell tables in front of it. */
  private aside: Element[] = [];
  private readonly styleClasses = new Map<string, string>();
  private readonly look: Look;

  constructor(private readonly options: SourceOptions) {
    this.look = options.look;
  }

  body(doc: Document, targets: Map<string, string>): void {
    this.enter(doc, targets, "body");
    const root = doc.documentElement;
    for (const back of kids(root, "background")) root.removeChild(back);
    const body = kid(root, "body");
    if (!body) return;
    const all = body.getElementsByTagNameNS("*", "sectPr");
    for (let i = 0; i < all.length; i++) if ((all[i]!.parentNode as Element).localName !== "sectPrChange") this.sections.push(readSection(all[i]!));
    if (this.sections.length === 0 || !kid(body, "sectPr")) this.sections.push(readSection(undefined));
    // A section without a header of its own goes on with the one before it.
    this.sections.forEach((s, i) => { s.refs = { ...this.sections[i - 1]?.refs, ...s.refs }; });

    const blocks = this.blocks(body);
    empty(body);
    for (const section of this.sections) {
      for (const [name, id] of Object.entries(section.refs)) {
        const part = name.startsWith("header") ? "header" : "footer";
        if (!this.stock.some((s) => s.id === id)) this.stock.push({ part, id });
      }
    }
    for (const { part, id } of this.stock) {
      const ref = make(doc, `${part}Reference`, { type: "default" });
      ref.setAttributeNS("http://schemas.openxmlformats.org/officeDocument/2006/relationships", "r:id", id);
      body.appendChild(make(doc, "p", {}, make(doc, "pPr", {}, make(doc, "sectPr", {}, ref))));
    }
    for (const b of blocks) body.appendChild(b);
    body.appendChild(make(doc, "sectPr"));
  }

  /** A header, a footer, or each note of a notes part. */
  part(doc: Document, targets: Map<string, string>, place: Part | "body"): void {
    this.enter(doc, targets, place);
    const root = doc.documentElement;
    for (const holder of place === "body" ? kids(root) : [root]) {
      const blocks = this.blocks(holder);
      empty(holder);
      for (const b of blocks) holder.appendChild(b);
    }
  }

  private enter(doc: Document, targets: Map<string, string>, place: "body" | Part): void {
    this.doc = doc;
    this.targets = targets;
    this.place = place;
    this.fields = [];
    this.at = 0;
  }

  private note(note: Note): Element {
    const id = `x-n${this.options.notes.size}`;
    this.options.notes.set(id, note);
    return make(this.doc, "lang", { val: id });
  }

  private get section(): Section {
    return this.sections[Math.min(this.at, this.sections.length - 1)] ?? readSection(undefined);
  }

  // Blocks

  private blocks(holder: Element): Element[] {
    const blocks = this.collect(holder);
    this.joinNeighbours(blocks);
    for (const { paragraph } of blocks) if (paragraph) this.finish(paragraph);
    return blocks.map((b) => b.element);
  }

  private collect(holder: Element): Block[] {
    return kids(holder).flatMap((el): Block[] => {
      switch (el.localName) {
        case "p": {
          const outer = this.aside;
          this.aside = [];
          const paragraph = this.paragraph(el);
          const boxes = this.aside.map((element) => ({ element }));
          this.aside = outer;
          return [...boxes, { element: paragraph.element, paragraph }];
        }
        case "tbl": {
          const table = this.table(el);
          return table ? [{ element: table }] : [];
        }
        case "sdt": case "sdtContent": case "ins": case "moveTo": case "customXml":
          return this.collect(el);
        default:
          return [];
      }
    });
  }

  private paragraph(p: Element): Paragraph {
    const { look } = this;
    const pPr = kid(p, "pPr");
    const style = val(pPr, "pStyle") ?? look.defaultStyle("paragraph");
    const has = (name: string): boolean => on(look.paragraphProperty(pPr, style, name)) === true;
    const spaced = (name: string): number => points(look.paragraphValue(pPr, style, "spacing", name)) ?? 0;

    this.isHolding = false;
    const items = this.inline(p, style);
    const css = look.paragraphCss(pPr);
    const label = this.label(pPr, style, css);
    if (label.length > 0) items.unshift(...label);

    // Only an empty paragraph shows how its end mark is formatted: it is as tall as the mark.
    if (items.length === 0) {
      const { "font-size": size, "font-family": family, "--lh": height } = look.runCss(kid(pPr, "rPr"));
      Object.assign(css, size && { "font-size": size }, family && { "font-family": family, "--lh": height! });
    }
    const framePr = kid(pPr, "framePr");
    const side = attr(framePr, "xAlign");
    if (attr(framePr, "dropCap") === "drop") Object.assign(css, { float: "left", "padding-right": "3pt" });
    // Page numbers put in by Word's own menu sit in a frame over the line below.
    else if (side) Object.assign(css, { left: "0", right: "0", "text-align": alignment(side) });

    const classes = [this.styleClass(style, "p")];
    if (this.isHolding) classes.push("holds");
    if (side && !attr(framePr, "dropCap")) classes.push("over");
    // Indents swap sides in text that runs right to left. Borders do not.
    if (has("bidi")) classes.push("rtl");
    if (has("keepNext")) classes.push("kn");
    if (has("keepLines")) classes.push("kl");
    if (has("pageBreakBefore")) classes.push("pb");
    if (on(look.paragraphProperty(pPr, style, "widowControl")) === false) classes.push("nw");

    const sectPr = kid(pPr, "sectPr");
    const element = make(this.doc, "p", {}, make(this.doc, "pPr", {}, sectPr && make(this.doc, "sectPr")), ...items);
    if (sectPr) this.at++;
    const borders = look.paragraphProperty(pPr, style, "pBdr");
    const lines = kids(borders).map((b) => [b.localName, look.border(b), attr(b, "space")]).filter(([, line]) => line !== "none");
    const fill = look.shading(look.paragraphProperty(pPr, style, "shd"));
    return {
      element, style, css, classes,
      isContextual: has("contextualSpacing"),
      before: spaced("before"), after: spaced("after"),
      hasLineBetween: (look.border(kid(borders, "between")) ?? "none") !== "none",
      box: lines.length === 0 && (fill === undefined || fill === "auto") ? undefined
        : JSON.stringify([lines, fill]),
      edges: ["left", "right", "hanging", "firstLine"].map((name) => look.paragraphValue(pPr, style, "ind", name)).join(),
      ...(items.some((i) => this.isTab(i)) ? { stops: this.stops(pPr, style) } : {}),
    };
  }

  /** Neighbours change each other: spacing between items of one style goes, and equal boxes join. */
  private joinNeighbours(blocks: Block[]): void {
    for (let i = 1; i < blocks.length; i++) {
      const [a, b] = [blocks[i - 1]!.paragraph, blocks[i]!.paragraph];
      if (!a || !b) continue;
      const isSameStyle = a.style === b.style;
      if (a.isContextual && isSameStyle) a.css["--sa"] = pt((a.after = 0));
      if (b.isContextual && isSameStyle) b.css["--sb"] = pt((b.before = 0));
      if (a.box === undefined || a.box !== b.box) continue;
      const gap = Math.max(a.after, b.before);
      Object.assign(a.css, { "--sa": "0pt", "padding-bottom": pt(gap) });
      b.css["--sb"] = "0pt";
      // Set in differently, they only touch. Set in alike, they are one box.
      if (a.edges !== b.edges) continue;
      b.css["padding-top"] = "0pt";
      a.css["border-bottom"] = "none";
      if (!b.hasLineBetween) b.css["border-top"] = "none";
    }
  }

  private finish({ element, css, classes, stops }: Paragraph): void {
    const className = [...classes, this.options.rules.add(css, "d")].filter(Boolean).join(" ");
    kid(element, "pPr")!.appendChild(this.note({ className, ...(stops === undefined ? {} : { stops }) }));
  }

  private styleClass(id: string | undefined, target: "p" | "span"): string {
    const key = `${target} ${id}`;
    let name = this.styleClasses.get(key);
    if (name === undefined) {
      const css: Css = {};
      for (const style of this.look.chain(id)) Object.assign(css, this.look.runCss(kid(style, "rPr")), target === "p" ? this.look.paragraphCss(kid(style, "pPr")) : {});
      this.styleClasses.set(key, (name = this.options.rules.add(css, "s")));
    }
    return name;
  }

  /** `position:kind:leader` for each stop, after the ones a paragraph clears are gone. */
  private stops(pPr: Element | undefined, style: string | undefined): string {
    const stops = new Map<number, string>();
    for (const holder of [...this.look.chain(style).map((s) => kid(s, "pPr")), pPr]) {
      for (const tab of kids(kid(holder, "tabs"), "tab")) {
        const position = points(attr(tab, "pos"));
        const kind = attr(tab, "val") ?? "left";
        if (position === undefined) continue;
        if (kind === "clear") stops.delete(position);
        else if (kind !== "bar") stops.set(position, `${/^(right|end|decimal)$/.test(kind) ? "right" : kind === "center" ? "center" : "left"}:${attr(tab, "leader") ?? "none"}`);
      }
    }
    return [...stops].sort((a, b) => a[0] - b[0]).map(([position, rest]) => `${position}:${rest}`).join(" ");
  }

  // Numbers and bullets

  private label(pPr: Element | undefined, style: string | undefined, css: Css): Element[] {
    const { look, options: { lists } } = this;
    const direct = kid(pPr, "numPr");
    const chain = look.chain(style);
    const named = chain.findLastIndex((s) => val(kid(s, "pPr", "numPr"), "numId") !== undefined);
    const inStyle = kid(chain[named], "pPr", "numPr");
    const id = val(direct, "numId") ?? val(inStyle, "numId");
    if (id === undefined || id === "0") return [];
    const at = number(val(direct, "ilvl")) ?? lists.levelOfStyle(id, style) ?? number(val(inStyle, "ilvl")) ?? 0;
    const made = lists.next(id, at);
    if (!made) return [];

    // The list's indent gives way to the paragraph's own, and to that of the style the list came from.
    const ind = kid(made.level.element, "pPr", "ind");
    const owner = val(direct, "numId") === undefined ? chain.slice(named).find((s) => kid(s, "pPr", "ind")) : undefined;
    if (ind && !owner) for (const [k, v] of Object.entries(indents(ind))) css[k] ??= v;
    if (made.text === "") return [];

    const rPr = kid(made.level.element, "rPr");
    const font = attr(kid(rPr, "rFonts"), "ascii");
    const plain = made.isBullet ? [...made.text].map((c) => plainSymbol(c.codePointAt(0)!, font) ?? c).join("") : made.text;
    const runCss = { ...look.runCss(kid(pPr, "rPr")), ...look.runCss(rPr) };
    delete runCss["--u"];
    // The dot of the symbol font is half as large again as the one in other fonts.
    if (plain !== made.text) Object.assign(runCss, { "font-family": "Arial,sans-serif", "--lh": "0", "font-size": `${plain === "•" ? 1.5 : 1.15}em`, "vertical-align": plain === "•" ? "-.09em" : "0" });
    const hanging = -(number(css["--ti"]) ?? number(this.inheritedIndent(style)) ?? 0);
    const size = plain !== made.text ? 11 : (number(runCss["font-size"]) ?? 11);
    const isRight = val(made.level.element, "lvlJc") === "right";
    const items: Element[] = [];
    if (made.suffix === "tab" && hanging > 0 && (isRight || plain.length * size * 0.62 < hanging)) {
      Object.assign(runCss, isRight ? { "margin-inline-start": "-6em", width: "6em", "text-align": "end", "padding-inline-end": pt(hanging) } : { "min-width": pt(hanging) });
      items.push(this.textRun(plain, `label ${this.options.rules.add(runCss, "d")}`));
    } else {
      const className = `label ${this.options.rules.add(runCss, "d")}`;
      items.push(this.textRun(made.suffix === "space" ? `${plain} ` : plain, className));
      if (made.suffix === "tab") items.push(this.tabRun(""));
    }
    return items;
  }

  private inheritedIndent(style: string | undefined): string | undefined {
    const ind = kid(this.look.chain(style).findLast((s) => kid(s, "pPr", "ind")), "pPr", "ind");
    return ind && indents(ind)["--ti"];
  }

  // What is inside a paragraph

  private textRun(text: string, className: string, lang?: string): Element {
    const t = make(this.doc, "t");
    t.appendChild(this.doc.createTextNode(text));
    return this.run(this.note({ className, lang }), t);
  }

  private run(note: Element, ...content: Element[]): Element {
    return make(this.doc, "r", {}, make(this.doc, "rPr", {}, note), ...content);
  }

  private nodeRun(node: Node): Element {
    return this.run(this.note({ className: "", node }));
  }

  private readonly tabs = new WeakSet<Element>();

  private tabRun(className: string): Element {
    const run = this.textRun("", `tab ${className}`.trim());
    this.tabs.add(run);
    return run;
  }

  private isTab(item: Element): boolean {
    return this.tabs.has(item) || (item.localName === "hyperlink" && kids(item).some((r) => this.tabs.has(r)));
  }

  private inline(holder: Element, style: string | undefined): Element[] {
    return kids(holder).flatMap((el): Element[] => {
      switch (el.localName) {
        case "r": return this.pieces(el, style);
        case "hyperlink": {
          const link = el.cloneNode(false) as Element;
          for (const item of this.inline(el, style)) if (item.localName === "r") link.appendChild(item);
          return link.firstChild ? [link] : [];
        }
        case "fldSimple": {
          this.fields.push({ code: attr(el, "instr") ?? "", isResult: true, isDone: false });
          const items = this.inline(el, style);
          this.fields.pop();
          return items;
        }
        case "oMath": case "oMathPara": return this.isHidden ? [] : [this.nodeRun(this.equation(el))];
        case "bookmarkStart": return attr(el, "name")?.startsWith("_GoBack") ? [] : [el.cloneNode(false) as Element];
        case "sdt": return this.inline(kid(el, "sdtContent") ?? el, style);
        case "ins": case "moveTo": case "smartTag": case "customXml": case "dir": case "bdo": return this.inline(el, style);
        default: return [];
      }
    });
  }

  private equation(el: Element): Element {
    return mathml(el, this.options.out, {
      colour: (run) => {
        const word = kids(run, "rPr").map((p) => kid(p, "color")).find(Boolean);
        const hex = this.look.colour(word, "val");
        return hex && hex !== "auto" ? this.look.paint(hex, "text") : undefined;
      },
    });
  }

  private get isHidden(): boolean {
    return this.fields.some((f) => !f.isResult);
  }

  private pieces(r: Element, paragraphStyle: string | undefined): Element[] {
    const { look } = this;
    const rPr = kid(r, "rPr");
    const style = val(rPr, "rStyle");
    const css = look.runCss(rPr);
    // Bold in both the paragraph's style and the word's cancels out, and so does italic.
    for (const [name, property, plain] of [["b", "font-weight", "normal"], ["i", "font-style", "normal"]] as const) {
      if (css[property] === undefined && on(look.styleRun(style, name)) && on(look.styleRun(paragraphStyle, name))) css[property] = plain;
    }
    const raised = val(rPr, "vertAlign") ?? attr(look.styleRun(style, "vertAlign"), "val");
    const font = attr(kid(rPr, "rFonts"), "ascii");
    const isSymbols = /^(symbol|wingdings)$/i.test(font ?? "");
    const said = attr(kid(rPr, "lang"), on(kid(rPr, "rtl")) ? "bidi" : /[\u3000-\u9fff\uac00-\ud7af]/.test(r.textContent ?? "") ? "eastAsia" : "val");
    const lang = said && /^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{2,8}){0,3}$/.test(said) ? said : undefined;
    const className = [this.styleClass(style, "span"), this.options.rules.add(css, "d")].filter(Boolean).join(" ");

    const items: Element[] = [];
    let words: Element[] = [];
    const flush = (): void => {
      if (words.length > 0) {
        const made = this.run(this.note({ className, lang }), ...words);
        if (raised === "superscript" || raised === "subscript") kid(made, "rPr")!.appendChild(make(this.doc, "vertAlign", { val: raised }));
        items.push(made);
      }
      words = [];
    };
    const alone = (...made: Element[]): void => { flush(); items.push(...made); };
    const word = (text: string): void => {
      const t = make(this.doc, "t");
      t.appendChild(this.doc.createTextNode(text));
      words.push(t);
    };

    for (const el of kids(r)) {
      const name = el.localName;
      if (name === "fldChar") { this.fieldMark(attr(el, "fldCharType")); continue; }
      if (name === "instrText") { const f = this.fields.at(-1); if (f && !f.isResult) f.code += el.textContent ?? ""; continue; }
      if (this.isHidden) continue;

      const field = this.fields.at(-1);
      const counted = field && /^\s*(PAGE|NUMPAGES|SECTIONPAGES)\b/i.exec(field.code)?.[1]?.toUpperCase();
      if (counted && name === "t") {
        if (!field.isDone) alone(this.textRun("1", `${className} ${counted === "PAGE" ? "page-number" : "page-count"}`));
        field.isDone = true;
        continue;
      }
      switch (name) {
        case "t": {
          const raw = (el.textContent ?? "").replace(/[\r\n]+/g, " ");
          const text = attr(el, "space") === "preserve" ? raw : raw.trim();
          word(isSymbols ? [...text].map((c) => plainSymbol(c.codePointAt(0)!, font) ?? c).join("") : text);
          break;
        }
        case "sym": {
          const code = Number.parseInt(attr(el, "char") ?? "", 16);
          if (Number.isNaN(code) || code > 0xffff) break;
          const symbolFont = attr(el, "font");
          const plain = plainSymbol(code, symbolFont);
          const own = plain || !symbolFont ? { "font-family": "\"Segoe UI Symbol\",Arial,sans-serif" } : { "font-family": `"${symbolFont.replace(/[^\w -]/g, "")}"` };
          alone(this.textRun(plain ?? String.fromCharCode(code), `${className} ${this.options.rules.add(own, "d")}`));
          break;
        }
        case "noBreakHyphen": word("\u2011"); break;
        case "softHyphen": word("\u00ad"); break;
        case "cr": words.push(make(this.doc, "br")); break;
        case "br": {
          const kind = attr(el, "type");
          if (kind === "page" || kind === "column") alone(this.textRun("", `mark break-${kind}`));
          else words.push(make(this.doc, "br"));
          break;
        }
        case "lastRenderedPageBreak": alone(this.textRun("", "mark break-seen")); break;
        case "tab": case "ptab": alone(this.tabRun(className)); break;
        case "footnoteReference": case "endnoteReference":
          flush();
          items.push(this.run(this.note({ className: `${className} ${name === "footnoteReference" ? "footnote" : "endnote"}` }), el.cloneNode(false) as Element));
          break;
        case "footnoteRef": case "endnoteRef": alone(this.textRun("", `${className} note-number`)); break;
        case "drawing": case "pict": case "object": case "AlternateContent": alone(...this.drawing(el)); break;
      }
    }
    flush();
    return items;
  }

  private fieldMark(kind: string | undefined): void {
    if (kind === "begin") this.fields.push({ code: "", isResult: false, isDone: false });
    else if (kind === "separate" && this.fields.length > 0) this.fields.at(-1)!.isResult = true;
    else if (kind === "end") this.fields.pop();
  }

  // Tables

  private table(tbl: Element): Element | undefined {
    if (this.inCell >= DEEPEST_TABLE) return undefined;
    const { look, options: { rules } } = this;
    const tblPr = kid(tbl, "tblPr");
    const chain = look.chain(val(tblPr, "tblStyle") ?? look.defaultStyle("table"));
    const setting = (name: string): Element | undefined => kid(tblPr, name) ?? kid(chain.findLast((s) => kid(s, "tblPr", name)), "tblPr", name);
    const rows = rowsOf(tbl);
    const { cells, columns } = layCells(rows, cellsOf);
    const shape: Shape = {
      look: readLook(kid(tblPr, "tblLook")), rows: rows.length, columns,
      rowBand: Math.max(1, number(attr(setting("tblStyleRowBandSize"), "val")) ?? 1),
      columnBand: Math.max(1, number(attr(setting("tblStyleColBandSize"), "val")) ?? 1),
    };

    const margins: Css = { "padding-top": "0pt", "padding-right": "5.4pt", "padding-bottom": "0pt", "padding-left": "5.4pt" };
    for (const holder of [...chain.map((s) => kid(s, "tblPr", "tblCellMar")), kid(tblPr, "tblCellMar")]) Object.assign(margins, cellMargins(holder));

    const parts = chain.flatMap((s) => kids(s, "tblStylePr"));
    const known = new Map<string, Css>();
    const styled = (roles: string[]): Css => {
      const key = roles.join();
      let css = known.get(key);
      if (!css) {
        css = { ...margins };
        const holders = [...chain, ...roles.flatMap((role) => parts.filter((p) => attr(p, "type") === role))];
        for (const holder of holders) {
          const { "background-color": _, ...text } = look.runCss(kid(holder, "rPr"));
          Object.assign(css, text, look.paragraphCss(kid(holder, "pPr")), this.cellCss(kid(holder, "tcPr")));
        }
        known.set(key, css);
      }
      return css;
    };
    const lines = (roles: string[], cell: Element): LineLayer[] => [
      ...chain.flatMap((s) => [{ lines: kid(s, "tblPr", "tblBorders"), role: undefined }, { lines: kid(s, "tcPr", "tcBorders"), role: undefined }]),
      ...roles.flatMap((role) => parts.filter((p) => attr(p, "type") === role).map((p) => ({ lines: kid(p, "tcPr", "tcBorders"), role }))),
      { lines: kid(tblPr, "tblBorders"), role: undefined },
      { lines: kid(cell, "tcPr", "tcBorders"), role: "cell" },
    ];

    this.inCell++;
    const drawCell = (cell: Cell): Element => {
      const roles = rolesAt(shape, cell.row, cell.column);
      const css = { ...styled(roles), ...this.cellCss(kid(cell.element, "tcPr")) };
      for (const [side, line] of Object.entries(cellLines(shape, cell, lines(roles, cell.element)))) css[`border-${side}`] = look.border(line) ?? "none";
      const tcPr = make(this.doc, "tcPr", {}, this.note({ className: rules.add(css, "d") }));
      if (cell.span > 1) tcPr.appendChild(make(this.doc, "gridSpan", { val: String(cell.span) }));
      if (cell.merge) tcPr.appendChild(make(this.doc, "vMerge", cell.merge === "start" ? { val: "restart" } : {}));
      return make(this.doc, "tc", {}, tcPr, ...this.blocks(cell.element));
    };

    let isHeading = true;
    const drawn = rows.map((tr, i) => {
      const trPr = kid(tr, "trPr");
      isHeading &&= on(kid(trPr, "tblHeader")) === true;
      const height = points(val(trPr, "trHeight"));
      const className = [isHeading ? "heading-row" : "", rules.add(height ? { height: pt(height) } : {}, "d")].filter(Boolean).join(" ");
      const made = make(this.doc, "trPr", {}, this.note({ className }));
      for (const name of ["gridBefore", "gridAfter"]) {
        const count = Math.min(200, number(val(trPr, name)) ?? 0);
        if (count > 0) made.appendChild(make(this.doc, name, { val: String(count) }));
      }
      return make(this.doc, "tr", {}, made, ...cells[i]!.map(drawCell));
    });
    this.inCell--;

    const grid = kids(kid(tbl, "tblGrid"), "gridCol").map((c) => points(attr(c, "w")) ?? 0);
    const css = this.tableCss(tblPr, setting, grid.length >= columns && grid.every((w) => w > 0) ? grid : undefined, number(margins["padding-left"]) ?? 0);
    const made = make(this.doc, "tbl", {}, make(this.doc, "tblPr", {}, this.note({ className: `${isWide(cells, columns) ? "wide " : ""}${rules.add(css, "d")}` })));
    if (css["table-layout"] === "fixed") made.appendChild(make(this.doc, "tblGrid", {}, ...grid.map((w) => make(this.doc, "gridCol", { w: String(Math.round(w * 20)) }))));
    for (const tr of drawn) made.appendChild(tr);
    return made;
  }

  private tableCss(tblPr: Element | undefined, setting: (name: string) => Element | undefined, grid: number[] | undefined, padding: number): Css {
    const css: Css = {};
    const room = columnWidth(this.section);
    const tblW = kid(tblPr, "tblW");
    const share = attr(tblW, "type") === "pct" ? number(attr(tblW, "w")) : undefined;
    const isPercent = attr(tblW, "w")?.endsWith("%") === true;
    if (share) css["width"] = `${Math.min(100, isPercent ? share : share / 50)}%`;
    if (grid) {
      const sum = grid.reduce((a, b) => a + b, 0);
      const isFixed = attr(setting("tblLayout"), "type") === "fixed";
      css["table-layout"] = "fixed";
      css["width"] ??= pt(isFixed || this.inCell > 0 ? sum : Math.min(sum, room + 2 * padding));
    }
    const place = val(tblPr, "jc") ?? attr(setting("jc"), "val");
    if (on(kid(tblPr, "bidiVisual"))) css["direction"] = "rtl";
    if (place === "center") Object.assign(css, { "margin-left": "auto", "margin-right": "auto" });
    else if (place === "right" || place === "end") Object.assign(css, { "margin-left": "auto" });
    else {
      // Older files line up the text of the first column with the page, newer ones its edge.
      const shift = (points(attr(setting("tblInd"), "w")) ?? 0) - (this.options.compatibility < 15 && this.inCell === 0 ? padding : 0);
      if (shift !== 0) css["margin-inline-start"] = pt(shift);
    }
    const floating = kid(tblPr, "tblpPr");
    if (floating && this.inCell === 0) {
      const isRight = attr(floating, "tblpXSpec") === "right" || (points(attr(floating, "tblpX")) ?? 0) > room / 2;
      if (attr(floating, "tblpXSpec") !== "center") css["float"] = isRight ? "right" : "left";
      for (const side of ["top", "right", "bottom", "left"]) css[`margin-${side}`] = pt(points(attr(floating, `${side}FromText`)) ?? 0);
    }
    return css;
  }

  private cellCss(tcPr: Element | undefined): Css {
    const css: Css = { ...this.look.fillCss(kid(tcPr, "shd")), ...cellMargins(kid(tcPr, "tcMar")) };
    const align = val(tcPr, "vAlign");
    if (align) css["vertical-align"] = align === "center" ? "middle" : align === "bottom" ? "bottom" : "top";
    const direction = val(tcPr, "textDirection");
    if (direction === "btLr") css["writing-mode"] = "sideways-lr";
    else if (direction && /^tb/.test(direction)) css["writing-mode"] = "vertical-rl";
    return css;
  }

  // Pictures and shapes

  private drawing(el: Element): Element[] {
    if (el.localName === "AlternateContent") {
      const choice = kid(kid(el, "Choice"), "drawing");
      const graphic = within(choice, "graphicData");
      const canDraw = kids(graphic).some((g) => g.localName === "pic" || g.localName === "wsp");
      const fallback = kids(kid(el, "Fallback"))[0];
      const chosen = canDraw || !fallback ? choice : fallback;
      return chosen ? this.drawing(chosen) : [];
    }
    if (el.localName !== "drawing") return this.oldDrawing(el);
    const frame = kids(el).find((k) => k.localName === "inline" || k.localName === "anchor");
    const width = emu(attr(kid(frame, "extent"), "cx")) ?? 0;
    const height = emu(attr(kid(frame, "extent"), "cy")) ?? 0;
    if (!frame || /^(1|true)$/.test(attr(kid(frame, "docPr"), "hidden") ?? "")) return [];
    const position = frame.localName === "anchor" ? this.anchor(frame, width, height) : undefined;
    const data = kid(frame, "graphic", "graphicData");
    const shape = kid(data, "wsp");
    if (shape) return this.shape(shape, width, height, position);
    const pictures = data?.getElementsByTagNameNS("*", "pic");
    const pic = pictures?.length === 1 ? pictures[0] : undefined;
    return this.picture(attr(kid(pic, "blipFill", "blip"), "embed"), width, height, position, pic);
  }

  /** Drawings from before 2010, and the pictures of embedded objects. */
  private oldDrawing(el: Element): Element[] {
    const shape = kids(el).find((k) => /^(shape|rect|roundrect|oval|line)$/.test(k.localName));
    if (!shape) return [];
    const { out } = this.options;
    if (/^t/.test(attr(shape, "hr") ?? "")) {
      const rule = out.createElement("span");
      rule.setAttribute("style", `display:inline-block;width:100%;border-top:1px solid ${this.look.paint("#a0a0a0", "line")};vertical-align:middle`);
      return [this.nodeRun(rule)];
    }
    const style = new Map((attr(shape, "style") ?? "").split(";").map((rule) => { const [k = "", v = ""] = rule.split(":"); return [k.trim(), v.trim()]; }));
    const size = (name: string): number => { const v = style.get(name) ?? ""; return Math.max(-3000, Math.min(3000, (number(v) ?? 0) * (v.endsWith("in") ? 72 : v.endsWith("px") ? 0.75 : 1))); };
    const [width, height] = [size("width"), size("height")];
    const position = style.get("position") === "absolute"
      ? { className: "over", css: { "margin-left": pt(size("margin-left")), "margin-top": pt(size("margin-top")) } } : undefined;
    const content = within(shape, "txbxContent");
    if (content) {
      const fill = /^#[0-9a-f]{6}/i.exec(attr(shape, "fillcolor") ?? "")?.[0];
      const hasLine = !/^f/.test(attr(shape, "stroked") ?? "t");
      this.aside.push(this.textBox(content, width, height, position, {
        ...(fill ? { "background-color": this.look.paint(fill, "fill") } : {}), ...(hasLine ? { border: `0.75pt solid ${this.look.paint("#000000", "line")}` } : {}),
      }));
      return [];
    }
    const image = attr(kid(shape, "imagedata"), "id");
    return image ? this.picture(image, width, height, position) : [];
  }

  private picture(id: string | undefined, width: number, height: number, position?: Position, pic?: Element): Element[] {
    const { doc, options: { out, rules } } = this;
    const target = id === undefined ? undefined : this.targets.get(id);
    const css: Css = { ...position?.css };
    if (target === undefined || UNREADABLE.test(target)) {
      if (width < 2 || height < 2) return [];
      const box = out.createElement("span");
      box.setAttribute("class", `lost ${position?.className ?? ""} ${rules.add({ ...css, width: pt(width), height: pt(height) }, "d")}`);
      return [this.nodeRun(box)];
    }
    const blip = make(doc, "blip", { embed: id! });
    const cx = String(Math.round(width * 12700));
    const cy = String(Math.round(height * 12700));
    const crop = kid(pic, "blipFill", "srcRect");
    const turn = attr(kid(pic, "spPr", "xfrm"), "rot") ?? "0";
    const drawing = make(doc, "drawing", {}, make(doc, "inline", {}, make(doc, "extent", { cx, cy }), make(doc, "graphic", {}, make(doc, "graphicData", {},
      make(doc, "pic", {}, make(doc, "blipFill", {}, blip, crop?.cloneNode(false)), make(doc, "spPr", {}, make(doc, "xfrm", { rot: turn }, make(doc, "ext", { cx, cy }))))))));
    return [this.run(this.note({ className: `pic ${position?.className ?? ""} ${rules.add(css, "d")}`.trim() }), drawing)];
  }

  private shape(wsp: Element, width: number, height: number, position: Position | undefined): Element[] {
    const { look, options: { out, rules } } = this;
    const spPr = kid(wsp, "spPr");
    const styled = (name: string): string | undefined => {
      const ref = kid(wsp, "style", name);
      return ref && attr(ref, "idx") !== "0" ? look.schemeColour(kids(ref)[0]) : undefined;
    };
    const ln = kid(spPr, "ln");
    const fill = kid(spPr, "noFill") ? undefined : (look.drawingColour(spPr) ?? styled("fillRef"));
    const line = kid(ln, "noFill") ? undefined : (look.drawingColour(ln) ?? styled("lnRef"));
    const css: Css = {};
    if (fill) css["background-color"] = look.paint(fill, "fill");
    if (line) css["border"] = `${pt(Math.max(0.5, emu(attr(ln, "w")) ?? 0.75))} solid ${look.paint(line, "line")}`;
    const kind = attr(kid(spPr, "prstGeom"), "prst");
    if (kind === "ellipse") css["border-radius"] = "50%";
    if (kind === "roundRect") css["border-radius"] = "6pt";

    const content = kid(wsp, "txbx", "txbxContent");
    if (content) {
      const bodyPr = kid(wsp, "bodyPr");
      const text = look.schemeColour(kids(kid(wsp, "style", "fontRef"))[0]);
      for (const [side, name, usual] of [["left", "lIns", 7.2], ["right", "rIns", 7.2], ["top", "tIns", 3.6], ["bottom", "bIns", 3.6]] as const) css[`padding-${side}`] = pt(emu(attr(bodyPr, name)) ?? usual);
      const anchor = attr(bodyPr, "anchor");
      css["vertical-align"] = anchor === "ctr" ? "middle" : anchor === "b" ? "bottom" : "top";
      if (text) css["color"] = look.paint(text, "text");
      this.aside.push(this.textBox(content, width, height, position, css));
      return [];
    }
    if (!fill && !line) return [];
    if (/^line|Connector/.test(kind ?? "") && line) {
      delete css["border"];
      css[width >= height ? "border-top" : "border-left"] = `${pt(Math.max(0.5, emu(attr(ln, "w")) ?? 0.75))} solid ${look.paint(line, "line")}`;
    }
    const box = out.createElement("span");
    const all = { display: "inline-block", "box-sizing": "border-box", ...css, ...position?.css, width: pt(width), height: pt(height) };
    box.setAttribute("class", `${position?.className ?? ""} ${rules.add(all, "d")}`.trim());
    return [this.nodeRun(box)];
  }

  private textBox(content: Element, width: number, height: number, position: Position | undefined, css: Css): Element {
    const { doc, options: { rules } } = this;
    this.inCell++;
    const blocks = this.blocks(content);
    this.inCell--;
    const table = `${position?.className ?? ""} ${rules.add({ width: pt(width), "table-layout": "fixed", ...position?.css }, "d")}`.trim();
    return make(doc, "tbl", {}, make(doc, "tblPr", {}, this.note({ className: table })),
      make(doc, "tr", {}, make(doc, "trPr", {}, this.note({ className: rules.add({ height: pt(height) }, "d") })),
        make(doc, "tc", {}, make(doc, "tcPr", {}, this.note({ className: rules.add(css, "d") })), ...blocks)));
  }

  /** Where a drawing that text flows round, or runs over, is put. */
  private anchor(frame: Element, width: number, height: number): Position {
    const s = this.section;
    const room = columnWidth(s);
    const across = kid(frame, "positionH");
    const down = kid(frame, "positionV");
    const isFrom = (el: Element | undefined, what: RegExp): boolean => what.test(attr(el, "relativeFrom") ?? "");
    const align = (el: Element | undefined): string | undefined => kid(el, "align")?.textContent ?? undefined;
    const offset = (el: Element | undefined): number => emu(kid(el, "posOffset")?.textContent ?? undefined) ?? 0;
    const along = (el: Element | undefined, start: number, whole: number, size: number): number => {
      const a = align(el);
      return a === undefined ? start + offset(el) : start + (a === "center" ? (whole - size) / 2 : a === "right" || a === "bottom" || a === "outside" ? whole - size : 0);
    };
    // From the left edge of the text.
    const x = isFrom(across, /^page$/) ? along(across, -s.left, s.width, width)
      : isFrom(across, /^leftMargin/) ? along(across, -s.left, s.left, width)
        : isFrom(across, /^rightMargin/) ? along(across, room, s.right, width) : along(across, 0, room, width);
    const isByText = !down || isFrom(down, /^(paragraph|line)$/);
    const gap = (side: string): number => Math.min(72, Math.max(0, emu(attr(frame, `dist${side}`)) ?? 0));

    // Far below its paragraph, what flows round it is other text, which CSS cannot do from here.
    const isFar = isByText && offset(down) > 60;
    if (isFar || kid(frame, "wrapNone") || !kids(frame).some((k) => k.localName.startsWith("wrap"))) {
      this.isHolding = true;
      const css: Css = {};
      const isOnPage = this.inCell === 0 && s.columns === 1;
      css[isOnPage ? "left" : "margin-left"] = pt(isOnPage && this.place === "body" ? s.left + x : x);
      if (isByText || this.inCell > 0) css["margin-top"] = pt(offset(down));
      else {
        const y = isFrom(down, /^page$/) ? along(down, 0, s.height, height)
          : isFrom(down, /^bottomMargin/) ? along(down, s.height - s.bottom, s.bottom, height) : along(down, s.top, s.height - s.top - s.bottom, height);
        if (this.place === "footer") css["bottom"] = pt(s.height - s.footer - y - height);
        else css["top"] = pt(this.place === "header" ? y - s.header : y);
      }
      return { css, className: /^(1|true)$/.test(attr(frame, "behindDoc") ?? "") ? "under" : "over" };
    }
    const y = isByText ? Math.max(0, offset(down)) : 0;
    if (kid(frame, "wrapTopAndBottom") || width > room * 0.8) {
      return { css: { display: "block", "margin-left": pt(Math.max(0, x)), "margin-top": pt(gap("T")), "margin-bottom": pt(gap("B")) }, className: "" };
    }
    const isRight = x + width / 2 > room / 2;
    return {
      css: {
        float: isRight ? "right" : "left", "margin-top": pt(y + gap("T")), "margin-bottom": pt(gap("B")),
        "margin-left": pt(isRight ? gap("L") : Math.max(0, x)), "margin-right": pt(isRight ? Math.max(0, room - x - width) : gap("R")),
      },
      className: "beside",
    };
  }
}

/** Whether the longest words of the columns, side by side, need more room than a phone has. */
function isWide(cells: readonly Cell[][], columns: number): boolean {
  const longest = new Array<number>(columns).fill(0);
  for (const { element, column, span } of cells.flat()) {
    if (span > 1) continue;
    for (const t of Array.from(element.getElementsByTagNameNS("*", "t"))) {
      for (const word of (t.textContent ?? "").split(/\s+/)) longest[column] = Math.max(longest[column]!, word.length);
    }
  }
  return longest.reduce((sum, letters) => sum + letters * 7.5 + 15, 0) > 320;
}

interface Position { css: Css; className: string }

function cellMargins(holder: Element | undefined): Css {
  const css: Css = {};
  for (const el of kids(holder)) {
    const side = ({ start: "left", end: "right" } as Css)[el.localName] ?? el.localName;
    const size = points(attr(el, "w"));
    if (/^(top|right|bottom|left)$/.test(side) && size !== undefined) css[`padding-${side}`] = pt(Math.max(0, size));
  }
  return css;
}

export function columnWidth(s: Section): number {
  return Math.max(36, (s.width - s.left - s.right - s.gap * (s.columns - 1)) / s.columns);
}

export function readSection(sectPr: Element | undefined): Section {
  const size = kid(sectPr, "pgSz");
  const margin = kid(sectPr, "pgMar");
  const cols = kid(sectPr, "cols");
  const page = kid(sectPr, "pgNumType");
  const between = (n: number | undefined, least: number, most: number, usual: number): number => (n === undefined ? usual : Math.min(most, Math.max(least, n)));
  const refs: Section["refs"] = {};
  for (const part of ["header", "footer"] as const) {
    for (const ref of kids(sectPr, `${part}Reference`)) {
      const id = attr(ref, "id");
      const kind = attr(ref, "type") ?? "default";
      if (id !== undefined && /^(default|first|even)$/.test(kind)) refs[`${part}-${kind as Kind}`] = id;
    }
  }
  const width = between(points(attr(size, "w")), 72, 2000, 612);
  const height = between(points(attr(size, "h")), 72, 2000, 792);
  const side = (name: string, whole: number): number => between(Math.abs(points(attr(margin, name)) ?? 72), 0, whole / 2 - 18, 72);
  return {
    width, height,
    top: side("top", height), bottom: side("bottom", height), right: side("right", width),
    left: Math.min(width / 2 - 18, side("left", width) + between(points(attr(margin, "gutter")), 0, 200, 0)),
    header: between(points(attr(margin, "header")), 0, height / 2, 36), footer: between(points(attr(margin, "footer")), 0, height / 2, 36),
    columns: Math.floor(between(number(attr(cols, "num")), 1, 12, 1)), gap: between(points(attr(cols, "space")), 0, 200, 36),
    hasColumnLine: /^(1|true|on)$/.test(attr(cols, "sep") ?? ""),
    isContinuous: val(sectPr, "type") === "continuous",
    hasFirstPage: on(kid(sectPr, "titlePg")) === true,
    refs, start: number(attr(page, "start")), format: attr(page, "fmt"),
  };
}
