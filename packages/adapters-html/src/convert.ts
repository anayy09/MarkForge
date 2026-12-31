/**
 * The walk from an HTML tree to document blocks.
 *
 * One rule decides most of it: a block element starts and ends a paragraph, an inline element
 * does not, and an element nobody has heard of is inline, exactly as a browser treats it.
 * Anything left out on purpose is counted, and the counts become one notice at the end.
 */
import { DiagnosticCode, tableCell, type AnyNode, type DiagnosticBag, type StyleEvidence } from "@markforge/ir";
import { classStyle, inlineStyle, isMonospace, points, readStyleSheet, type ClassRules, type Style } from "./css.js";
import { collapse, Flow, type Mark } from "./flow.js";
import { isMathWrapper, readMathml, readTexText, readWordMath, type PageMath } from "./maths.js";
import { findNotes, isBackLink, targetOf, type Notes } from "./notes.js";
import { CONDITIONAL, classesOf, descendants, isElement, isText, textOf, type HtmlElement, type HtmlNode } from "./parse.js";

/** What a browser allows. Larger numbers are mistakes or attacks. */
const MAX_COLSPAN = 1000;
const MAX_ROWSPAN = 65534;
/** Word's own limit. A wider table is nearly always `colspan="100"` meaning "all of it". */
const WORD_COLUMNS = 63;
const MAX_CELLS = 100_000;

const BLOCKS = new Set([
  "address", "article", "aside", "blockquote", "body", "center", "dd", "details", "dialog", "div", "dl", "dt",
  "fieldset", "figcaption", "figure", "footer", "form", "h1", "h2", "h3", "h4", "h5", "h6", "header", "hgroup",
  "hr", "html", "legend", "li", "main", "nav", "ol", "p", "pre", "section", "summary", "table", "tbody", "td",
  "tfoot", "th", "thead", "tr", "ul", "caption", "listing", "xmp",
]);

/** Never shown on the page, so nothing to report except scripts and styles. */
const INVISIBLE = new Set(["head", "meta", "link", "title", "base", "template", "param", "source", "track", "col", "colgroup", "datalist", "rp", "wbr", "noscript", "xml", "area", "map"]);
const CONTROLS = new Set(["button", "input", "select", "textarea", "progress", "meter", "output"]);
const MEDIA = new Set(["video", "audio", "iframe", "frame", "embed", "object", "applet", "canvas"]);
const HIDDEN_CLASSES = new Set(["sr-only", "visually-hidden", "screen-reader-text", "screen-reader-only", "katex-html"]);

const mark = (type: string): Mark => ({ type });
const STRONG = mark("strong");
/** Bold that says "drawn bold" and not "important": dropped where a heading already implies it. */
const BOLD = mark("strong");
const EMPHASIS = mark("emphasis");
const UNDERLINE = mark("underline");
const STRIKE = mark("delete");
const HIGHLIGHT = mark("highlight");
const SUB = mark("subscript");
const SUP = mark("superscript");
const SMALL_CAPS = mark("smallCaps");

const MARKS = new Map<string, Mark>([
  ["strong", STRONG], ["b", BOLD], ["em", EMPHASIS], ["i", EMPHASIS], ["cite", EMPHASIS], ["var", EMPHASIS], ["dfn", EMPHASIS],
  ["del", STRIKE], ["s", STRIKE], ["strike", STRIKE], ["u", UNDERLINE], ["ins", UNDERLINE], ["mark", HIGHLIGHT], ["sub", SUB], ["sup", SUP],
]);

const ALERT_KINDS = new Map([
  ["note", "note"], ["info", "note"], ["tip", "tip"], ["hint", "tip"], ["success", "tip"], ["important", "important"],
  ["warning", "warning"], ["caution", "caution"], ["danger", "caution"], ["error", "caution"],
]);

/** The symbol fonts Word uses for ticks, boxes and arrows, by the letter it stores. */
const WINGDINGS = new Map([
  ["ü", "✓"], ["û", "✗"], ["þ", "☑"], ["ý", "☒"], ["¨", "☐"], ["o", "☐"], ["q", "☐"], ["à", "→"], ["ß", "←"], ["á", "↑"], ["â", "↓"],
  ["è", "➔"], ["Ø", "➢"], ["§", "▪"], ["l", "●"], ["n", "■"], ["J", "☺"], ["L", "☹"], ["«", "★"],
]);

interface State {
  marks: readonly Mark[];
  /** Line breaks in the source show, as in `white-space: pre-wrap`. */
  preserve: boolean;
  inLink: boolean;
  /** Inside a heading or header cell, where bold is how it is drawn and not something it says. */
  heading: boolean;
  /** Inside an article or quotation, where a `<footer>` belongs to it and not to the site. */
  sectioned: boolean;
  lang?: string;
  note: boolean;
}

export interface Conversion {
  blocks: AnyNode[];
  evidence: Map<AnyNode, StyleEvidence>;
  /** Heading for each `id` the page gave it. */
  anchors: Map<string, AnyNode>;
}

export function convertTree(root: HtmlElement, diagnostics: DiagnosticBag, wholePage: boolean): Conversion {
  const w = new Walker(root, diagnostics, wholePage);
  const flow = new Flow();
  w.children(root, flow, { marks: [], preserve: false, inLink: false, heading: false, sectioned: false, note: false });
  flow.flush();
  // The rule above the notes is drawn by whatever shows them.
  if (w.noteBlocks.length > 0 && flow.blocks[flow.blocks.length - 1]?.type === "thematicBreak") flow.blocks.pop();
  flow.append(w.noteBlocks);
  w.report();
  return { blocks: flow.blocks, evidence: w.evidence, anchors: w.anchors };
}

class Walker {
  readonly evidence = new Map<AnyNode, StyleEvidence>();
  readonly noteBlocks: AnyNode[] = [];
  /** Heading for each `id` that points at one, so links can follow it to its new address. */
  readonly anchors = new Map<string, AnyNode>();
  private readonly rules: ClassRules = new Map();
  private readonly notes: Notes;
  private readonly skipped = new Map<string, number>();
  private readonly used = new Set<HtmlNode>();
  private readonly loose = new WeakSet<AnyNode>();
  private pendingIds: string[] = [];
  private base: string | undefined;
  private letteredLists = false;
  private clamped = false;
  private readonly googleDocs: boolean;

  constructor(
    root: HtmlElement,
    private readonly diagnostics: DiagnosticBag,
    private readonly wholePage: boolean,
  ) {
    for (const el of descendants(root, (e) => e.tag === "style" || e.tag === "base")) {
      if (el.tag === "style") readStyleSheet(textOf(el), this.rules);
      else this.base ??= el.attrs["href"];
    }
    this.googleDocs = descendants(root, (e) => /^docs-internal-guid/.test(e.attrs["id"] ?? "") || /(?:^|\s)lst-kix_|(?:^|\s)doc-content(?:\s|$)/.test(e.attrs["class"] ?? "")).length > 0;
    this.notes = findNotes(root);
  }

  // --- Walking ---------------------------------------------------------------

  children(el: HtmlElement, flow: Flow, state: State): void {
    for (let i = 0; i < el.children.length; i++) {
      const child = el.children[i]!;
      if (isElement(child) && child.tag === CONDITIONAL) {
        const math = readWordMath(child.attrs["data"]!);
        if (!math) continue;
        this.math(math, flow);
        i = afterFallback(el.children, i);
        continue;
      }
      this.node(child, flow, state);
    }
  }

  private node(node: HtmlNode, flow: Flow, state: State): void {
    if (this.used.has(node)) return;
    if (isText(node)) {
      this.text(node.text, flow, state);
      return;
    }
    const tag = node.tag;
    if (INVISIBLE.has(tag)) return;
    if (tag === "script") {
      const type = node.attrs["type"] ?? "";
      const math = /^math\/tex/i.test(type) ? readTexText(textOf(node), /mode\s*=\s*display/i.test(type)) : undefined;
      if (math) this.math(math, flow);
      else this.skip("script");
      return;
    }
    if (tag === "style") { this.skip("script"); return; }

    const math = this.mathIn(node);
    if (math) { this.math(math, flow); return; }

    const inline = inlineStyle(node);
    if (this.isHidden(node, inline)) return;
    if (this.isFurniture(node, state)) return;
    if (/mso-list:\s*ignore/i.test(node.attrs["style"] ?? "")) return;

    // An anchor is known by `id` on anything, or by `name` on an old-style `<a>`.
    const id = node.attrs["id"] ?? (tag === "a" ? node.attrs["name"] : undefined);
    if (id) this.pendingIds.push(id);

    const note = this.notes.bodies.get(node);
    if (note) { this.note(node, note, state); return; }
    if (this.notes.containers.has(node)) {
      for (const body of descendants(node, (e) => this.notes.bodies.has(e))) this.note(body, this.notes.bodies.get(body)!, state);
      return;
    }
    if (state.note && isBackLink(node, this.notes)) return;

    const style: Style = new Map([...classStyle(node, this.rules), ...inline]);
    if (BLOCKS.has(tag) || /^(?:block|flex|grid|table|list-item)$/.test(inline.get("display") ?? "")) {
      this.blockElement(node, flow, this.styled(node, style, state), style);
    } else {
      this.inlineElement(node, flow, this.styled(node, style, state), style);
    }
  }

  private text(value: string, flow: Flow, state: State): void {
    // eslint-disable-next-line no-control-regex
    const clean = value.replace(/[\u0000-\u0008\u000b\u000e-\u001f\ufffe\uffff]/g, "");
    if (clean.trim() !== "") this.pendingIds = [];
    if (!state.preserve || !clean.includes("\n")) {
      if (clean !== "") flow.text(clean, state.marks);
      return;
    }
    clean.split("\n").forEach((line, i) => {
      if (i > 0) flow.piece({ type: "break" }, []);
      if (line !== "") flow.text(line, state.marks);
    });
  }

  /** The state for an element's content: its own mark, then what its style adds or removes. */
  private styled(el: HtmlElement, style: Style, state: State): State {
    let marks = state.marks;
    const add = (m: Mark | undefined): void => {
      if (!m || marks.some((x) => x.type === m.type)) return;
      if (m === BOLD && state.heading) return;
      if (m === UNDERLINE && state.inLink) return;
      marks = [...marks, m];
    };
    const remove = (type: string): void => {
      if (marks.some((m) => m.type === type)) marks = marks.filter((m) => m.type !== type);
    };
    // With a date it is a tracked change. Without one it is only how the text is drawn.
    if ((el.tag === "del" || el.tag === "ins") && el.attrs["datetime"] !== undefined) add(el.tag === "del" ? DELETION : INSERTION);
    else add(MARKS.get(el.tag));

    if (style.size > 0) {
      const heading = /^h[1-6]$/.test(el.tag);
      const weight = style.get("font-weight");
      if (weight !== undefined && !heading) {
        if (/^(?:bold|bolder)$/i.test(weight) || Number(weight) >= 600) add(BOLD);
        else if (/^(?:normal|lighter)$/i.test(weight) || Number(weight) <= 500) remove("strong");
      }
      const slant = style.get("font-style");
      if (slant !== undefined && !heading) {
        if (/^(?:italic|oblique)/i.test(slant)) add(EMPHASIS);
        else if (/^normal$/i.test(slant)) remove("emphasis");
      }
      const line = `${style.get("text-decoration") ?? ""} ${style.get("text-decoration-line") ?? ""}`;
      if (/line-through/i.test(line)) add(STRIKE);
      if (/underline/i.test(line)) add(UNDERLINE);
      const align = style.get("vertical-align");
      if (!BLOCKS.has(el.tag)) {
        if (align === "sub") add(SUB);
        if (align === "super") add(SUP);
      }
      if (/small-caps/i.test(`${style.get("font-variant") ?? ""} ${style.get("font-variant-caps") ?? ""}`)) add(SMALL_CAPS);
      if ((el.tag === "span" || el.tag === "font") && this.isHighlight(style)) add(HIGHLIGHT);
    }
    const space = style.get("white-space");
    const preserve = space === undefined ? state.preserve : /^(?:pre|pre-wrap|pre-line|break-spaces)$/i.test(space);
    if (marks === state.marks && preserve === state.preserve) return state;
    return { ...state, marks, preserve };
  }

  /** Any fill counts in Google Docs. On a web page a fill is decoration unless it is marker yellow. */
  private isHighlight(style: Style): boolean {
    if (style.has("mso-highlight")) return true;
    const fill = (style.get("background-color") ?? style.get("background") ?? "").toLowerCase().replace(/\s+/g, "");
    if (/^(?:yellow|#ff0|#ffff00|rgb\(255,255,0\))$/.test(fill)) return true;
    return this.googleDocs && fill !== "" && !/^(?:transparent|inherit|initial|none|white|#fff|#ffffff|rgb\(255,255,255\)|rgba\(.*,0\))$/.test(fill);
  }

  // --- What is left out --------------------------------------------------------

  private skip(what: string): void {
    this.skipped.set(what, (this.skipped.get(what) ?? 0) + 1);
  }

  private isHidden(el: HtmlElement, style: Style): boolean {
    const hidden =
      (el.attrs["hidden"] !== undefined && el.attrs["hidden"] !== "until-found") ||
      style.get("display") === "none" ||
      style.get("visibility") === "hidden" ||
      style.get("mso-hide") === "all" ||
      el.attrs["aria-hidden"] === "true" ||
      classesOf(el).some((c) => HIDDEN_CLASSES.has(c));
    if (hidden && !classesOf(el).includes("katex-html") && textOf(el).trim() !== "") this.skip("hidden");
    return hidden;
  }

  /** The parts of a page that belong to the site and not to the text. */
  private isFurniture(el: HtmlElement, state: State): boolean {
    const tag = el.tag;
    if (CONTROLS.has(tag)) {
      // An accordion's heading is a button; everything else with that tag is for clicking.
      if (tag === "button" && state.heading) return false;
      this.skip("control");
      return true;
    }
    if (MEDIA.has(tag)) { this.skip("media"); return true; }
    if (tag === "svg") {
      const [, , width] = (el.attrs["viewbox"] ?? el.attrs["viewBox"] ?? "").split(/[\s,]+/);
      this.skip(Number(el.attrs["width"] ?? width ?? 0) >= 100 ? "drawing" : "icon");
      return true;
    }
    if (/mso-element:\s*comment-list/i.test(el.attrs["style"] ?? "") || classesOf(el).some((c) => c === "MsoCommentReference" || c === "msocomanchor")) {
      this.skip("comment");
      return true;
    }
    if (!this.wholePage) return false;
    const role = el.attrs["role"];
    if ((tag === "nav" || role === "navigation") && !isContents(el)) { this.skip("menu"); return true; }
    if (role === "search") { this.skip("control"); return true; }
    if (state.sectioned) return false;
    if (tag === "footer" || role === "contentinfo") { this.skip("footer"); return true; }
    if ((tag === "header" || role === "banner") && descendants(el, (e) => e.tag === "h1").length === 0 && descendants(el, (e) => e.tag === "nav" || e.attrs["role"] === "navigation").length > 0) {
      this.skip("header");
      return true;
    }
    return false;
  }

  report(): void {
    const count = (key: string, one: string, many: string): string[] => {
      const n = this.skipped.get(key) ?? 0;
      return n === 0 ? [] : [n === 1 ? `1 ${one}` : `${n} ${many}`];
    };
    const parts = [
      ...count("menu", "menu", "menus"),
      ...count("header", "site header", "site headers"),
      ...count("footer", "site footer", "site footers"),
      ...count("control", "button or form field", "buttons or form fields"),
      ...count("hidden", "hidden part", "hidden parts"),
      ...count("icon", "icon", "icons"),
      ...(this.skipped.has("script") ? ["scripts and styles"] : []),
    ];
    if (parts.length > 0) {
      this.diagnostics.info(DiagnosticCode.HTML_CONTENT_SKIPPED, `Left out the parts of the page that are not its text: ${parts.join(", ")}.`);
    }
    const lost = [
      ...count("media", "video, sound or embedded frame", "videos, sounds or embedded frames"),
      ...count("drawing", "drawing (SVG)", "drawings (SVG)"),
    ];
    if (lost.length > 0) {
      this.diagnostics.lost(DiagnosticCode.HTML_CONTENT_SKIPPED, "media", `Left out ${lost.join(" and ")}, which cannot be placed in a document. Add a picture or a link by hand if it matters.`);
    }
    if (this.skipped.has("comment")) {
      this.diagnostics.info(DiagnosticCode.DOCX_COMMENT_OMITTED, "Reviewers' comments were left out.");
    }
    if (this.letteredLists) {
      this.diagnostics.info(DiagnosticCode.DOCX_NUMBERING_AS_LIST, "A list numbered with letters, Roman numerals or 1.1 became a plain 1, 2, 3 list.");
    }
    if (this.clamped) {
      this.diagnostics.degraded(DiagnosticCode.OFFICE_TABLE_CLAMPED, "table", `A table has more than ${MAX_CELLS.toLocaleString("en-US")} cells, so its last rows were left out. Split the table to convert all of it.`);
    }
  }

  // --- Inline elements -----------------------------------------------------------

  private inlineElement(el: HtmlElement, flow: Flow, state: State, style: Style): void {
    switch (el.tag) {
      case "br":
        if (isPageBreak(style)) this.breakPage(flow);
        else flow.piece({ type: "break" }, []);
        return;

      case "code": case "samp": case "tt": case "kbd": {
        // A link or bold inside code cannot be kept, but its text can.
        const value = collapse(textOf(el)).trim();
        if (value !== "") { this.pendingIds = []; flow.piece({ type: "inlineCode", value }, state.marks); }
        return;
      }

      case "a":
        this.anchor(el, flow, state);
        return;

      case "img": {
        const image = this.image(el);
        if (image) { this.pendingIds = []; flow.piece(image, state.marks.filter((m) => m.type === "link")); }
        return;
      }

      case "q":
        flow.text("\u201c", state.marks);
        this.children(el, flow, state);
        flow.text("\u201d", state.marks);
        return;

      case "rt":
        flow.text("(", state.marks);
        this.children(el, flow, state);
        flow.text(")", state.marks);
        return;

      default: {
        const family = style.get("font-family") ?? (el.tag === "font" ? el.attrs["face"] : undefined);
        if ((el.tag === "span" || el.tag === "font") && family !== undefined) {
          if (/^["']?(?:wingdings|webdings)["']?/i.test(family)) {
            for (const ch of textOf(el).trim()) flow.text(WINGDINGS.get(ch) ?? ch, state.marks);
            return;
          }
          const plain = el.children.every((c) => isText(c) || c.tag === "span" || c.tag === "o:p");
          const value = collapse(textOf(el));
          if (isMonospace(family) && plain && value.trim() !== "" && !state.heading) {
            if (/^\s/.test(value)) flow.text(" ", state.marks);
            flow.piece({ type: "inlineCode", value: value.trim() }, state.marks);
            if (/\s$/.test(value)) flow.text(" ", state.marks);
            return;
          }
        }
        this.children(el, flow, state);
      }
    }
  }

  private anchor(el: HtmlElement, flow: Flow, state: State): void {
    const href = (el.attrs["href"] ?? "").replace(/[\t\r\n]/g, "").trim();
    if (href.startsWith("#") && href.length > 1) {
      const note = this.notes.byTarget.get(targetOf(href));
      if (note) {
        this.pendingIds = [];
        flow.piece({ type: "footnoteReference", identifier: note.identifier, label: note.identifier }, []);
        return;
      }
      // A heading's own link to itself: a symbol to click, or the whole heading.
      if (state.heading) {
        if (/^[\s#¶§\u{1f517}\u200b]*$/u.test(textOf(el)) && descendants(el, (e) => e.tag === "img").length === 0) return;
        this.children(el, flow, state);
        return;
      }
    }
    if (href === "" || href === "#" || /^javascript:/i.test(href) || state.inLink) {
      this.children(el, flow, state);
      return;
    }
    const attrs: Record<string, unknown> = { url: this.resolve(href) };
    const title = el.attrs["title"]?.trim();
    if (title) attrs["title"] = title;
    const marks = state.marks.filter((m) => m.type !== "underline");
    this.children(el, flow, { ...state, inLink: true, marks: [...marks, { type: "link", attrs }] });
  }

  private resolve(url: string): string {
    if (!this.base || url.startsWith("#") || /^[a-z][a-z0-9+.-]*:/i.test(url)) return url;
    try {
      return new URL(url, this.base).href;
      // degradation: benign: a base that is itself relative leaves the address as written.
    } catch {
      return url;
    }
  }

  private image(el: HtmlElement): AnyNode | undefined {
    const alt = el.attrs["alt"];
    if (classesOf(el).some((c) => c === "emoji" || c === "wp-smiley") && alt) return { type: "text", value: alt };
    let src = (el.attrs["src"] ?? "").trim();
    // Pages that load pictures late keep the address elsewhere, behind a tiny placeholder.
    const late = el.attrs["data-src"] ?? el.attrs["data-original"] ?? el.attrs["data-lazy-src"];
    if (late && (src === "" || /^data:image\/(?:gif|svg)/i.test(src))) src = late.trim();
    if (src === "") src = (el.attrs["srcset"] ?? "").trim().split(/\s+/)[0] ?? "";
    if (src === "") return undefined;

    const style = inlineStyle(el);
    const size = (name: "width" | "height"): number | undefined => {
      const css = points(style.get(name));
      if (css !== undefined) return css / 0.75;
      const m = /^\s*([\d.]+)\s*(?:px)?\s*$/i.exec(el.attrs[name] ?? "");
      return m ? Number(m[1]) : undefined;
    };
    const width = size("width");
    const height = size("height");
    // A one pixel picture is a counter, not a picture.
    if (width !== undefined && height !== undefined && width <= 1 && height <= 1) return undefined;

    const image: AnyNode = { type: "image", url: this.resolve(src) };
    // Absent alt and empty alt differ: empty says "decoration", absent says nothing.
    if (alt !== undefined) image["alt"] = collapse(alt).trim();
    const title = el.attrs["title"]?.trim();
    if (title) image["title"] = title;
    if (width !== undefined && width >= 1) image["widthPx"] = Math.round(width);
    if (height !== undefined && height >= 1) image["heightPx"] = Math.round(height);
    return image;
  }

  private math(math: PageMath, flow: Flow): void {
    this.pendingIds = [];
    const node: AnyNode = { type: "inlineMath", value: math.tex };
    if (math.display) node["display"] = true;
    flow.piece(node, []);
  }

  private mathIn(el: HtmlElement): PageMath | undefined {
    if (el.tag === "math") return readMathml(el);
    if (!isMathWrapper(el)) return undefined;
    const classes = classesOf(el);
    const display = classes.some((c) => c === "katex-display" || c === "math-display" || c === "display") || el.attrs["display"] === "true" || el.attrs["display"] === "block";
    const found = descendants(el, (e) => e.tag === "math");
    if (found.length > 1) return undefined;
    if (found.length === 1) {
      const math = readMathml(found[0]!);
      return math ? { tex: math.tex, display: math.display || display } : undefined;
    }
    return classes.some((c) => /^(?:math-inline|math-display|inline|display)$/.test(c)) ? readTexText(textOf(el), display) : undefined;
  }

  // --- Block elements --------------------------------------------------------------

  private blockElement(el: HtmlElement, flow: Flow, state: State, style: Style): void {
    const tag = el.tag;
    flow.boundary();
    if (isPageBreak(style) || classesOf(el).includes("page-break")) {
      this.breakPage(flow);
      if (textOf(el).trim() === "") return;
    }
    if (flow.inline) {
      this.children(el, flow, state);
      flow.boundary();
      return;
    }
    const role = el.attrs["role"];
    const ariaLevel = role === "heading" ? Number(el.attrs["aria-level"] ?? 2) : 0;

    switch (tag) {
      case "h1": case "h2": case "h3": case "h4": case "h5": case "h6":
        this.heading(el, Number(el.attrs["data-level"] ?? tag[1]), flow, state);
        return;

      case "p":
        this.paragraph(el, flow, state, style);
        return;

      case "ul": case "ol":
        this.listElement(el, flow, state);
        return;

      case "li": {
        // An item with no list around it still shows as a bullet.
        const item = this.item(el, state);
        const last = flow.blocks[flow.blocks.length - 1];
        if (last && this.loose.has(last)) last.children!.push(item);
        else {
          const list = makeList(false, [item]);
          this.loose.add(list);
          flow.block(list);
        }
        return;
      }

      case "blockquote":
        flow.block({ type: "blockquote", children: this.blocksOf(el, { ...state, sectioned: true }) });
        return;

      case "pre": case "listing": case "xmp":
        flow.block(codeBlock(el, state.lang));
        return;

      case "hr":
        flow.block({ type: "thematicBreak" });
        return;

      case "table":
        flow.append(this.table(el, state));
        return;

      case "figure":
        flow.append(this.figure(el, state));
        return;

      case "details": {
        const summary = el.children.find((c): c is HtmlElement => isElement(c) && c.tag === "summary");
        if (summary) {
          this.used.add(summary);
          const titled = descendants(summary, (e) => /^h[1-6]$/.test(e.tag)).length > 0;
          // The line a reader clicks. It is bold here because nothing else says it is a title.
          if (titled) flow.append(this.blocksOf(summary, state));
          else {
            const text = this.phrasingOf(summary, { ...state, heading: true });
            if (text.length > 0) flow.block({ type: "paragraph", children: [{ type: "strong", children: text }] });
          }
        }
        flow.append(this.blocksOf(el, state));
        return;
      }

      case "dl":
        flow.append(this.descriptionList(el, state));
        return;

      default:
        break;
    }

    if (ariaLevel >= 1) { this.heading(el, ariaLevel, flow, state); return; }
    if (isContents(el)) {
      const node: AnyNode = { type: "tableOfContents" };
      if (el.attrs["data-marker"]) node["marker"] = el.attrs["data-marker"];
      flow.block(node);
      return;
    }
    const alert = alertOf(el);
    if (alert) { flow.block(this.admonition(el, alert, state)); return; }
    // An editor's copy of code: coloured spans in a monospaced box that keeps its line breaks.
    if (tag === "div" && state.preserve && isMonospace(style.get("font-family"))) {
      flow.block(codeBlock(el, state.lang));
      return;
    }
    const sectioned = state.sectioned || tag === "article" || tag === "section" || tag === "main" || tag === "dialog" || role === "main";
    const lang = languageOf(el) ?? state.lang;
    this.children(el, flow, { ...state, sectioned, ...(lang !== undefined ? { lang } : {}) });
    flow.boundary();
  }

  private breakPage(flow: Flow): void {
    if (flow.inline) flow.text(" ", []);
    else flow.block({ type: "pageBreak" });
  }

  blocksOf(el: HtmlElement, state: State): AnyNode[] {
    const flow = new Flow();
    this.children(el, flow, state);
    flow.flush();
    return flow.blocks;
  }

  private phrasingOf(el: HtmlElement, state: State, breaks = false): AnyNode[] {
    const flow = new Flow(true);
    this.children(el, flow, state);
    return flow.phrasing({ breaks });
  }

  private heading(el: HtmlElement, level: number, flow: Flow, state: State): void {
    const before = this.pendingIds;
    // Word numbers a heading with a marker of its own, which is not part of the heading's text.
    const label = descendants(el, (e) => /mso-list:\s*ignore/i.test(e.attrs["style"] ?? ""))[0];
    const children = this.phrasingOf(el, { ...state, heading: true, marks: state.marks.filter((m) => m.type === "link") });
    const inside = descendants(el, (e) => e.attrs["id"] !== undefined || e.attrs["name"] !== undefined).map((e) => e.attrs["id"] ?? e.attrs["name"]!);
    if (children.length === 0) return;
    const depth = Math.min(6, Math.max(1, level || 1));
    const node: AnyNode = { type: "heading", depth, resolvedLevel: Math.max(1, level || 1), children };
    const number = label ? collapse(textOf(label)).trim() : "";
    if (/[\p{L}\p{N}]/u.test(number)) node["numberLabel"] = number;
    this.evidence.set(node, { origin: "styleCascade", outlineLevel: depth - 1 });
    for (const id of [...before, ...inside]) if (!this.anchors.has(id)) this.anchors.set(id, node);
    this.pendingIds = [];
    flow.block(node);
  }

  private paragraph(el: HtmlElement, flow: Flow, state: State, style: Style): void {
    const classes = classesOf(el);
    const named = classes[0] ?? "";
    if (named === "MsoTitle" || (this.googleDocs && classes.includes("title"))) { this.heading(el, 1, flow, state); return; }
    if (/^MsoToc\d$/.test(named)) {
      const last = flow.blocks[flow.blocks.length - 1];
      if (last?.type !== "tableOfContents") flow.block({ type: "tableOfContents" });
      return;
    }
    if (/^Mso(?:Intense)?Quote/.test(named)) {
      const blocks = this.blocksOf(el, { ...state, marks: state.marks.filter((m) => m.type !== "emphasis") });
      const last = flow.blocks[flow.blocks.length - 1];
      if (blocks.length === 0) return;
      if (last && this.loose.has(last) && last.type === "blockquote") last.children!.push(...blocks);
      else {
        const quote: AnyNode = { type: "blockquote", children: blocks };
        this.loose.add(quote);
        flow.block(quote);
      }
      return;
    }
    if (this.wordListItem(el, named, flow, state, style)) return;

    // Word writes a code style as one paragraph per line. Its own styles are not code, even in
    // a document typed entirely in Courier.
    if (!/^Mso/.test(named) && isMonospace(classStyle(el, this.rules).get("font-family"))) {
      const line = codeLine(el);
      const last = flow.blocks[flow.blocks.length - 1];
      if (last && this.loose.has(last) && last.type === "code") last["value"] = `${last["value"] as string}\n${line}`;
      else if (line.trim() !== "") {
        const code: AnyNode = { type: "code", value: line };
        this.loose.add(code);
        flow.block(code);
      }
      return;
    }
    this.children(el, flow, state);
    flow.boundary();
  }

  // --- Lists -------------------------------------------------------------------------

  private listElement(el: HtmlElement, flow: Flow, state: State): void {
    const items = this.listItems(el, state);
    if (items.length === 0) return;
    const ordered = el.tag === "ol";
    const list = makeList(ordered, items);
    if (ordered) {
      const start = Number.parseInt(el.attrs["start"] ?? "", 10);
      const first = items[0]!["restartsAt"];
      if (Number.isFinite(start)) list["start"] = start;
      else if (typeof first === "number") list["start"] = first;
      delete items[0]!["restartsAt"];
      if (/^[aAiI]$/.test(el.attrs["type"] ?? "")) this.letteredLists = true;
    }

    // A Google Docs export writes each level as a list of its own, with the level in a class.
    const level = Number(/(?:^|\s)lst-kix_\w+-(\d+)/.exec(el.attrs["class"] ?? "")?.[1] ?? -1);
    const last = flow.blocks[flow.blocks.length - 1];
    if (level >= 0 && last && this.loose.has(last) && last.type === "list") {
      let parent: AnyNode | undefined;
      let at: AnyNode = last;
      for (let i = 0; i < level; i++) {
        parent = at.children![at.children!.length - 1]!;
        const inner = parent.children![parent.children!.length - 1];
        if (inner?.type !== "list") {
          parent.children!.push(list);
          return;
        }
        at = inner;
      }
      if (at["ordered"] === ordered) {
        at.children!.push(...items);
        return;
      }
      if (parent) { parent.children!.push(list); return; }
    }
    if (level >= 0) this.loose.add(list);
    flow.block(list);
  }

  private listItems(el: HtmlElement, state: State): AnyNode[] {
    const items: AnyNode[] = [];
    const attach = (blocks: AnyNode[]): void => {
      const last = items[items.length - 1];
      if (blocks.length === 0) return;
      if (last) for (const b of blocks) last.children!.push(b);
      else items.push({ type: "listItem", spread: false, children: blocks });
    };
    for (const child of el.children) {
      if (isText(child)) {
        if (child.text.trim() !== "") attach([{ type: "paragraph", children: [{ type: "text", value: collapse(child.text).trim() }] }]);
        continue;
      }
      if (child.tag === CONDITIONAL) continue;
      if (child.tag === "li") {
        if (this.isHidden(child, inlineStyle(child))) continue;
        items.push(this.item(child, state));
        continue;
      }
      if ((child.tag === "ul" || child.tag === "ol") && items.length === 0) {
        // Indented further than its list with nothing above it: these are simply the items.
        items.push(...this.listItems(child, state));
        continue;
      }
      if (child.tag !== "ul" && child.tag !== "ol" && child.children.some((c) => isElement(c) && c.tag === "li")) {
        items.push(...this.listItems(child, state));
        continue;
      }
      const flow = new Flow();
      this.node(child, flow, state);
      flow.flush();
      attach(flow.blocks);
    }
    return items;
  }

  private item(el: HtmlElement, state: State): AnyNode {
    const item: AnyNode = { type: "listItem", spread: false };
    const box = leadingCheckbox(el);
    if (box) {
      this.used.add(box);
      item["checked"] = box.attrs["checked"] !== undefined;
    } else if (el.attrs["role"] === "checkbox") {
      // Google Docs draws the box as a picture and says its state here.
      item["checked"] = el.attrs["aria-checked"] === "true";
      const drawn = descendants(el, (e) => e.tag === "img")[0];
      if (drawn) this.used.add(drawn);
    }
    const value = Number.parseInt(el.attrs["value"] ?? "", 10);
    if (Number.isFinite(value)) item["restartsAt"] = value;
    if (el.attrs["id"]) this.pendingIds.push(el.attrs["id"]);
    const style: Style = new Map([...classStyle(el, this.rules), ...inlineStyle(el)]);
    item.children = this.blocksOf(el, { ...this.styled(el, style, state), sectioned: true });
    if (item.children.filter((c) => c.type === "paragraph").length > 1) item["spread"] = true;
    return item;
  }

  /**
   * Word does not write lists as lists. It writes paragraphs, each with its marker typed out in
   * a span marked `mso-list:Ignore`, or in the filtered export just set in 7 point type.
   */
  private wordListItem(el: HtmlElement, named: string, flow: Flow, state: State, style: Style): boolean {
    const listed = /level(\d+)/i.exec(style.get("mso-list") ?? "");
    const styledList = /^MsoList(?:Paragraph|Bullet|Number)(\d?)/.exec(named);
    if (!listed && !styledList) return false;
    const ignored = descendants(el, (e) => /mso-list:\s*ignore/i.test(e.attrs["style"] ?? ""))[0];
    const marked = ignored ? [ignored] : fillerMarker(el);
    const lists = flow.wordLists;
    if (!marked) {
      // No marker: a second paragraph of the item above.
      const item = lists[lists.length - 1]?.list.children!.slice(-1)[0];
      if (!item) return false;
      const more = this.blocksOf(el, state);
      if (more.length > 0) { item.children!.push(...more); item["spread"] = true; }
      return true;
    }
    for (const node of marked) this.used.add(node);
    const marker = collapse(marked.map(textOf).join("")).trim();
    const number = /^\(?(\d+)[.)]?$/.exec(marker);
    const lettered = !number && /^\(?(?:[a-z]{1,2}|[ivxlcdm]+|[\d.]*\d)[.)]$|^\d+(?:\.\d+)+$/i.test(marker);
    if (lettered) this.letteredLists = true;
    const ordered = number !== null || lettered;

    const margin = points(style.get("margin-left")) ?? points(style.get("margin")?.split(/\s+/)[3]);
    const level = Math.max(Number(listed?.[1] ?? 1), Number(styledList?.[1] || 1));
    const indent = (margin ?? level * 36) + level;

    const children = this.blocksOf(el, state);
    const item: AnyNode = { type: "listItem", spread: false, children };
    while (lists.length > 0 && lists[lists.length - 1]!.indent > indent + 2) lists.pop();
    let top = lists[lists.length - 1];
    const n = number ? Number(number[1]) : undefined;
    if (top && Math.abs(top.indent - indent) <= 2) {
      if (top.list["ordered"] === ordered && (n === undefined || n === top.next)) {
        top.list.children!.push(item);
        top.next++;
        return true;
      }
      lists.pop();
      top = lists[lists.length - 1];
    }
    const list = makeList(ordered, [item]);
    if (n !== undefined && n !== 1) list["start"] = n;
    if (top) top.list.children!.slice(-1)[0]!.children!.push(list);
    else flow.block(list);
    // `block` clears the open lists, so the new one is recorded after it.
    flow.wordLists = [...lists, { list, indent, next: (n ?? 1) + 1 }];
    return true;
  }

  // --- Other structures -----------------------------------------------------------------

  private note(el: HtmlElement, note: { identifier: string; endnote: boolean }, state: State): void {
    if (this.used.has(el)) return;
    this.used.add(el);
    const children = this.blocksOf(el, { ...state, marks: [], note: true, sectioned: true });
    this.noteBlocks.push({
      type: "footnoteDefinition", identifier: note.identifier, label: note.identifier,
      kind: note.endnote ? "endnote" : "footnote",
      children: children.length > 0 ? children : [{ type: "paragraph", children: [] }],
    });
  }

  private figure(el: HtmlElement, state: State): AnyNode[] {
    const captionEl = descendants(el, (e) => e.tag === "figcaption")[0];
    if (captionEl) this.used.add(captionEl);
    const content = this.blocksOf(el, { ...state, sectioned: true });
    const text = captionEl ? this.phrasingOf(captionEl, state, true) : [];
    // A frame around code or a quotation adds nothing when it says nothing.
    if (text.length === 0 && !content.some((b) => b.type === "paragraph")) return content;
    if (text.length === 0) return content.length === 0 ? [] : [{ type: "figure", children: content }];
    const kind = content.some((b) => b.type === "table") ? "table" : content.some((b) => b.type === "code") ? "listing" : "figure";
    const caption: AnyNode = { type: "caption", for: kind, children: text };
    const first = el.children.find((c) => isElement(c) && c.tag !== CONDITIONAL);
    return [{ type: "figure", children: first === captionEl ? [caption, ...content] : [...content, caption] }];
  }

  private descriptionList(el: HtmlElement, state: State): AnyNode[] {
    const children: AnyNode[] = [];
    const stray = new Flow();
    const read = (parent: HtmlElement): void => {
      for (const c of parent.children) {
        if (!isElement(c)) continue;
        if (c.tag === "dt") {
          const text = this.phrasingOf(c, state);
          if (text.length > 0) children.push({ type: "descriptionTerm", children: text });
        } else if (c.tag === "dd") {
          const blocks = this.blocksOf(c, state);
          if (blocks.length > 0) children.push({ type: "descriptionDetails", children: blocks });
        } else if (c.tag === "div") read(c);
        else this.node(c, stray, state);
      }
    };
    read(el);
    stray.flush();
    return children.length > 0 ? [{ type: "descriptionList", children }, ...stray.blocks] : stray.blocks;
  }

  private admonition(el: HtmlElement, kind: string, state: State): AnyNode {
    const titleEl = descendants(el, (e) => classesOf(e).some((c) => /^(?:admonition-title|markdown-alert-title|admonition-heading)$/.test(c) || /^admonitionHeading/.test(c)))[0];
    let title = "";
    if (titleEl) {
      this.used.add(titleEl);
      title = collapse(textOf(titleEl)).trim();
    }
    const known = ALERT_KINDS.get(kind);
    const node: AnyNode = { type: "admonition", kind: known ?? "custom", children: this.blocksOf(el, { ...state, sectioned: true }) };
    if (!known) node["customKind"] = kind;
    if (title !== "" && title.toLowerCase() !== kind && title.toLowerCase() !== known) node["title"] = title;
    return node;
  }

  /**
   * Tables. Spans are read as written, because HTML is the one format that states them and is
   * the reference the Word and PDF paths are compared with (`docs/CORPUS.md` section 2.5).
   */
  private table(el: HtmlElement, state: State): AnyNode[] {
    const head: HtmlElement[] = [];
    const body: HtmlElement[] = [];
    const foot: HtmlElement[] = [];
    let captionEl: HtmlElement | undefined;
    const gather = (parent: HtmlElement, into: HtmlElement[]): void => {
      for (const c of parent.children) {
        if (!isElement(c)) continue;
        if (c.tag === "tr") { if (!this.isHidden(c, inlineStyle(c))) into.push(c); }
        else if (c.tag === "thead") gather(c, head);
        else if (c.tag === "tbody") gather(c, body);
        else if (c.tag === "tfoot") gather(c, foot);
        else if (c.tag === "caption") captionEl ??= c;
      }
    };
    gather(el, body);

    const cellsOf = (tr: HtmlElement): HtmlElement[] => tr.children.filter((c): c is HtmlElement => isElement(c) && (c.tag === "td" || c.tag === "th") && !isGutter(c));
    // Word ends a table of uneven rows with one of height 0 that only sets the column widths.
    const rowEls = [...head, ...body, ...foot].filter((tr) => cellsOf(tr).length > 0 && tr.attrs["height"] !== "0");

    // A table used to place things, or a frame around one listing, is not a table to a reader.
    const role = el.attrs["role"];
    const only = rowEls.length === 1 ? cellsOf(rowEls[0]!) : [];
    if (role === "presentation" || role === "none" || (only.length === 1 && descendants(only[0]!, (e) => e.tag === "pre").length > 0)) {
      return rowEls.flatMap((tr) => cellsOf(tr).flatMap((c) => this.blocksOf(c, state)));
    }

    const rows: AnyNode[] = [];
    const placed: { cell: AnyNode; column: number; align: string | undefined; header: boolean; span: number }[] = [];
    /** For each column, the row a span from above still reaches. */
    const busy: number[] = [];
    let headerRows = 0;
    let width = 0;
    let area = 0;
    for (const [r, tr] of rowEls.entries()) {
      const cells: AnyNode[] = [];
      let column = 0;
      let allHeader = true;
      const trStyle = inlineStyle(tr);
      for (const c of cellsOf(tr)) {
        while ((busy[column] ?? 0) > r) column++;
        const isHeader = c.tag === "th";
        if (!isHeader) allHeader = false;
        // A span past the last row does not exist; `0` means "to the end".
        const spanned = Math.min(MAX_ROWSPAN, whole(c.attrs["rowspan"], 1)) || MAX_ROWSPAN;
        const rowSpan = Math.min(spanned, rowEls.length - r);
        const colSpan = Math.max(1, Math.min(MAX_COLSPAN, whole(c.attrs["colspan"], 1)));
        const style: Style = new Map([...classStyle(c, this.rules), ...inlineStyle(c)]);
        const inner = this.styled(c, style, { ...state, heading: isHeader || head.includes(tr), sectioned: true });
        const cell = tableCell([], { rowSpan, colSpan, isHeader });
        cell.children = this.blocksOf(c, inner);
        cells.push(cell);
        placed.push({ cell, column, align: alignmentOf(c, style, tr, trStyle), header: isHeader, span: colSpan });
        for (let i = 0; i < colSpan; i++) busy[column + i] = r + rowSpan;
        column += colSpan;
        width = Math.max(width, column);
      }
      area += width;
      if (area > MAX_CELLS) { this.clamped = true; break; }
      rows.push({ type: "tableRow", children: cells });
      if (headerRows === r && (r < head.length || allHeader)) headerRows = r + 1;
    }
    if (rows.length === 0) return [];
    if (this.clamped) rows.forEach((row, r) => row.children!.forEach((c) => { c["rowSpan"] = Math.min(c["rowSpan"] as number, rows.length - r); }));

    if (width > WORD_COLUMNS) {
      const used = placed.reduce((n, p) => Math.max(n, p.column + 1), 1);
      for (const p of placed) p.cell["colSpan"] = Math.min(p.span, Math.max(1, used - p.column));
      width = used;
    }
    // When every row is made of `<th>`, only the first can be the heading of the others.
    const table: AnyNode = { type: "table", children: rows };
    if (headerRows > 0) table["headerRowCount"] = headerRows === rows.length && rows.length > 1 && head.length === 0 ? 1 : headerRows;
    else if (rows.length > 1 && allBold(rows[0]!) && !allBold(rows[1]!)) {
      // Google Docs has no header rows to state, so its users draw them.
      table["headerRowCount"] = 1;
      for (const cell of rows[0]!.children!) for (const p of cell.children!) p.children = p.children!.flatMap((c) => (c.type === "strong" ? c.children! : [c]));
    }
    const align = columnAlignment(placed, width);
    if (align) table["align"] = align;

    const text = captionEl ? this.phrasingOf(captionEl, state, true) : [];
    return text.length > 0 ? [{ type: "figure", children: [{ type: "caption", for: "table", children: text }, table] }] : [table];
  }
}

const DELETION = mark("deletion");
const INSERTION = mark("insertion");

// --- Helpers that need no state ---------------------------------------------------------

const makeList = (ordered: boolean, children: AnyNode[]): AnyNode => ({ type: "list", ordered, spread: children.some((c) => c["spread"] === true), children });

const whole = (value: string | undefined, fallback: number): number => {
  const n = Number.parseInt(value ?? "", 10);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
};

/** Skips what Word shows in place of an equation: everything up to the matching end mark. */
function afterFallback(nodes: HtmlNode[], at: number): number {
  const data = (i: number): string => {
    const n = nodes[i];
    return n && isElement(n) && n.tag === CONDITIONAL ? n.attrs["data"]! : "";
  };
  if (!/^\[if !msEquation/i.test(data(at + 1))) return at;
  let depth = 0;
  for (let i = at + 1; i < nodes.length; i++) {
    if (/^\[endif/i.test(data(i))) { if (--depth === 0) return i; }
    else if (/^\[if !/i.test(data(i))) depth++;
  }
  return at;
}

const isPageBreak = (style: Style): boolean =>
  /^(?:always|page|left|right)$/i.test(style.get("page-break-before") ?? "") ||
  /^(?:always|page|left|right)$/i.test(style.get("page-break-after") ?? "") ||
  /^(?:always|page|left|right)$/i.test(style.get("break-before") ?? "") ||
  /^(?:always|page|left|right)$/i.test(style.get("break-after") ?? "");

/** Our own table of contents, and Pandoc's. Both are rebuilt from the headings on the way out. */
const isContents = (el: HtmlElement): boolean => el.tag === "nav" && (classesOf(el).includes("toc") || el.attrs["id"] === "TOC" || el.attrs["role"] === "doc-toc");

/** Line numbers beside a listing. */
const isGutter = (el: HtmlElement): boolean => classesOf(el).some((c) => /^(?:gutter|rouge-gutter|lineno|linenos|line-numbers|blob-num)$/.test(c));

function alertOf(el: HtmlElement): string | undefined {
  const classes = classesOf(el);
  const github = classes.map((c) => /^markdown-alert-(\w+)$/.exec(c)?.[1]).find((k) => k !== undefined && k !== "title");
  if (github) return github;
  if (!classes.includes("admonition") && !classes.includes("theme-admonition")) return undefined;
  for (const c of classes) {
    const kind = /^(?:theme-)?admonition-([\w-]+)$/.exec(c)?.[1];
    if (kind) return kind;
  }
  return classes.find((c) => ALERT_KINDS.has(c)) ?? classes.find((c) => c !== "admonition" && c !== "theme-admonition") ?? "note";
}

function languageOf(el: HtmlElement): string | undefined {
  const named = el.attrs["data-lang"] ?? el.attrs["data-language"];
  if (named && /^[\w+#.-]+$/.test(named)) return named;
  const m = /(?:^|\s)(?:language-|lang-|highlight-source-|sourceCode\s+|brush:\s*)([\w+#.-]+)/i.exec(el.attrs["class"] ?? "");
  return m?.[1] ?? (classesOf(el).includes("mermaid") ? "mermaid" : undefined);
}

function codeBlock(el: HtmlElement, inherited: string | undefined): AnyNode {
  const inner = descendants(el, (e) => e.tag === "code")[0];
  const lang = (inner && languageOf(inner)) ?? languageOf(el) ?? inherited;
  const node: AnyNode = { type: "code", value: linesOf(el).replace(/\n$/, "") };
  if (lang && !/^(?:none|plain|text|plaintext)$/i.test(lang)) node["lang"] = lang;
  return node;
}

/** The text of a listing, where `<br>` and block edges are line ends and nothing else is touched. */
function linesOf(el: HtmlElement): string {
  const parts: string[] = [];
  let atLineStart = true;
  const put = (s: string): void => {
    if (s === "") return;
    parts.push(s);
    atLineStart = s.endsWith("\n");
  };
  const walk = (e: HtmlElement): void => {
    for (const c of e.children) {
      if (isText(c)) put(c.text.replace(/\u00a0/g, " "));
      else if (c.tag === "br") put("\n");
      else if (CONTROLS.has(c.tag) || c.tag === "style" || c.tag === "script" || isGutter(c) || c.attrs["aria-hidden"] === "true") continue;
      else if (BLOCKS.has(c.tag)) {
        if (!atLineStart) put("\n");
        const before = parts.length;
        walk(c);
        // An empty line in an editor is an empty `<div>`.
        if (!atLineStart || parts.length === before) put("\n");
      } else walk(c);
    }
  };
  walk(el);
  return parts.join("");
}

/** One paragraph of a Word code style: line ends in the file are wrapping, spaces are real. */
const codeLine = (el: HtmlElement): string => linesOf(el).replace(/[ \t]*\r?\n[ \t]*/g, " ").replace(/\s+$/, "");

/** Word's filtered export has no `mso-` styles: only 7 point padding shows where a marker ends. */
function fillerMarker(el: HtmlElement): HtmlNode[] | undefined {
  const isPadding = (e: HtmlElement): boolean => /font:\s*7\.0pt/i.test(e.attrs["style"] ?? "");
  const nodes = el.children.filter((c) => isElement(c) ? c.tag !== CONDITIONAL : c.text.trim() !== "");
  const [first, second] = nodes;
  if (first && isElement(first)) return isPadding(first) || descendants(first, isPadding).length > 0 ? [first] : undefined;
  return first && second && isElement(second) && isPadding(second) ? [first, second] : undefined;
}

function leadingCheckbox(li: HtmlElement): HtmlElement | undefined {
  let at: HtmlElement | undefined = li;
  for (let i = 0; i < 6 && at; i++) {
    const first: HtmlNode | undefined = at.children.find((c) => isElement(c) || c.text.trim() !== "");
    if (!first || !isElement(first)) return undefined;
    if (first.tag === "input") return first.attrs["type"]?.toLowerCase() === "checkbox" ? first : undefined;
    at = first;
  }
  return undefined;
}

function alignmentOf(cell: HtmlElement, style: Style, row: HtmlElement, rowStyle: Style): string | undefined {
  const own = style.get("text-align") ?? cell.attrs["align"];
  if (own) return own.toLowerCase();
  // Word and Google Docs align the paragraph inside the cell.
  const inner = cell.children.filter(isElement).filter((c) => c.tag === "p" || c.tag === "div" || c.tag === "center");
  const stated = inner.map((p) => (p.tag === "center" ? "center" : inlineStyle(p).get("text-align") ?? p.attrs["align"]));
  if (stated.length > 0 && stated.every((s) => s === stated[0]) && stated[0]) return stated[0].toLowerCase();
  return (rowStyle.get("text-align") ?? row.attrs["align"])?.toLowerCase();
}

/** True when every filled cell of a row is one line set entirely in bold. */
function allBold(row: AnyNode): boolean {
  const filled = row.children!.filter((c) => c.children!.length > 0);
  return filled.length > 0 && filled.every((c) => c.children!.length === 1 && c.children![0]!.type === "paragraph" && c.children![0]!.children!.every((n) => n.type === "strong"));
}

/** A column is aligned when every filled cell of its body says the same. */
function columnAlignment(placed: { cell: AnyNode; column: number; align: string | undefined; header: boolean; span: number }[], width: number): (string | null)[] | undefined {
  const known = (a: string | undefined): string | null => (a === "end" ? "right" : a === "start" ? "left" : a === "left" || a === "right" || a === "center" ? a : null);
  const body = new Map<number, Set<string | null>>();
  const head = new Map<number, Set<string | null>>();
  for (const p of placed) {
    if (p.span > 1 || p.cell.children!.length === 0) continue;
    const into = p.header ? head : body;
    const seen = into.get(p.column) ?? new Set();
    into.set(p.column, seen.add(known(p.align)));
  }
  const out: (string | null)[] = [];
  for (let c = 0; c < width; c++) {
    const seen = body.get(c) ?? head.get(c);
    out.push(seen?.size === 1 ? [...seen][0]! : null);
  }
  return out.some((a) => a !== null) ? out : undefined;
}
