/**
 * The OPC (Open Packaging Conventions) container: a ZIP with well-known parts.
 *
 * Shared by the DOCX, XLSX, and PPTX adapters, which is why it is its own package
 * rather than living inside adapters-docx (ADR-0005, and the package-layout deviation
 * recorded in docs/OPEN_QUESTIONS.md §7a).
 */
import { unzipSync, zipSync, strFromU8, strToU8 } from "fflate";
import { parseXml, type XmlElement } from "./xml.js";

/**
 * The fixed timestamp stamped on every entry, so archives are byte-reproducible.
 *
 * Constructed from **local** fields, deliberately. ZIP inherits the MS-DOS date
 * format, and encoders — fflate included — read `getFullYear`/`getMonth`/`getDate`,
 * which are local-time getters. A UTC instant such as `Date.UTC(1980, 0, 1)`
 * therefore encodes differently depending on the machine's timezone: west of
 * Greenwich it lands in 1979 and is rejected outright, and everywhere else it
 * silently produces different bytes per timezone. That is precisely the
 * non-determinism this constant exists to remove.
 *
 * Using the local-field constructor makes the encoded value identical on every
 * machine. 1980-01-02 rather than 01-01 leaves a day of margin so no offset can
 * push it below the format's floor.
 */
export const ZIP_EPOCH = new Date(1980, 0, 2, 0, 0, 0, 0);

/**
 * Limits on what a package may unpack to. A few kilobytes of ZIP can declare gigabytes, and
 * every surface opens files strangers wrote. Generous: a real document hits none of these.
 */
const MAX_ENTRIES = 10_000;
const MAX_TOTAL_BYTES = 1024 * 1024 * 1024;
const MAX_PART_BYTES = 512 * 1024 * 1024;
/** XML compresses well, so a high ratio only counts against a part that is also large. */
const MAX_RATIO = 400;
const RATIO_APPLIES_ABOVE = 32 * 1024 * 1024;

export class OpcPackage {
  /** `undefined` means present in the source ZIP and not unpacked yet. */
  private readonly entries: Map<string, Uint8Array | undefined>;
  private readonly xmlCache = new Map<string, XmlElement>();
  private readonly source: Uint8Array | undefined;

  private constructor(entries: Map<string, Uint8Array | undefined>, source?: Uint8Array) {
    this.entries = entries;
    this.source = source;
  }

  /**
   * An empty package, for writers.
   *
   * Exposed here rather than letting each writer reach for a zip library so that
   * the determinism rules in `toBytes` — sorted entries, zeroed mtime — apply to
   * everything MarkForge produces, not just to what happens to go through this
   * class.
   */
  static create(entries: Record<string, Uint8Array | string> = {}): OpcPackage {
    const pkg = new OpcPackage(new Map());
    for (const [path, data] of Object.entries(entries)) pkg.set(path, data);
    return pkg;
  }

  /**
   * Reads the list of parts and checks it. Nothing is unpacked until it is asked for, so
   * embedded fonts, spreadsheets and macros that no reader looks at cost nothing.
   */
  static open(bytes: Uint8Array): OpcPackage {
    const problem = describeUnreadable(bytes);
    if (problem !== undefined) throw new Error(problem);

    const entries = new Map<string, Uint8Array | undefined>();
    let total = 0;
    let count = 0;
    let refusal: string | undefined;
    try {
      unzipSync(bytes, {
        filter: (f) => {
          count += 1;
          total += f.originalSize;
          const inflated = f.originalSize / Math.max(1, f.size);
          if (count > MAX_ENTRIES) refusal ??= `it lists more than ${MAX_ENTRIES} parts`;
          if (total > MAX_TOTAL_BYTES || f.originalSize > MAX_PART_BYTES) {
            refusal ??= "it would unpack to an unreasonable size";
          }
          if (f.originalSize > RATIO_APPLIES_ABOVE && inflated > MAX_RATIO) {
            refusal ??= "one of its parts expands far more than a real document does";
          }
          if (!f.name.endsWith("/")) entries.set(f.name, undefined);
          return false;
        },
      });
    // degradation: rethrows
    } catch (cause) {
      throw new Error(DAMAGED, { cause });
    }
    if (refusal !== undefined) throw new Error(`This file was not opened because ${refusal}. It may be damaged or made to cause harm.`);
    return new OpcPackage(entries, bytes);
  }

  has(path: string): boolean {
    return this.entries.has(path);
  }

  bytes(path: string): Uint8Array | undefined {
    const known = this.entries.get(path);
    if (known !== undefined || !this.entries.has(path) || this.source === undefined) return known;
    let data: Uint8Array | undefined;
    try {
      data = unzipSync(this.source, { filter: (f) => f.name === path })[path];
    // degradation: rethrows
    } catch (cause) {
      throw new Error(DAMAGED, { cause });
    }
    this.entries.set(path, data);
    return data;
  }

  text(path: string): string | undefined {
    const b = this.bytes(path);
    return b ? strFromU8(b) : undefined;
  }

  /** Parses and caches an XML part. Returns undefined if the part is absent. */
  xml(path: string): XmlElement | undefined {
    const cached = this.xmlCache.get(path);
    if (cached) return cached;
    const source = this.text(path);
    if (source === undefined) return undefined;
    let parsed: XmlElement;
    try {
      parsed = parseXml(source);
    // degradation: rethrows
    } catch (cause) {
      const detail = cause instanceof Error ? cause.message : String(cause);
      if (!detail.startsWith("ooxml: ")) throw cause;
      throw new Error(`This file is damaged: its part ${path} cannot be read (${detail.slice(7)}). Open it in Word and save a new copy.`, { cause });
    }
    this.xmlCache.set(path, parsed);
    return parsed;
  }

  /** Every part path, sorted — sorted because callers iterate and emit diagnostics. */
  paths(): string[] {
    return [...this.entries.keys()].sort();
  }

  /** Parts under a prefix, e.g. `word/media/`. */
  pathsUnder(prefix: string): string[] {
    return this.paths().filter((p) => p.startsWith(prefix));
  }

  set(path: string, data: Uint8Array | string): void {
    this.entries.set(path, typeof data === "string" ? strToU8(data) : data);
    this.xmlCache.delete(path);
  }

  delete(path: string): void {
    this.entries.delete(path);
    this.xmlCache.delete(path);
  }

  /**
   * Serialises back to a ZIP.
   *
   * Entries are sorted and every timestamp is pinned, because docs/SPEC.md §1
   * requires byte-identical output for identical input and ZIP stores a
   * modification time per entry. With the wall clock in there, writing the same
   * document twice produces different bytes and every determinism test fails for a
   * reason that has nothing to do with content.
   *
   * The timestamp is 1980-01-01, not 0: ZIP inherits MS-DOS's date format, which
   * has no representation for anything earlier, and fflate rightly refuses to
   * encode one. This is the conventional epoch for reproducible archives.
   *
   * Passed as a Date rather than a number because fflate reads a numeric mtime as
   * seconds, so handing it milliseconds silently lands in the year 11970 and trips
   * the same range check from the other direction.
   */
  toBytes(): Uint8Array {
    const ordered: Record<string, Uint8Array> = {};
    for (const key of this.paths()) ordered[key] = this.bytes(key)!;
    return zipSync(ordered, { level: 6, mtime: ZIP_EPOCH });
  }
}

const DAMAGED = "This file is damaged or incomplete and cannot be opened. If you downloaded it, download it again; otherwise open it in Word and save a new copy.";

/**
 * Why these bytes are not an Office package, in words the person holding the file can act on,
 * or `undefined` when they look like one. Checked before unzipping, because a password-protected
 * file and an old `.doc` are not ZIP files at all and "bad ZIP" says nothing useful.
 */
export function describeUnreadable(bytes: Uint8Array): string | undefined {
  if (bytes.length === 0) return "This file is empty (0 bytes).";
  const starts = (...sig: number[]): boolean => sig.every((b, i) => bytes[i] === b);

  if (starts(0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1)) {
    // A compound file: stream names are UTF-16 in its directory, so finding the name is enough.
    if (holdsUtf16(bytes, "EncryptedPackage")) {
      return "This file is protected with a password. Open it in Word, remove the password under File > Info > Protect Document > Encrypt with Password, save it, and try again.";
    }
    if (holdsUtf16(bytes, "WordDocument")) {
      return "This is an old Word file (.doc). Open it in Word, choose File > Save As, pick \"Word Document (*.docx)\", and convert the new file.";
    }
    return "This is an old Office file (from before 2007). Open it in the program that made it and save it in the current format (.docx, .xlsx or .pptx).";
  }
  if (starts(0x7b, 0x5c, 0x72, 0x74, 0x66)) {
    return "This is a Rich Text (RTF) file, whatever its name says. Open it in Word and save it as \"Word Document (*.docx)\".";
  }
  if (!starts(0x50, 0x4b)) {
    return "This is not a readable Word, Excel or PowerPoint file. Its contents are something else, whatever its name says.";
  }
  if (!hasZipEnd(bytes)) return DAMAGED;
  return undefined;
}

function holdsUtf16(bytes: Uint8Array, name: string): boolean {
  const first = name.charCodeAt(0);
  outer: for (let i = bytes.indexOf(first); i !== -1; i = bytes.indexOf(first, i + 1)) {
    for (let j = 0; j < name.length; j += 1) {
      if (bytes[i + 2 * j] !== name.charCodeAt(j) || bytes[i + 2 * j + 1] !== 0) continue outer;
    }
    return true;
  }
  return false;
}

/** The end-of-directory record sits in the last 64 KB. A download cut short has none. */
function hasZipEnd(bytes: Uint8Array): boolean {
  for (let i = bytes.length - 22; i >= 0 && i >= bytes.length - 22 - 65_535; i -= 1) {
    if (bytes[i] === 0x50 && bytes[i + 1] === 0x4b && bytes[i + 2] === 5 && bytes[i + 3] === 6) return true;
  }
  return false;
}

/** Well-known part paths. Centralised so a typo is a compile error, not a silent miss. */
export const Part = {
  CONTENT_TYPES: "[Content_Types].xml",
  ROOT_RELS: "_rels/.rels",
  DOCUMENT: "word/document.xml",
  DOCUMENT_RELS: "word/_rels/document.xml.rels",
  STYLES: "word/styles.xml",
  NUMBERING: "word/numbering.xml",
  THEME: "word/theme/theme1.xml",
  SETTINGS: "word/settings.xml",
  FOOTNOTES: "word/footnotes.xml",
  ENDNOTES: "word/endnotes.xml",
  COMMENTS: "word/comments.xml",
  CORE_PROPS: "docProps/core.xml",
  APP_PROPS: "docProps/app.xml",
  CUSTOM_PROPS: "docProps/custom.xml",
} as const;

export interface Relationship {
  id: string;
  type: string;
  target: string;
  targetMode?: string;
}

/** Parses a `.rels` part into a map keyed by relationship id. */
export function parseRelationships(pkg: OpcPackage, path: string): Map<string, Relationship> {
  const out = new Map<string, Relationship>();
  const root = pkg.xml(path);
  if (!root) return out;
  for (const child of root.children) {
    if (!("name" in child) || child.local !== "Relationship") continue;
    const id = child.attrs["Id"];
    const type = child.attrs["Type"];
    const target = child.attrs["Target"];
    if (!id || !type || !target) continue;
    const rel: Relationship = { id, type, target };
    const mode = child.attrs["TargetMode"];
    if (mode !== undefined) rel.targetMode = mode;
    out.set(id, rel);
  }
  return out;
}

export const RelType = {
  IMAGE: "http://schemas.openxmlformats.org/officeDocument/2006/relationships/image",
  HYPERLINK: "http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink",
  HEADER: "http://schemas.openxmlformats.org/officeDocument/2006/relationships/header",
  FOOTER: "http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer",
  FOOTNOTES: "http://schemas.openxmlformats.org/officeDocument/2006/relationships/footnotes",
  COMMENTS: "http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments",
} as const;

/** Resolves a relationship target against the part that declared it. */
export function resolveTarget(basePart: string, target: string): string {
  if (target.startsWith("/")) return target.slice(1);
  const baseDir = basePart.includes("/") ? basePart.slice(0, basePart.lastIndexOf("/")) : "";
  const segments = (baseDir ? baseDir.split("/") : []).concat(target.split("/"));
  const out: string[] = [];
  for (const seg of segments) {
    if (seg === "." || seg === "") continue;
    if (seg === "..") out.pop();
    else out.push(seg);
  }
  return out.join("/");
}
