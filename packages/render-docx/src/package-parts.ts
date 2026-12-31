/**
 * The file around the text: parts, relationships and content types.
 *
 * Word refuses a package for faults no reader of ours notices, and most of them came from
 * writers that each kept their own idea of the next free id. Everything goes through here:
 * each part owns one relationship table that never reuses an id, a part cannot be written
 * without its content type, and whatever nothing refers to any more is left out at the end.
 */
import { DiagnosticCode, type DiagnosticBag } from "@markforge/ir";
import {
  OpcPackage,
  Part,
  attr,
  childElements,
  childNamed,
  encodeEntities,
  isElement,
  parseRelationships,
  parseXml,
  relationshipsPartFor,
  resolveTarget,
  serializeElement,
  type Relationship,
  type XmlElement,
} from "@markforge/ooxml";
import { cleanPart, cleanSection, cleanSettings, safeRelationship, type LeftOut } from "./template-safety.js";

export const DECLARATION = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`;
const OFFICE_REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
export const WORD_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";

/** Prefixes our own markup uses. `w14` is for checkboxes, and older readers may ignore it. */
export const NAMESPACES: Readonly<Record<string, string>> = {
  "xmlns:w": WORD_NS,
  "xmlns:r": OFFICE_REL,
  "xmlns:m": "http://schemas.openxmlformats.org/officeDocument/2006/math",
  "xmlns:wp": "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing",
  "xmlns:a": "http://schemas.openxmlformats.org/drawingml/2006/main",
  "xmlns:pic": "http://schemas.openxmlformats.org/drawingml/2006/picture",
  "xmlns:mc": "http://schemas.openxmlformats.org/markup-compatibility/2006",
  "xmlns:w14": "http://schemas.microsoft.com/office/word/2010/wordml",
};
/** The same as attributes of a root element. */
export const ROOT_NAMESPACES: Readonly<Record<string, string>> = { ...NAMESPACES, "mc:Ignorable": "w14" };
const attributes = (attrs: Readonly<Record<string, string>>): string =>
  Object.entries(attrs).map(([k, v]) => ` ${k}="${encodeEntities(v)}"`).join("");
export const ROOT_ATTRIBUTES = attributes(ROOT_NAMESPACES);

/** Parses markup that uses the prefixes above into elements that can join an existing part. */
export function fragment(xml: string): XmlElement[] {
  return childElements(parseXml(`<x>${xml}</x>`));
}

/** The relationships of one part. */
export class Relationships {
  private readonly items: Relationship[];
  private readonly ids: Set<string>;

  constructor(existing: Iterable<Relationship> = []) {
    this.items = [...existing];
    this.ids = new Set(this.items.map((r) => r.id));
  }

  /** `kind` is the last word of the type, such as `image`. The same target twice is one entry. */
  add(kind: string, target: string, external = false): string {
    const type = `${OFFICE_REL}/${kind}`;
    const known = this.items.find((r) => r.type === type && r.target === target && (r.targetMode === "External") === external);
    if (known) return known.id;
    let n = this.items.length + 1;
    while (this.ids.has(`rId${n}`)) n += 1;
    const id = `rId${n}`;
    this.ids.add(id);
    this.items.push({ id, type, target, ...(external ? { targetMode: "External" } : {}) });
    return id;
  }

  byKind(kind: string): Relationship | undefined {
    return this.items.find((r) => kindOf(r) === kind);
  }

  all(): readonly Relationship[] {
    return this.items;
  }

  remove(drop: (r: Relationship) => boolean): Relationship[] {
    const gone = this.items.filter(drop);
    for (const r of gone) this.items.splice(this.items.indexOf(r), 1);
    return gone;
  }

  xml(): string {
    const items = this.items.map(
      (r) =>
        `<Relationship Id="${encodeEntities(r.id)}" Type="${encodeEntities(r.type)}" Target="${encodeEntities(r.target)}"` +
        `${r.targetMode === undefined ? "" : ` TargetMode="${encodeEntities(r.targetMode)}"`}/>`,
    );
    return `${DECLARATION}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${items.join("")}</Relationships>`;
  }
}

const kindOf = (r: Relationship): string => r.type.slice(r.type.lastIndexOf("/") + 1);

const CONTENT_TYPE: Readonly<Record<string, string>> = {
  document: "document.main",
  styles: "styles",
  numbering: "numbering",
  settings: "settings",
  footnotes: "footnotes",
  endnotes: "endnotes",
  fontTable: "fontTable",
  header: "header",
  footer: "footer",
};
const wordContentType = (kind: string): string =>
  `application/vnd.openxmlformats-officedocument.wordprocessingml.${CONTENT_TYPE[kind]!}+xml`;

/** What of a template is its look. The rest belongs to the document it was. */
const KEPT_FROM_TEMPLATE = new Set([
  "styles", "numbering", "settings", "fontTable", "theme", "header", "footer", "footnotes", "endnotes", "customXml",
]);

export class DocxPackage {
  private readonly rels = new Map<string, Relationships>();
  private readonly overrides = new Map<string, string>();
  private readonly defaults = new Map<string, string>();
  readonly documentPath: string;
  /** Section settings the template's last section had. */
  readonly templateSection: XmlElement | undefined;
  /** Page colour. */
  readonly background: string;

  private constructor(private readonly pkg: OpcPackage, diagnostics: DiagnosticBag | undefined) {
    const types = pkg.xml(Part.CONTENT_TYPES);
    for (const el of types ? childElements(types) : []) {
      const type = el.attrs["ContentType"] ?? "";
      if (el.local === "Default") this.defaults.set((el.attrs["Extension"] ?? "").toLowerCase(), type);
      if (el.local === "Override") this.overrides.set((el.attrs["PartName"] ?? "").replace(/^\//, ""), type);
    }
    this.defaults.set("rels", "application/vnd.openxmlformats-package.relationships+xml");
    if (!this.defaults.has("xml")) this.defaults.set("xml", "application/xml");

    const main = [...parseRelationships(pkg, Part.ROOT_RELS).values()].find((r) => kindOf(r) === "officeDocument");
    this.documentPath = main ? resolveTarget("", main.target) : Part.DOCUMENT;

    const root = pkg.xml(this.documentPath);
    const body = root ? childNamed(root, "body") : undefined;
    this.templateSection = body ? childElements(body).filter((el) => el.local === "sectPr").at(-1) : undefined;
    const colour = root && childNamed(root, "background") ? attr(childNamed(root, "background")!, "color") : undefined;
    this.background = colour !== undefined && /^[0-9A-Fa-f]{6}$/.test(colour) ? `<w:background w:color="${colour}"/>` : "";
    if (diagnostics) this.keepOnlyTheLook(diagnostics);
    this.pkg.set(this.documentPath, "");
    this.overrides.set(this.documentPath, wordContentType("document"));
  }

  static create(): DocxPackage {
    return new DocxPackage(OpcPackage.create(), undefined);
  }

  /**
   * Opens a reference document, keeping what decides how a document looks.
   *
   * Returns nothing when the file cannot serve as one, having said why; the built-in look is
   * better than a file Word refuses.
   */
  static fromTemplate(bytes: Uint8Array, diagnostics: DiagnosticBag): DocxPackage | undefined {
    const pkg = OpcPackage.open(bytes);
    const main = [...parseRelationships(pkg, Part.ROOT_RELS).values()].find((r) => kindOf(r) === "officeDocument");
    const path = main ? resolveTarget("", main.target) : Part.DOCUMENT;
    const refuse = (why: string): undefined => {
      diagnostics.degraded(DiagnosticCode.RENDER_TEMPLATE_PART_DROPPED, "template", `The style document was not used: ${why} The built-in look is used instead.`);
      return undefined;
    };
    if (/^(xl|ppt)\//.test(path)) return refuse("it is a spreadsheet or a presentation, not a Word document.");
    for (const part of [path, pkg.has(Part.STYLES) ? Part.STYLES : path]) {
      const root = pkg.xml(part);
      if (root && (!root.name.startsWith("w:") || root.attrs["xmlns:w"] !== WORD_NS)) {
        return refuse("it is saved in the Strict Open XML form. In Word, save it as an ordinary Word Document (.docx) and try again.");
      }
    }
    return new DocxPackage(pkg, diagnostics);
  }

  private keepOnlyTheLook(diagnostics: DiagnosticBag): void {
    const rels = this.relationshipsOf(this.documentPath);
    const inSection = new Set(
      (this.templateSection ? childElements(this.templateSection) : [])
        .filter((el) => /^(header|footer)Reference$/.test(el.local)).map((el) => el.attrs["r:id"] ?? ""),
    );
    // A letterhead can show facts kept in a part of their own, and only then is that part needed.
    const bound = rels.all().some((r) => /^(header|footer)$/.test(kindOf(r)) && this.pkg.text(resolveTarget(this.documentPath, r.target))?.includes("dataBinding") === true);
    const gone = rels.remove((r) => {
      const kind = kindOf(r);
      if (r.targetMode === "External" || !KEPT_FROM_TEMPLATE.has(kind)) return true;
      if (kind === "header" || kind === "footer") return !inSection.has(r.id);
      return (kind === "customXml" && !bound) || !this.pkg.has(resolveTarget(this.documentPath, r.target));
    });

    const dropped: string[] = [];
    if (gone.some((r) => /vba/i.test(kindOf(r))) || this.pkg.has("word/vbaProject.bin")) dropped.push("macros");
    if (parseRootKinds(this.pkg).some((k) => /ui.*extensib/i.test(k))) dropped.push("a custom toolbar");
    const settingsPath = this.partOfKind("settings");
    if (settingsPath) {
      const links = this.relationshipsOf(settingsPath).remove(() => true);
      if (links.some((r) => kindOf(r) === "attachedTemplate")) dropped.push("a link to another template file");
      if (links.some((r) => /^(mailMerge|recipientData)/.test(kindOf(r)))) dropped.push("a mail merge source");
      const settings = this.pkg.xml(settingsPath);
      if (settings && (childNamed(settings, "documentProtection") || childNamed(settings, "writeProtection"))) dropped.push("an editing lock");
    }

    const left: LeftOut = new Set();
    for (const r of rels.all()) this.makeSafe(kindOf(r), resolveTarget(this.documentPath, r.target), left);
    for (const kind of Object.keys(CONTENT_TYPE)) {
      const path = kind === "document" ? undefined : this.partOfKind(kind);
      if (path !== undefined && !rels.byKind(kind)) this.makeSafe(kind, path, left);
    }
    if (this.templateSection) cleanSection(this.templateSection, new Set(rels.all().map((r) => r.id)));
    dropped.push(...left);

    if (dropped.length > 0) {
      const list = dropped.length === 1 ? dropped[0]! : `${dropped.slice(0, -1).join(", ")} and ${dropped.at(-1)!}`;
      diagnostics.info(
        DiagnosticCode.RENDER_TEMPLATE_PART_DROPPED,
        `The style document's look was used, without what it had that could act on its own or reach outside the file: ${list}.`,
      );
    }
  }

  /**
   * Leaves a kept part nothing but what draws the page, and writes it out again: what Word reads
   * is then exactly what was looked at here.
   */
  private makeSafe(kind: string, path: string, left: LeftOut): void {
    const rels = this.relationshipsOf(path);
    const safe = rels.all().flatMap((r) => safeRelationship(kind, kindOf(r), r, left) ?? []);
    this.rels.set(path, new Relationships(safe));
    // Settings are gone through one by one when they are written.
    if (kind === "settings" || kind === "customXml") return;
    const root = this.pkg.xml(path);
    if (!root) return;
    cleanPart(root, new Set(safe.map((r) => r.id)), left);
    this.pkg.set(path, `${DECLARATION}${serializeElement(root)}`);
  }

  has(path: string): boolean {
    return this.pkg.has(path);
  }

  xml(path: string): XmlElement | undefined {
    return this.pkg.xml(path);
  }

  relationshipsOf(path: string): Relationships {
    let rels = this.rels.get(path);
    if (!rels) {
      rels = new Relationships(parseRelationships(this.pkg, relationshipsPartFor(path)).values());
      this.rels.set(path, rels);
    }
    return rels;
  }

  /** Where the document keeps its styles, numbering and so on. Usually `word/styles.xml`. */
  partOfKind(kind: string): string | undefined {
    const rel = this.relationshipsOf(this.documentPath).byKind(kind);
    if (rel) return resolveTarget(this.documentPath, rel.target);
    const usual = `word/${kind}.xml`;
    return kind in CONTENT_TYPE && this.pkg.has(usual) ? usual : undefined;
  }

  /** Writes a part the document refers to, with its relationship and content type. */
  setPart(kind: string, path: string, content: string | XmlElement): string {
    this.pkg.set(path, typeof content === "string" ? content : `${DECLARATION}${serializeElement(content)}`);
    this.overrides.set(path, wordContentType(kind));
    return this.relationshipsOf(this.documentPath).add(kind, relativeTo(this.documentPath, path));
  }

  setDocument(xml: string): void {
    this.pkg.set(this.documentPath, xml);
  }

  /** Adds a picture under a free name and returns its path. */
  addMedia(bytes: Uint8Array, extension: string, mediaType: string): string {
    let n = 1;
    while (this.pkg.pathsUnder(`word/media/image${n}.`).length > 0) n += 1;
    const path = `word/media/image${n}.${extension}`;
    this.pkg.set(path, bytes);
    const known = this.defaults.get(extension);
    if (known === undefined) this.defaults.set(extension, mediaType);
    else if (known !== mediaType) this.overrides.set(path, mediaType);
    return path;
  }

  /** A name no part uses yet, such as `word/header4.xml`. */
  freePath(stem: string): string {
    let n = 1;
    while (this.pkg.has(`word/${stem}${n}.xml`)) n += 1;
    return `word/${stem}${n}.xml`;
  }

  /** Writes the package. `properties` replaces whatever the template said about itself. */
  toBytes(properties: { core: string; custom?: string }): Uint8Array {
    const root = new Relationships();
    root.add("officeDocument", this.documentPath);
    const rootXml = [root.xml().replace("</Relationships>", "")];
    const PROPERTIES = "http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties";
    rootXml.push(`<Relationship Id="rId2" Type="${PROPERTIES}" Target="${Part.CORE_PROPS}"/>`);
    this.pkg.set(Part.CORE_PROPS, properties.core);
    this.overrides.set(Part.CORE_PROPS, "application/vnd.openxmlformats-package.core-properties+xml");
    if (properties.custom !== undefined) {
      rootXml.push(`<Relationship Id="rId3" Type="${OFFICE_REL}/custom-properties" Target="docProps/custom.xml"/>`);
      this.pkg.set("docProps/custom.xml", properties.custom);
      this.overrides.set("docProps/custom.xml", "application/vnd.openxmlformats-officedocument.custom-properties+xml");
    }
    this.pkg.set(Part.ROOT_RELS, `${rootXml.join("")}</Relationships>`);

    const kept = new Set<string>([Part.CONTENT_TYPES, Part.ROOT_RELS, Part.CORE_PROPS]);
    if (properties.custom !== undefined) kept.add("docProps/custom.xml");
    const queue = [this.documentPath];
    while (queue.length > 0) {
      const path = queue.pop()!;
      if (kept.has(path) || !this.pkg.has(path)) continue;
      kept.add(path);
      const rels = this.relationshipsOf(path);
      rels.remove((r) => r.targetMode !== "External" && !this.pkg.has(resolveTarget(path, r.target)));
      if (rels.all().length === 0) continue;
      const relsPath = relationshipsPartFor(path);
      this.pkg.set(relsPath, rels.xml());
      kept.add(relsPath);
      for (const r of rels.all()) if (r.targetMode !== "External") queue.push(resolveTarget(path, r.target));
    }
    for (const path of this.pkg.paths()) if (!kept.has(path)) this.pkg.delete(path);

    const extensions = new Set([...kept].map((p) => p.slice(p.lastIndexOf(".") + 1).toLowerCase()));
    const sorted = (entries: Iterable<[string, string]>): [string, string][] => [...entries].sort(([a], [b]) => (a < b ? -1 : 1));
    this.pkg.set(
      Part.CONTENT_TYPES,
      `${DECLARATION}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
        sorted(this.defaults).filter(([ext]) => extensions.has(ext))
          .map(([ext, type]) => `<Default Extension="${encodeEntities(ext)}" ContentType="${encodeEntities(type)}"/>`).join("") +
        sorted(this.overrides).filter(([path]) => kept.has(path))
          .map(([path, type]) => `<Override PartName="/${encodeEntities(path)}" ContentType="${encodeEntities(type)}"/>`).join("") +
        `</Types>`,
    );
    return this.pkg.toBytes();
  }
}

const parseRootKinds = (pkg: OpcPackage): string[] => [...parseRelationships(pkg, Part.ROOT_RELS).values()].map(kindOf);

/** A relationship target is written relative to the part that declares it. */
export function relativeTo(from: string, to: string): string {
  const dir = from.slice(0, from.lastIndexOf("/") + 1);
  return dir !== "" && to.startsWith(dir) ? to.slice(dir.length) : `/${to}`;
}

const SETTINGS =
  `${DECLARATION}<w:settings${ROOT_ATTRIBUTES}><w:zoom w:percent="100"/><w:defaultTabStop w:val="720"/>` +
  `<w:characterSpacingControl w:val="doNotCompress"/>` +
  `<w:compat>${[
    ["compatibilityMode", "15"],
    ["overrideTableStyleFontSizeAndJustification", "1"],
    ["enableOpenTypeFeatures", "1"],
    ["doNotFlipMirrorIndents", "1"],
    ["differentiateMultirowTableHeaders", "1"],
  ].map(([name, value]) => `<w:compatSetting w:name="${name}" w:uri="http://schemas.microsoft.com/office/word" w:val="${value}"/>`).join("")}</w:compat>` +
  `<m:mathPr><m:mathFont m:val="Cambria Math"/><m:brkBin m:val="before"/><m:brkBinSub m:val="--"/><m:smallFrac m:val="0"/><m:dispDef/>` +
  `<m:lMargin m:val="0"/><m:rMargin m:val="0"/><m:defJc m:val="centerGroup"/><m:wrapIndent m:val="1440"/><m:intLim m:val="subSup"/><m:naryLim m:val="undOvr"/></m:mathPr>` +
  `<w:themeFontLang w:val="en-US"/><w:decimalSymbol w:val="."/><w:listSeparator w:val=","/></w:settings>`;

/**
 * Settings, with what would misbehave in a new document taken out.
 *
 * Without this part Word opens the file in Compatibility Mode.
 */
export function writeSettings(pkg: DocxPackage): void {
  const path = pkg.partOfKind("settings");
  const root = path === undefined ? undefined : pkg.xml(path);
  if (path === undefined || !root) {
    pkg.setPart("settings", Part.SETTINGS, SETTINGS);
    return;
  }
  cleanSettings(root);
  for (const [list, item, kind] of [["footnotePr", "footnote", "footnotes"], ["endnotePr", "endnote", "endnotes"]] as const) {
    const notesPath = pkg.partOfKind(kind);
    const notes = notesPath === undefined ? undefined : pkg.xml(notesPath);
    const ids = new Set(notes ? childElements(notes).map((n) => attr(n, "id")) : []);
    const el = childNamed(root, list);
    if (el) el.children = el.children.filter((c) => !isElement(c) || c.local !== item || ids.has(attr(c, "id")));
  }
  pkg.setPart("settings", path, root);
}
