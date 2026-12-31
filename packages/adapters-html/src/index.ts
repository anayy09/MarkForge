/**
 * @markforge/adapters-html: HTML to IR.
 *
 * Reads whole pages, the HTML Word and Google Docs write, and fragments: the Markdown reader
 * calls it for the HTML blocks inside a Markdown file. A fragment may be nothing but text and
 * inline tags; it comes back as one paragraph, because a document holds blocks.
 */
import {
  DiagnosticBag,
  DiagnosticCode,
  assignIds,
  contentHashOfBytes,
  createSlugger,
  emptyDocument,
  normalize,
  selectType,
  textContent,
  visit,
  type AnyNode,
  type MarkForgeDocument,
  type Provenance,
  type StyleEvidence,
} from "@markforge/ir";
import { decodeHtml } from "./charset.js";
import { convertTree } from "./convert.js";
import { targetOf } from "./notes.js";
import { MAX_DEPTH, descendants, isWholePage, parseHtml, textOf, type HtmlElement } from "./parse.js";

const ADAPTER = { kind: "adapter" as const, name: "@markforge/adapters-html", version: "0.1.0" };

export interface HtmlParseOptions {
  path?: string;
  normalize?: boolean;
}

export interface HtmlParseResult {
  document: MarkForgeDocument;
  diagnostics: DiagnosticBag;
}

export function parseHtmlDocument(
  source: string | Uint8Array,
  options: HtmlParseOptions = {},
): HtmlParseResult {
  const diagnostics = new DiagnosticBag(ADAPTER);
  const bytes = typeof source === "string" ? new TextEncoder().encode(source) : source;
  const text = typeof source === "string" ? source : decodeHtml(source, diagnostics);

  const tree = parseHtml(text, () => {
    diagnostics.degraded(
      DiagnosticCode.HTML_DEPTH_LIMITED,
      "html",
      `The page nests its elements more than ${MAX_DEPTH} deep. Everything below that was kept as plain text without formatting.`,
    );
  });
  const doc = emptyDocument();
  const sourceId = "s0";
  doc.sources[sourceId] = {
    sourceId,
    displayPath: options.path ?? "document.html",
    mediaType: "text/html",
    contentHash: contentHashOfBytes(bytes),
    byteLength: bytes.byteLength,
    adapter: { name: ADAPTER.name, version: ADAPTER.version },
  };

  const { blocks, evidence, anchors } = convertTree(tree, diagnostics, isWholePage(text));
  doc.body = { type: "root", children: blocks } as unknown as MarkForgeDocument["body"];
  retarget(doc.body as unknown as AnyNode, anchors);
  doc.metadata = extractMetadata(tree);

  // Ids last: they are hashes of the content, and the larger part of the time a big page takes.
  if (options.normalize !== false) {
    diagnostics.merge(normalize(doc.body as unknown as AnyNode, doc.sidecar).diagnostics);
  }
  assignIds(doc.body as unknown as AnyNode);
  if (typeof doc.body.id === "string") doc.id = doc.body.id;
  if (typeof doc.body.contentHash === "string") doc.contentHash = doc.body.contentHash;
  attachSideTables(doc, sourceId, evidence);

  doc.diagnostics = diagnostics.all();
  return { document: doc, diagnostics };
}

/**
 * Points links at the address a heading will have. The page's own `id` is not kept, because
 * every reader of our output makes heading addresses from the heading's text.
 */
function retarget(body: AnyNode, anchors: Map<string, AnyNode>): void {
  if (anchors.size === 0) return;
  const slug = createSlugger();
  const slugs = new Map(selectType(body, "heading").map((h) => [h, slug(textContent(h))]));
  visit(body, (n) => {
    if (n.type !== "link" || !(n["url"] as string).startsWith("#")) return;
    const heading = anchors.get(targetOf(n["url"] as string));
    const to = heading && slugs.get(heading);
    if (to !== undefined) n["url"] = `#${to}`;
  });
}

function extractMetadata(root: HtmlElement): MarkForgeDocument["metadata"] {
  const out: MarkForgeDocument["metadata"] = {};
  const custom: Record<string, string> = {};
  for (const el of descendants(root, (e) => e.tag === "title" || e.tag === "meta" || e.tag === "html")) {
    if (el.tag === "html" && el.attrs["lang"]) out.language = el.attrs["lang"];
    if (el.tag === "title" && out.title === undefined) {
      const title = textOf(el).replace(/\s+/g, " ").trim();
      if (title !== "") out.title = title;
    }
    const content = el.attrs["content"]?.trim();
    if (el.tag !== "meta" || !content) continue;
    switch ((el.attrs["name"] ?? el.attrs["property"] ?? "").toLowerCase()) {
      case "author": out.authors = [...(out.authors ?? []), content]; break;
      case "keywords": out.keywords = content.split(",").map((k) => k.trim()).filter(Boolean); break;
      case "description": custom["description"] = content; break;
      case "article:published_time": case "dcterms.created": case "date":
        if (/^\d{4}-\d{2}-\d{2}/.test(content)) out.created = content;
        break;
      default: break;
    }
  }
  if (Object.keys(custom).length > 0) out.custom = custom;
  return out;
}

function attachSideTables(
  doc: MarkForgeDocument,
  sourceId: string,
  evidence: Map<AnyNode, StyleEvidence>,
): void {
  const provenance: Record<string, Provenance> = {};
  const sidecar: Record<string, StyleEvidence> = {};
  visit(doc.body as unknown as AnyNode, (n) => {
    if (typeof n.id !== "string") return;
    provenance[n.id] = {
      sourceId,
      producedBy: ADAPTER,
      // Offsets are not tracked, so this points at the document. Rule A4 needs an entry to
      // exist, and a weak but true one beats making provenance optional.
      locator: { kind: "text", startOffset: 0, endOffset: 0 },
    };
    const e = evidence.get(n);
    if (e) sidecar[n.id] = e;
  });
  doc.provenance = provenance;
  doc.sidecar = sidecar;
}

export { parseHtml, textOf } from "./parse.js";
export type { HtmlElement, HtmlNode } from "./parse.js";
export { sanitizeHtml, isAllowedLink, isUnsafeUrl } from "./sanitize.js";
export type { SanitizedHtml } from "./sanitize.js";
