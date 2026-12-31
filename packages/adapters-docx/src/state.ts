/** What a parse carries around: the package, the side tables, and the notes for the reader. */
import {
  DiagnosticCode,
  base64,
  contentHashOfBytes,
  type AnyNode,
  type DiagnosticBag,
  type DiagnosticCodeValue,
  type Resource,
  type StyleEvidence,
} from "@markforge/ir";
import {
  ListCounter,
  OpcPackage,
  Part,
  attr,
  childElements,
  childNamed,
  childrenNamed,
  descendantsNamed,
  parseRelationships,
  resolveTarget,
  val,
  type CascadeInput,
  type ParsedNumbering,
  type Relationship,
  type XmlElement,
} from "@markforge/ooxml";
import type { OpenField } from "./fields.js";

export interface CommentRecord {
  body: AnyNode;
  author?: string;
  date?: string;
  locator: string;
}

interface Tally {
  code: DiagnosticCodeValue;
  lossy: boolean;
  construct: string;
  count: number;
  message: (n: number) => string;
}

/** A character style's own properties, kept as markup because marks need `w:vertAlign` too. */
interface CharacterStyle {
  name: string;
  rPr: XmlElement | undefined;
  basedOn: string | undefined;
}

export class ParseState {
  /** Evidence and locators recorded against object identity, before ids exist. */
  readonly evidence = new Map<AnyNode, StyleEvidence>();
  readonly locators = new Map<AnyNode, string>();
  readonly resources: Record<string, Resource> = {};
  readonly counter: ListCounter;
  readonly characterStyles = new Map<string, CharacterStyle>();
  private readonly tableStyles = new Map<string, XmlElement>();
  private readonly paragraphStyles = new Map<string, XmlElement>();
  readonly defaultParagraphStyle: string | undefined;
  /** The whole document is set in a typewriter face, so the face says nothing about code. */
  bodyIsMonospace = false;

  /** Bookmark name to the block it sits in, and to the note reference it surrounds. */
  readonly bookmarks = new Map<string, AnyNode>();
  readonly noteBookmarks = new Map<string, string>();
  /** Links and repeated note references whose target may come later in the file. */
  readonly pendingTargets: { node: AnyNode; name: string; text: string }[] = [];
  /** Note identifiers in the order the text cites them, which is the order they are numbered. */
  readonly citedNotes: string[] = [];

  /** Styles the text names and the file does not define. */
  readonly undefinedStyles = new Set<string>();
  /** List numbers a Markdown list cannot show, such as `2.1` or `(b)`, as examples for the report. */
  readonly unusualNumbers: string[] = [];

  readonly comments = new Map<string, CommentRecord>();
  readonly anchoredComments = new Set<string>();

  /** Set while reading what the output will leave out, so that nothing in it is reported. */
  muted = false;

  /** Fields still open. A table of contents spans dozens of paragraphs. */
  fields: OpenField[] = [];

  private part: { path: string; relationships: Map<string, Relationship> };
  private readonly resourceOfPart = new Map<string, string>();
  private readonly resourceOfHash = new Map<string, string>();
  private sections: XmlElement[] | undefined;
  private readonly tallies = new Map<string, Tally>();

  constructor(
    readonly pkg: OpcPackage,
    readonly cascade: CascadeInput,
    readonly numbering: ParsedNumbering,
    readonly diagnostics: DiagnosticBag,
  ) {
    this.counter = new ListCounter(numbering);
    this.part = { path: Part.DOCUMENT, relationships: parseRelationships(pkg, Part.DOCUMENT_RELS) };
    let fallback: string | undefined;
    const styles = pkg.xml(Part.STYLES);
    for (const style of styles ? childrenNamed(styles, "style") : []) {
      const id = attr(style, "styleId");
      if (id === undefined) continue;
      const type = attr(style, "type");
      if (type === "character") {
        this.characterStyles.set(id, {
          name: (val(childNamed(style, "name")) ?? id).toLowerCase(),
          rPr: childNamed(style, "rPr"),
          basedOn: val(childNamed(style, "basedOn")),
        });
      }
      if (type === "table") this.tableStyles.set(id, style);
      if (type === "paragraph") this.paragraphStyles.set(id, style);
      if (type === "paragraph" && /^(1|true|on)$/.test(attr(style, "default") ?? "")) fallback ??= id;
    }
    this.defaultParagraphStyle = fallback;
  }

  /**
   * How the section after this one starts. A section's properties sit at its end and describe
   * its own start, so the break between two sections is described by the second.
   */
  sectionStart(section: XmlElement): string {
    if (this.sections === undefined) {
      const document = this.pkg.xml(Part.DOCUMENT)!;
      // Track Changes keeps a section's former properties inside its present ones.
      const former = new Set(descendantsNamed(document, "sectPrChange").flatMap((c) => childrenNamed(c, "sectPr")));
      this.sections = descendantsNamed(document, "sectPr").filter((s) => !former.has(s));
    }
    const next = this.sections[this.sections.indexOf(section) + 1];
    return (next ? val(childNamed(next, "type")) : undefined) ?? "nextPage";
  }

  /** The paragraph properties of a style and of those it is based on, nearest first. */
  stylePPrs(styleId: string | undefined): (XmlElement | undefined)[] {
    const out: (XmlElement | undefined)[] = [];
    const seen = new Set<string>();
    for (let id = styleId; id !== undefined && !seen.has(id); ) {
      seen.add(id);
      const style = this.paragraphStyles.get(id);
      if (!style) break;
      out.push(childNamed(style, "pPr"));
      id = val(childNamed(style, "basedOn"));
    }
    return out;
  }

  /**
   * True when any edge of the table is drawn. "No Border" leaves the style that draws them in
   * place and overrides it, edge by edge, on the table or on each of its cells.
   */
  drawsLines(tbl: XmlElement): boolean {
    const edges = (borders: XmlElement | undefined): XmlElement[] => (borders ? childElements(borders) : []);
    const drawn = (edge: XmlElement): boolean => !/^(none|nil)?$/.test(val(edge) ?? "");
    const cells = descendantsNamed(tbl, "tc").map((tc) => edges(descendantsNamed(tc, "tcBorders")[0]));
    if (cells.some((c) => c.some(drawn))) return true;
    if (cells.length > 0 && cells.every((c) => ["top", "bottom"].every((side) => c.some((e) => e.local === side)))) return false;

    const decided = new Set<string>();
    const tblPr = childNamed(tbl, "tblPr");
    const seen = new Set<string>();
    let properties = tblPr;
    let id = val(tblPr ? childNamed(tblPr, "tblStyle") : undefined);
    for (;;) {
      for (const edge of edges(properties ? childNamed(properties, "tblBorders") : undefined)) {
        if (decided.has(edge.local)) continue;
        decided.add(edge.local);
        if (drawn(edge)) return true;
      }
      const style = id === undefined || seen.has(id) ? undefined : this.tableStyles.get(id);
      if (!style) return false;
      seen.add(id!);
      properties = childNamed(style, "tblPr");
      id = val(childNamed(style, "basedOn"));
    }
  }

  /** True when a table style gives the first row a look of its own. */
  stylesFirstRow(styleId: string | undefined): boolean {
    const seen = new Set<string>();
    for (let id = styleId; id !== undefined && !seen.has(id); ) {
      seen.add(id);
      const style = this.tableStyles.get(id);
      if (!style) return false;
      if (childrenNamed(style, "tblStylePr").some((c) => attr(c, "type") === "firstRow" && c.children.length > 0)) return true;
      id = val(childNamed(style, "basedOn"));
    }
    return false;
  }

  /**
   * Runs `work` against another part. Relationship ids are per part: `rId1` in footnotes.xml
   * and `rId1` in document.xml are different things.
   */
  inPart<T>(path: string, work: () => T): T {
    const outer = { part: this.part, fields: this.fields };
    const slash = path.lastIndexOf("/");
    const rels = `${path.slice(0, slash + 1)}_rels/${path.slice(slash + 1)}.rels`;
    this.part = { path, relationships: parseRelationships(this.pkg, rels) };
    this.fields = [];
    try {
      return work();
    } finally {
      this.part = outer.part;
      this.fields = outer.fields;
    }
  }

  relationship(id: string | undefined): Relationship | undefined {
    return id === undefined ? undefined : this.part.relationships.get(id);
  }

  /** The XML of a part this part points at, such as a diagram's data. */
  relatedXml(id: string | undefined): XmlElement | undefined {
    const rel = this.relationship(id);
    return rel ? this.pkg.xml(resolveTarget(this.part.path, rel.target)) : undefined;
  }

  /** Stores a picture once, whatever number of places show it, and returns its resource id. */
  resource(relationshipId: string | undefined): string | undefined {
    const rel = this.relationship(relationshipId);
    if (!rel || rel.targetMode === "External") return undefined;
    const path = resolveTarget(this.part.path, rel.target);
    const known = this.resourceOfPart.get(path);
    if (known !== undefined) return known;
    const bytes = this.pkg.bytes(path);
    if (!bytes || bytes.length === 0) return undefined;

    const contentHash = contentHashOfBytes(bytes);
    const same = this.resourceOfHash.get(contentHash);
    if (same !== undefined) {
      this.resourceOfPart.set(path, same);
      return same;
    }
    const resourceId = `r${this.resourceOfHash.size}`;
    const mediaType = mediaTypeFor(path);
    this.resources[resourceId] = {
      resourceId,
      mediaType,
      contentHash,
      byteLength: bytes.byteLength,
      path,
      // Kept because `path` points into the source package, which is gone after parsing (ADR-0022).
      data: base64(bytes),
    };
    this.resourceOfPart.set(path, resourceId);
    this.resourceOfHash.set(contentHash, resourceId);

    const format = UNSHOWABLE[mediaType];
    if (format !== undefined) {
      this.tally(DiagnosticCode.IMAGE_FORMAT_UNSUPPORTED, "image", true, (n) =>
        `${n === 1 ? "One picture is" : `${n} pictures are`} stored in a format that web browsers and most Markdown viewers ` +
        `cannot show (${format}). To fix it, copy the picture in Word, paste it back as PNG, and convert again.`, format);
    }
    return resourceId;
  }

  /**
   * Counts something worth saying once. A report that repeats a sentence for each of forty
   * shapes is a report nobody reads.
   */
  tally(
    code: DiagnosticCodeValue,
    construct: string,
    lossy: boolean,
    message: (n: number) => string,
    key = "",
  ): void {
    if (this.muted) return;
    const id = `${code}/${construct}/${key}`;
    const known = this.tallies.get(id);
    if (known) known.count += 1;
    else this.tallies.set(id, { code, construct, lossy, count: 1, message });
  }

  reportTallies(): void {
    for (const t of this.tallies.values()) {
      if (t.lossy) this.diagnostics.degraded(t.code, t.construct, t.message(t.count));
      else this.diagnostics.info(t.code, t.message(t.count), { construct: t.construct });
    }
    this.tallies.clear();
  }
}

/** Formats a browser cannot display, by the name a person would search for. */
const UNSHOWABLE: Record<string, string> = {
  "image/tiff": "TIFF",
  "image/x-emf": "EMF",
  "image/x-wmf": "WMF",
};

function mediaTypeFor(path: string): string {
  const ext = path.slice(path.lastIndexOf(".") + 1).toLowerCase();
  const map: Record<string, string> = {
    png: "image/png",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    jpe: "image/jpeg",
    jfif: "image/jpeg",
    gif: "image/gif",
    tiff: "image/tiff",
    tif: "image/tiff",
    bmp: "image/bmp",
    webp: "image/webp",
    svg: "image/svg+xml",
    emf: "image/x-emf",
    wmf: "image/x-wmf",
  };
  return Object.hasOwn(map, ext) ? map[ext]! : "application/octet-stream";
}
