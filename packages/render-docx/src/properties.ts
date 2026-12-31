/** What the file says about itself, and the title block made from the same facts. */
import type { AnyNode, DocumentMetadata, MarkForgeDocument } from "@markforge/ir";
import { encodeEntities } from "@markforge/ooxml";
import { paragraph, type Block, type Flow } from "./blocks.js";
import type { RenderContext } from "./context.js";
import { isRtl, textRuns } from "./inline.js";
import { DECLARATION } from "./package-parts.js";

/** `docProps/core.xml`. A date appears only when the document gave one: nothing reads a clock. */
export function coreProperties(meta: DocumentMetadata): string {
  const element = (name: string, value: string | undefined): string => (value ? `<${name}>${encodeEntities(value)}</${name}>` : "");
  const date = (name: string, value: string | undefined): string => {
    const parts = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2})(:\d{2})?(?:\.\d+)?(Z|[+-]\d{2}:?\d{2})?)?$/.exec(value?.trim() ?? "");
    if (!parts || Number.isNaN(Date.parse(parts[1]!))) return "";
    return `<dcterms:${name} xsi:type="dcterms:W3CDTF">${parts[1]}T${parts[2] ?? "00:00"}${parts[3] ?? ":00"}Z</dcterms:${name}>`;
  };
  return (
    `${DECLARATION}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" ` +
    `xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">` +
    element("dc:title", meta.title) + element("dc:subject", meta.custom?.["subtitle"]) + element("dc:creator", meta.authors?.join("; ")) +
    element("cp:keywords", meta.keywords?.join(", ")) + element("dc:language", meta.language) +
    date("created", meta.created) + date("modified", meta.modified ?? meta.created) +
    `</cp:coreProperties>`
  );
}

export function frontMatterOf(doc: MarkForgeDocument): AnyNode | undefined {
  const first = (doc.body as unknown as AnyNode).children?.[0];
  return first?.type === "yaml" || first?.type === "toml" ? first : undefined;
}

/** `docProps/custom.xml`: the front matter as it was written, so it can be put back exactly. */
export function customProperties(frontMatter: AnyNode | undefined): string | undefined {
  if (!frontMatter) return undefined;
  const property = (id: number, name: string, value: string): string =>
    `<property fmtid="{D5CDD505-2E9C-101B-9397-08002B2CF9AE}" pid="${id}" name="${name}"><vt:lpwstr>${encodeEntities(value)}</vt:lpwstr></property>`;
  return (
    `${DECLARATION}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/custom-properties" ` +
    `xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes">` +
    property(2, "MarkForgeFrontMatter", String(frontMatter["value"] ?? "")) +
    property(3, "MarkForgeFrontMatterKind", frontMatter.type) +
    `</Properties>`
  );
}

/**
 * Title, subtitle, authors, date and abstract, from the front matter.
 *
 * `titled` is false when the document's first heading already says the title.
 */
export function titleBlock(meta: DocumentMetadata, titled: boolean, ctx: RenderContext): Block[] {
  const flow: Flow = { left: 0, right: ctx.area.width, role: "paragraph" };
  const out: Block[] = [];
  const add = (role: string, text: string | undefined): void => {
    const value = text?.replace(/\s+/g, " ").trim() ?? "";
    if (value === "") return;
    const rtl = isRtl(value);
    out.push(paragraph(role, textRuns(value, ctx, { marks: new Set(), width: flow.right, rtl }), flow, ctx, { rtl }));
  };
  if (titled) add("title", meta.title);
  add("subtitle", meta.custom?.["subtitle"]);
  add("author", meta.authors?.join(", "));
  // A timestamp is for machines; the day is what a title page shows.
  add("date", meta.created?.replace(/^(\d{4}-\d{2}-\d{2})[T ].*$/, "$1"));
  for (const part of (meta.custom?.["abstract"] ?? "").split(/\n\s*\n/)) add("abstract", part);
  const last = out.at(-1);
  if (last?.kind === "paragraph" && last.role !== "title" && last.role !== "subtitle") last.after = 320;
  return out;
}
