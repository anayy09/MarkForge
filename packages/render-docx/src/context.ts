/** What every part of the writer shares while one document is written. */
import {
  DiagnosticCode,
  createSlugger,
  textContent,
  type AnyNode,
  type DiagnosticBag,
  type DiagnosticCodeValue,
  type MarkForgeDocument,
} from "@markforge/ir";
import type { DocumentEquations } from "@markforge/math";
import { attr, boolVal, childNamed, childrenNamed, encodeEntities, firstByPath, val, type XmlElement } from "@markforge/ooxml";
import { lookStyles, styleXml, type StyleDefinition } from "./looks.js";
import { NumberingTable } from "./numbering.js";
import { fragment, type DocxPackage, type Relationships } from "./package-parts.js";
import { PANDOC_STYLES, resolveStyle, type AvailableStyle } from "./styles.js";

export interface Heading {
  level: number;
  text: string;
  slug: string;
  bookmark: string;
}

/** The page's text area, in twentieths of a point. */
export interface TextArea {
  width: number;
  height: number;
}

export interface RenderContext {
  doc: MarkForgeDocument;
  pkg: DocxPackage;
  diagnostics: DiagnosticBag;
  revisionMode: "clean" | "showInsertions" | "showAll";
  area: TextArea;
  styles: StyleBook;
  numbering: NumberingTable;
  /** Relationships of the part being written: a link in a footnote belongs to the footnotes. */
  rels: Relationships;
  headings: Map<AnyNode, Heading>;
  /** `#fragment` to bookmark name. */
  anchors: Map<string, string>;
  notes: Notes;
  /** Resource id to the picture's place in the package, so one used twice is stored once. */
  media: Map<string, string>;
  nextDrawing: number;
  nextRevision: number;
  nextCode: number;
  bookmarks: Bookmarks;
  equations: DocumentEquations<AnyNode>;
  counts: { equations: number; equationsAsText: number; comments: number; controlCharacters: number };
}

/** Reports a change, pointing at the place in the source when it is known. */
export function report(
  ctx: RenderContext,
  node: AnyNode | undefined,
  code: DiagnosticCodeValue,
  message: string,
  severity: "degraded" | "info" = "degraded",
): void {
  const id = typeof node?.id === "string" ? node.id : undefined;
  const locator = id === undefined ? undefined : ctx.doc.provenance?.[id]?.locator;
  const extra = { ...(id === undefined ? {} : { nodeId: id }), ...(locator === undefined ? {} : { locator }) };
  if (severity === "info") ctx.diagnostics.info(code, message, extra);
  else ctx.diagnostics.degraded(code, node?.type ?? "document", message, extra);
}

/** Bookmark names and ids. Word allows 40 characters: letters, digits and underscores. */
export class Bookmarks {
  private next = 1;
  private readonly used = new Set<string>();

  name(wanted: string): string {
    let base = wanted.replace(/[^\p{L}\p{N}_]/gu, "_");
    // A leading underscore hides a bookmark; a leading digit is not allowed.
    if (!/^[\p{L}_]/u.test(base)) base = `s_${base}`;
    base = [...base].slice(0, 36).join("");
    let name = base;
    for (let n = 1; this.used.has(name.toLowerCase()); n += 1) name = `${base}_${n}`;
    this.used.add(name.toLowerCase());
    return name;
  }

  around(name: string, inner: string): string {
    const id = this.next++;
    return `<w:bookmarkStart w:id="${id}" w:name="${name}"/>${inner}<w:bookmarkEnd w:id="${id}"/>`;
  }
}

export interface Note {
  node: AnyNode;
  kind: "footnote" | "endnote";
  /** Id in its part, and the number Word will print. */
  id: number;
  number: number;
  /** Set when it is cited more than once. */
  bookmark?: string;
}

/** Which notes there are, and which have been cited so far. */
export interface Notes {
  definitions: Map<string, AnyNode>;
  citations: Map<string, number>;
  cited: Map<string, Note>;
  /** Cited only inside another note, and written there. */
  mentioned: Set<string>;
  firstId: { footnote: number; endnote: number };
  /** Notes being written inside another note, innermost last. */
  open: string[];
}

/**
 * The styles of the document being written.
 *
 * Reads what the style sheet offers, says which style a role gets, and adds a missing one from
 * the look. An added style builds on the template's own, so it keeps the template's font.
 */
export class StyleBook {
  private readonly available: AvailableStyle[] = [];
  private readonly elements = new Map<string, XmlElement>();
  private readonly chosen = new Map<string, string | undefined>();
  private readonly defaults: Map<string, StyleDefinition>;
  private readonly added: string[] = [];

  constructor(
    private readonly root: XmlElement,
    private readonly options: {
      look: Parameters<typeof lookStyles>[0];
      styleMap: Record<string, string>;
      onMissing: "warn" | "error" | "synthesize";
      diagnostics: DiagnosticBag;
      fromTemplate: boolean;
    },
  ) {
    this.defaults = lookStyles(options.look);
    this.available = availableStyles(root);
    for (const el of childrenNamed(root, "style")) this.elements.set(attr(el, "styleId") ?? "", el);
  }

  /** The style id for a role, or nothing when there is none and none may be added. */
  id(role: string): string | undefined {
    if (this.chosen.has(role)) return this.chosen.get(role);
    const id = this.resolve(role);
    this.chosen.set(role, id);
    return id;
  }

  private resolve(role: string): string | undefined {
    const { diagnostics, onMissing, styleMap } = this.options;
    let found = resolveStyle(role, styleMap, this.available);
    if (found.styleId === undefined && styleMap[role] !== undefined) {
      if (onMissing === "error") throw new Error(missingStyle(role, found.wanted));
      diagnostics.degraded(
        DiagnosticCode.RENDER_STYLE_MISSING, role,
        `The style "${styleMap[role]}" you chose for "${role}" is not in the style document, so the usual one is used. Check the name in Word's Styles list.`,
      );
      found = resolveStyle(role, {}, this.available);
    }
    if (found.styleId !== undefined) return found.styleId;

    // Roles with no Pandoc name are ours, so no template can be expected to have them.
    const ours = !(role in PANDOC_STYLES);
    if (onMissing === "error" && !ours) throw new Error(missingStyle(role, found.wanted));
    if (onMissing === "warn" && !ours) {
      diagnostics.degraded(
        DiagnosticCode.RENDER_STYLE_MISSING, role,
        `The style document has no style called "${found.wanted}", so that text has no style of its own. Add the style, or name another one for "${role}".`,
      );
      return undefined;
    }
    const def = this.defaults.get(role);
    if (!def) return undefined;
    return this.add(role, def);
  }

  private add(role: string, def: StyleDefinition): string {
    let id = def.id;
    for (let n = 1; this.elements.has(id); n += 1) id = `${def.id}${n}`;
    // Reserved before the styles it builds on are looked up, which may lead back here.
    this.chosen.set(role, id);
    const level = /^heading:(\d)$/.exec(role);
    const shallower = level ? this.nearestHeading(Number(level[1])) : undefined;
    // The title of a contents list looks like the template's own headings, and is not one of them.
    const isContents = role === "tocHeading" && this.nearestHeading(2) !== undefined;
    const own: StyleDefinition =
      isContents
        ? { ...def, basedOn: "heading:1", pPr: `<w:keepNext/><w:numPr><w:numId w:val="0"/></w:numPr><w:outlineLvl w:val="9"/>`, rPr: "" }
      : shallower === undefined
        ? def
        // A Heading 4 for a template that stops at 3 looks like its Heading 3, not like ours.
        : { ...def, basedOn: shallower, pPr: `<w:outlineLvl w:val="${Number(level![1]) - 1}"/>`, rPr: "" };
    const idForRole = (wanted: string): string | undefined => (wanted === "normal" ? this.defaultParagraph() : this.id(wanted));
    const [el] = fragment(styleXml(own, idForRole, { id, withType: false }));
    this.root.children.push(el!);
    this.elements.set(id, el!);
    this.available.push({ styleId: id, name: def.name, kind: def.kind });
    this.added.push(def.name);
    return id;
  }

  /** Says, once, which styles a template did not have. */
  reportAdded(): void {
    if (!this.options.fromTemplate || this.added.length === 0) return;
    this.options.diagnostics.info(
      DiagnosticCode.RENDER_STYLE_SYNTHESIZED,
      `The style document does not say how some things look, so these styles were added to match its text: ${[...new Set(this.added)].sort().join(", ")}.`,
    );
  }

  private nearestHeading(level: number): string | undefined {
    for (let n = level - 1; n >= 1; n -= 1) {
      if (resolveStyle(`heading:${n}`, this.options.styleMap, this.available).styleId !== undefined) return `heading:${n}`;
    }
    return undefined;
  }

  private defaultParagraph(): string | undefined {
    for (const [id, el] of this.elements) {
      if (attr(el, "type") === "paragraph" && /^(1|true|on)$/.test(attr(el, "default") ?? "")) return id;
    }
    return resolveStyle("normal", {}, this.available).styleId;
  }

  /** Looks a property up the chain of styles a style is based on. */
  private inherited<T>(id: string | undefined, read: (style: XmlElement) => T | undefined): T | undefined {
    const seen = new Set<string>();
    for (let at = id; at !== undefined && !seen.has(at); ) {
      seen.add(at);
      const el = this.elements.get(at);
      if (!el) return undefined;
      const value = read(el);
      if (value !== undefined) return value;
      at = val(childNamed(el, "basedOn"));
    }
    return undefined;
  }

  /** The left indent a style gives its paragraphs. */
  indent(id: string | undefined): number {
    const left = this.inherited(id, (style) => {
      const ind = paragraphProperty(style, "ind");
      return ind ? (attr(ind, "left") ?? attr(ind, "start")) : undefined;
    });
    return Number.parseInt(left ?? "0", 10) || 0;
  }

  /** The space a style leaves below a paragraph. */
  spaceAfter(id: string | undefined): number {
    const after = this.inherited(id, (style) => {
      const spacing = paragraphProperty(style, "spacing");
      return spacing ? attr(spacing, "after") : undefined;
    });
    return Number.parseInt(after ?? "0", 10) || 0;
  }

  /** Whether a style closes the gap between two paragraphs that both use it. */
  closesGaps(id: string | undefined): boolean {
    return this.inherited(id, (style) => {
      const el = paragraphProperty(style, "contextualSpacing");
      return el ? boolVal(el) : undefined;
    }) === true;
  }

  /** The line a quotation style draws beside its text. */
  bar(id: string | undefined): { style: string; size: string; space: number; color: string } | undefined {
    const left = this.inherited(id, (style) => {
      const borders = paragraphProperty(style, "pBdr");
      return borders ? childNamed(borders, "left") : undefined;
    });
    const style = val(left);
    if (!left || style === undefined || style === "none" || style === "nil") return undefined;
    // Copied into markup of our own, so escaped: a template may write anything here.
    const plain = (name: string, fallback: string): string => encodeEntities(attr(left, name) ?? fallback);
    return { style: encodeEntities(style), size: plain("sz", "4"), space: Number(attr(left, "space") ?? "0") || 0, color: plain("color", "auto") };
  }

  /** Whether the style puts a number before its paragraphs. */
  isNumbered(id: string | undefined): boolean {
    const numId = this.inherited(id, (style) => {
      const numbering = paragraphProperty(style, "numPr");
      return numbering ? val(childNamed(numbering, "numId")) : undefined;
    });
    return numId !== undefined && numId !== "0";
  }

  /** Whether the user named a style for this role. */
  isMapped(role: string): boolean {
    return this.options.styleMap[role] !== undefined;
  }

  /** Whether a table style already makes its heading row look like one. */
  marksHeaderRow(id: string | undefined): boolean {
    return this.inherited(id, (style) => childrenNamed(style, "tblStylePr").find((p) => attr(p, "type") === "firstRow")) !== undefined;
  }

  color(id: string | undefined): string | undefined {
    return this.inherited(id, (style) => {
      const rPr = childNamed(style, "rPr");
      const color = rPr ? val(childNamed(rPr, "color")) : undefined;
      return color === undefined ? undefined : encodeEntities(color);
    });
  }

  /** Text size in points, and the font where one is named rather than left to the theme. */
  text(id: string | undefined): { points: number; font: string | undefined } {
    const defaults = firstByPath(this.root, "docDefaults", "rPrDefault");
    const read = (name: string, of: (el: XmlElement) => string | undefined): string | undefined => {
      const from = (style: XmlElement): string | undefined => {
        const rPr = childNamed(style, "rPr");
        const el = rPr ? childNamed(rPr, name) : undefined;
        return el ? of(el) : undefined;
      };
      return this.inherited(id, from) ?? (defaults ? from(defaults) : undefined);
    };
    return { points: (Number(read("sz", val)) || 20) / 2, font: read("rFonts", (el) => attr(el, "ascii")) };
  }
}

const paragraphProperty = (style: XmlElement, name: string): XmlElement | undefined => {
  const pPr = childNamed(style, "pPr");
  return pPr ? childNamed(pPr, name) : undefined;
};

const missingStyle = (role: string, wanted: string): string =>
  `render-docx: the reference document defines no style for role "${role}" (looked for "${wanted}"). ` +
  `Set docx.styleMap["${role}"] to a style the document actually defines, or use onMissingStyle: "synthesize".`;

export function availableStyles(root: XmlElement | undefined): AvailableStyle[] {
  return (root ? childrenNamed(root, "style") : []).flatMap((style) => {
    const styleId = attr(style, "styleId");
    if (!styleId) return [];
    const kind = attr(style, "type");
    return [{ styleId, name: val(childNamed(style, "name")) ?? styleId, ...(kind === undefined ? {} : { kind }) }];
  });
}

/** Names a bookmark for every heading, spelled so `[see](#that-heading)` finds it. */
export function indexHeadings(headings: readonly AnyNode[], ctx: Pick<RenderContext, "bookmarks" | "headings" | "anchors">): void {
  const slug = createSlugger();
  for (const node of headings) {
    const text = textContent(node).replace(/\s+/g, " ").trim();
    const heading = { level: headingLevel(node), text, slug: slug(textContent(node)), bookmark: "" };
    heading.bookmark = ctx.bookmarks.name(heading.slug);
    ctx.headings.set(node, heading);
    ctx.anchors.set(heading.slug, heading.bookmark);
    // Emoji can carry an invisible character that GitHub keeps in the address and people leave out.
    const visible = heading.slug.replace(/[\uFE00-\uFE0F]/g, "");
    if (!ctx.anchors.has(visible)) ctx.anchors.set(visible, heading.bookmark);
  }
}

/** Word has nine heading levels. */
export const headingLevel = (node: AnyNode): number => {
  const level = typeof node["resolvedLevel"] === "number" ? node["resolvedLevel"] : Number(node["depth"] ?? 1);
  return Math.min(9, Math.max(1, Math.trunc(level) || 1));
};

