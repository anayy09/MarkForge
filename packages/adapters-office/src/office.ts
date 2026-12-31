/** What the two adapters share: the package around the sheets or slides, and the way out. */
import {
  DiagnosticCode, assignIds, base64, contentHashOfBytes, normalize, visit,
  type AnyNode, type DiagnosticBag, type Locator, type MarkForgeDocument,
} from "@markforge/ir";
import {
  attr, childNamed, descendantsNamed, parseRelationships, relationshipsPartFor, resolveTarget, textOf,
  type OpcPackage, type Relationship, type XmlElement,
} from "@markforge/ooxml";

export const ADAPTER = { kind: "adapter" as const, name: "@markforge/adapters-office", version: "0.1.0" };

/** More cells than this is an export for another program, not a table anyone reads. */
export const MAX_CELLS = 100_000;

export interface Rels {
  byId: Map<string, Relationship>;
  /** The part an id leads to, inside the package. */
  part(id: string | undefined): string | undefined;
  /** The first part of a type, named by the last word of the type's address. */
  first(kind: string): string | undefined;
  has(kind: string): boolean;
}

export function relationships(pkg: OpcPackage, part: string): Rels {
  const byId = parseRelationships(pkg, relationshipsPartFor(part));
  const isKind = (r: Relationship, kind: string): boolean => r.type.endsWith(`/${kind}`);
  const target = (r: Relationship | undefined): string | undefined =>
    r && r.targetMode !== "External" ? resolveTarget(part, r.target) : undefined;
  return {
    byId,
    part: (id) => (id === undefined ? undefined : target(byId.get(id))),
    first: (kind) => target([...byId.values()].find((r) => isKind(r, kind))),
    has: (kind) => [...byId.values()].some((r) => isKind(r, kind)),
  };
}

/** A web or mail address, or `undefined` for a jump inside the file, which has nowhere to go here. */
export function externalLink(rels: Rels, id: string | undefined): string | undefined {
  const r = id === undefined ? undefined : rels.byId.get(id);
  return r?.targetMode === "External" ? r.target : undefined;
}

/** The title its author gave the file. "PowerPoint Presentation" is what PowerPoint writes for none. */
export function titleOf(pkg: OpcPackage): string | undefined {
  const core = pkg.xml("docProps/core.xml");
  const el = core && childNamed(core, "title");
  const title = el ? textOf(el).replace(/\s+/g, " ").trim() : "";
  return title === "" || title === "PowerPoint Presentation" ? undefined : title;
}

const MEDIA = new Map([
  ["png", "image/png"], ["jpg", "image/jpeg"], ["jpeg", "image/jpeg"], ["gif", "image/gif"], ["bmp", "image/bmp"],
  ["svg", "image/svg+xml"], ["webp", "image/webp"], ["tif", "image/tiff"], ["tiff", "image/tiff"], ["emf", "image/x-emf"], ["wmf", "image/x-wmf"],
]);

const EMU_PER_PIXEL = 9525;

/** A `pic` element as an image that carries its bytes, or `undefined` when the file holds none. */
export function pictureOf(pic: XmlElement, pkg: OpcPackage, rels: Rels, doc: MarkForgeDocument): AnyNode | undefined {
  const blip = descendantsNamed(pic, "blip")[0];
  if (!blip) return undefined;
  const image: AnyNode = { type: "image" };
  const path = rels.part(attr(blip, "embed"));
  const bytes = path === undefined ? undefined : pkg.bytes(path);
  if (path !== undefined && bytes) {
    const contentHash = contentHashOfBytes(bytes);
    const known = Object.values(doc.resources).find((r) => r.contentHash === contentHash);
    const resourceId = known?.resourceId ?? `r${Object.keys(doc.resources).length}`;
    doc.resources[resourceId] = known ?? {
      resourceId, contentHash, byteLength: bytes.byteLength, path, data: base64(bytes),
      mediaType: MEDIA.get(path.slice(path.lastIndexOf(".") + 1).toLowerCase()) ?? "application/octet-stream",
    };
    image["resourceId"] = resourceId;
  } else {
    const url = externalLink(rels, attr(blip, "link"));
    if (url === undefined) return undefined;
    image["url"] = url;
  }
  // `name` is "Picture 4", which describes nothing. Only what someone wrote is a description.
  const about = descendantsNamed(pic, "cNvPr")[0];
  const alt = about ? attr(about, "descr")?.replace(/\s+/g, " ").trim() : undefined;
  if (alt) image["alt"] = alt;
  const shape = childNamed(pic, "spPr");
  const size = shape && descendantsNamed(shape, "ext").find((e) => attr(e, "cx") !== undefined);
  const width = Math.round(Number(size ? attr(size, "cx") : 0) / EMU_PER_PIXEL);
  const height = Math.round(Number(size ? attr(size, "cy") : 0) / EMU_PER_PIXEL);
  if (width > 0 && height > 0) { image["widthPx"] = width; image["heightPx"] = height; }
  return image;
}

export interface TextRun {
  text: string;
  /** Mark types, outermost first. */
  marks: string[];
  url?: string | undefined;
}

/** Runs as text and marks, with a line break for each line end and spaces kept out of the marks. */
export function phrasing(runs: TextRun[]): AnyNode[] {
  const out: AnyNode[] = [];
  for (const run of runs) {
    // `_x000D_` and `_x000B_` are how Office writes characters XML does not allow.
    const text = run.text.replace(/_x([0-9A-F]{4})_/g, (_, hex: string) => String.fromCharCode(Number.parseInt(hex, 16))).replace(/\r\n?|\u000b/g, "\n");
    text.split("\n").forEach((line, i) => {
      if (i > 0) out.push({ type: "break" });
      const [, before, inner, after] = /^(\s*)([\s\S]*?)(\s*)$/.exec(line)!;
      if (inner === "") { if (line !== "") out.push({ type: "text", value: line }); return; }
      let node: AnyNode = { type: "text", value: inner };
      for (const type of [...run.marks].reverse()) if (!(run.url !== undefined && type === "underline")) node = { type, children: [node] };
      if (run.url !== undefined) node = { type: "link", url: run.url, children: [node] };
      if (before) out.push({ type: "text", value: before });
      out.push(node);
      if (after) out.push({ type: "text", value: after });
    });
  }
  while (out[0]?.type === "break") out.shift();
  while (out[out.length - 1]?.type === "break") out.pop();
  return out;
}

/** Normalises, assigns ids and records where everything came from. */
export function finish(
  doc: MarkForgeDocument,
  children: AnyNode[],
  diagnostics: DiagnosticBag,
  options: { normalize?: boolean },
  locate: (node: AnyNode) => Locator,
): void {
  const body: AnyNode = { type: "root", children };
  doc.body = body as unknown as MarkForgeDocument["body"];
  if (options.normalize !== false) diagnostics.merge(normalize(body, doc.sidecar).diagnostics);
  assignIds(body);
  doc.id = doc.body.id;
  if (typeof body["contentHash"] === "string") doc.contentHash = body["contentHash"];
  visit(body, (n) => {
    if (typeof n.id === "string") doc.provenance[n.id] = { sourceId: "s0", producedBy: ADAPTER, locator: locate(n) };
  });
  doc.diagnostics = diagnostics.all();
}

export function describeSource(doc: MarkForgeDocument, bytes: Uint8Array, displayPath: string, mediaType: string): void {
  doc.sources["s0"] = {
    sourceId: "s0", displayPath, mediaType, contentHash: contentHashOfBytes(bytes), byteLength: bytes.byteLength,
    adapter: { name: ADAPTER.name, version: ADAPTER.version },
  };
}

export const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

export function reportComments(count: number, diagnostics: DiagnosticBag): void {
  if (count > 0) diagnostics.info(DiagnosticCode.DOCX_COMMENT_OMITTED, "Comments and notes attached to the file were left out.");
}
