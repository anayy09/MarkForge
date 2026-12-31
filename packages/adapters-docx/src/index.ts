/**
 * @markforge/adapters-docx — DOCX to IR.
 *
 * Built on our own OOXML reader (ADR-0005), which is a deliberate deviation from the
 * obvious route of extending Mammoth's style map. Mammoth emits HTML
 * and documents discarding fonts, sizes, and colours; routing through it would
 * leave the style sidecar (SPEC §2.4) empty, and that sidecar is the differentiator.
 *
 * Adapter contract (docs/SPEC.md §3):
 *   A1  parse(bytes, opts) -> { ir, diagnostics }
 *   A4  every node carries provenance
 *   A5  adapters record, they do not infer. A heading level, a list or a code block that the
 *       file *states*, by style or by numbering, is recorded here; one that only looks like it
 *       is left to @markforge/infer
 *   A6  anything unrepresentable emits a diagnostic, and its words are kept
 *   A7  headers and footers are routed to `furniture`, never stripped (ADR-0002)
 *
 * The work is in `blocks.ts` (paragraphs and tables), `inline.ts` and `runs.ts` (what is in a
 * paragraph) and `assemble.ts` (lists, quotes and the rest of the nesting Word only implies).
 */
import {
  DiagnosticBag,
  DiagnosticCode,
  assignIds,
  contentHashOfBytes,
  createSlugger,
  emptyDocument,
  normalize,
  textContent,
  visit,
  type AnyNode,
  type Furniture,
  type MarkForgeDocument,
  type Provenance,
  type StyleEvidence,
} from "@markforge/ir";
import {
  OpcPackage,
  Part,
  RelType,
  attr,
  childElements,
  childNamed,
  childrenNamed,
  descendantsNamed,
  parseDocDefaults,
  parseNumbering,
  parseStyles,
  parseTheme,
  resolveStyle,
  resolveTarget,
  textOf,
  type XmlElement,
} from "@markforge/ooxml";
import { parseBlocks } from "./blocks.js";
import { restoreFrontMatter } from "./front-matter.js";
import { isMonospace } from "./runs.js";
import { ParseState, type CommentRecord } from "./state.js";

const ADAPTER = { kind: "adapter" as const, name: "@markforge/adapters-docx", version: "0.1.0" };
const SOURCE_ID = "s0";

/**
 * The generated node types require `id` on every node, because they describe a
 * *finished* document. Construction is necessarily intermediate: ids are
 * content-addressed and assigned bottom-up once the tree exists (ADR-0014), so
 * during parsing there is genuinely no id to supply. The adapter therefore builds
 * `AnyNode` and casts once, at the boundary — and the cast is safe because
 * `validateDocument` checks the result against the schema, which is a stronger
 * guarantee than the cast gives up.
 */
const rootOf = <T,>(children: AnyNode[]): T => ({ type: "root", children }) as unknown as T;

export interface DocxParseOptions {
  /** Path recorded in provenance. Relative paths keep output machine-independent. */
  path?: string;
  /** Run IR normalisation after parsing. Off only for adapter unit tests. */
  normalize?: boolean;
}

export interface DocxParseResult {
  document: MarkForgeDocument;
  diagnostics: DiagnosticBag;
}

export function parseDocx(bytes: Uint8Array, options: DocxParseOptions = {}): DocxParseResult {
  const diagnostics = new DiagnosticBag(ADAPTER);
  const pkg = OpcPackage.open(bytes);
  const doc = emptyDocument();

  const documentXml = pkg.xml(Part.DOCUMENT);
  if (!documentXml) {
    const kind = pkg.has("xl/workbook.xml") ? "an Excel workbook" : pkg.has("ppt/presentation.xml") ? "a PowerPoint presentation" : undefined;
    throw new Error(
      kind === undefined
        ? "This is not a Word document: it has no text part (word/document.xml). It may be a ZIP file with the wrong name."
        : `This is ${kind}, not a Word document. Give it back its own file extension and try again.`,
    );
  }
  const body = childNamed(documentXml, "body");
  if (!body) throw new Error("This Word file is damaged: its text part has no body. Open it in Word and save a new copy.");

  doc.sources[SOURCE_ID] = {
    sourceId: SOURCE_ID,
    // Relative, never absolute: the schema forbids absolute paths because they make
    // output machine-dependent and break the determinism guarantee (SPEC §1).
    displayPath: options.path ?? "document.docx",
    mediaType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    contentHash: contentHashOfBytes(bytes),
    byteLength: bytes.byteLength,
    adapter: { name: ADAPTER.name, version: ADAPTER.version },
  };

  const stylesXml = pkg.xml(Part.STYLES);
  const styles = parseStyles(stylesXml);
  const themeXml = pkg.xml(Part.THEME);
  if (!themeXml) {
    // Not an error. Machine-generated DOCX routinely omits the theme (docs/CORPUS.md §2.15).
    diagnostics.info(
      DiagnosticCode.DOCX_MISSING_THEME,
      "The document has no theme, so fonts it names only as \"heading\" or \"body\" are unknown. This is usual for files made by a program and does not change the text.",
    );
  }
  const numbering = parseNumbering(pkg.xml(Part.NUMBERING), (id) => styles[id]?.evidence?.numbering?.numId);
  const cascade = {
    styles,
    docDefaults: parseDocDefaults(stylesXml),
    theme: parseTheme(themeXml),
    numbering: numbering.definitions,
  };
  doc.styles = styles;
  doc.numbering = numbering.definitions;

  const state = new ParseState(pkg, cascade, numbering, diagnostics);
  const bodyFont = resolveStyle(cascade, state.defaultParagraphStyle !== undefined ? { styleId: state.defaultParagraphStyle } : {});
  state.bodyIsMonospace = isMonospace(bodyFont.evidence.font?.family);

  // Before the body: a comment wraps the text it is on as that text is read.
  state.muted = true;
  loadComments(state);
  state.muted = false;
  const blocks = parseBlocks(body, state, "/w:document/w:body");
  const frontMatter = restoreFrontMatter(blocks, state);
  if (frontMatter) blocks.unshift(frontMatter);
  // Definitions after the body, which is where Markdown puts them.
  blocks.push(...parseNotes(state));
  settleTargets(state);
  reportUnanchoredComments(state);
  reportNumbering(state);
  reportUndefinedStyles(state);
  doc.body = rootOf(blocks);
  state.muted = true;
  doc.furniture = parseFurniture(state, body);
  state.muted = false;
  doc.metadata = parseMetadata(pkg);
  doc.resources = state.resources as MarkForgeDocument["resources"];
  state.reportTallies();

  const root = doc.body as unknown as AnyNode;
  assignIds(root);
  // Furniture content is a `root` node, so its whole subtree is assigned in one call —
  // and the root itself gets an id, which the bare-array form could never give it.
  for (const f of doc.furniture) assignIds(f.content as unknown as AnyNode);

  // Evidence and provenance were accumulated against node identity; now that ids
  // exist, they are keyed by id. Doing it this way avoids a second traversal per
  // node and keeps id assignment strictly bottom-up.
  materializeSideTables(doc, state);

  // A paragraph that became part of a table is no longer there to point at.
  for (const { node, name, text } of state.pendingTargets) {
    if (node.type === "crossReference" && state.bookmarks.get(name)?.id === undefined) become(node, { type: "text", value: text });
  }

  if (options.normalize !== false) {
    const result = normalize(root, doc.sidecar);
    diagnostics.merge(result.diagnostics);
  }
  pointLinksAtHeadings(root, state);
  // Normalisation can delete nodes and merge text, so ids are stale. Recomputing is cheap;
  // leaving them stale would break the sidecar join.
  assignIds(root);
  for (const { node, name } of state.pendingTargets) {
    const target = node.type === "crossReference" ? state.bookmarks.get(name) : undefined;
    if (typeof target?.id === "string") node["targetId"] = target.id;
  }
  reattachProvenance(doc, state);

  // The document id is the root node's id. Content-addressing the document for free
  // is the point: two parses of the same bytes produce the same document id, and a
  // changed document announces itself without anyone diffing it.
  if (typeof doc.body.id === "string") doc.id = doc.body.id;
  if (typeof doc.body.contentHash === "string") doc.contentHash = doc.body.contentHash;

  doc.diagnostics = diagnostics.all();
  return { document: doc, diagnostics };
}

/**
 * Decides what each link inside the document points at, now that every bookmark is known.
 *
 * A heading can be linked to in Markdown and HTML; a paragraph, a figure or a numbered item
 * cannot. Those become a `crossReference`, which inference turns into a link if it finds the
 * paragraph to be a heading after all, and otherwise into its own words.
 */
function settleTargets(state: ParseState): void {
  let lost = 0;
  for (const { node, name, text } of state.pendingTargets) {
    if (node.type === "footnoteReference") {
      const identifier = state.noteBookmarks.get(name);
      if (identifier !== undefined) {
        node["identifier"] = identifier;
        node["label"] = String(state.citedNotes.indexOf(identifier) + 1);
        continue;
      }
    } else {
      const target = state.bookmarks.get(name);
      if (target?.type === "heading") continue;
      if (target) {
        become(node, { type: "crossReference", targetKey: name, kind: "heading", label: text });
        continue;
      }
    }
    lost += 1;
    become(node, { type: "text", value: text });
  }
  if (lost > 0) {
    state.diagnostics.degraded(
      DiagnosticCode.DOCX_FIELD_AS_TEXT,
      "w:hyperlink",
      `${lost === 1 ? "A link points" : `${lost} links point`} to a place that is not in the document (for example the top of the page, or text that was deleted). The words were kept without the link.`,
    );
  }
}

/** Changes a node in place, because its parent already holds it. */
function become(node: AnyNode, next: AnyNode): void {
  for (const key of Object.keys(node)) if (key !== "id") delete node[key];
  Object.assign(node, next);
}

/** Gives each link to a heading the `#fragment` a Markdown viewer will give that heading. */
function pointLinksAtHeadings(root: AnyNode, state: ParseState): void {
  const slugs = new Map<AnyNode, string>();
  const slug = createSlugger();
  visit(root, (n) => {
    if (n.type === "heading") slugs.set(n, slug(textContent(n)));
  });
  for (const { node, name } of state.pendingTargets) {
    if (node.type !== "link") continue;
    const target = state.bookmarks.get(name);
    const fragment = target ? slugs.get(target) : undefined;
    if (fragment !== undefined) node["url"] = `#${fragment}`;
  }
}

/**
 * Footnotes and endnotes, numbered together in the order the text cites them.
 *
 * Word numbers the two separately and stores each with its own ids, so a footnote and an
 * endnote can both be number 1. Markdown has one kind of note, and giving both the label 1
 * shows the first one's text twice.
 */
function parseNotes(state: ParseState): AnyNode[] {
  const out: AnyNode[] = [];
  const notes = new Map<string, { el: XmlElement; part: string; kind: "footnote" | "endnote" }>();
  for (const [part, kind, prefix] of [[Part.FOOTNOTES, "footnote", "fn"], [Part.ENDNOTES, "endnote", "en"]] as const) {
    const xml = state.pkg.xml(part);
    for (const el of xml ? childrenNamed(xml, kind) : []) {
      // Word also keeps the line drawn above the notes here, marked by a type.
      if (/separator|notice/i.test(attr(el, "type") ?? "")) continue;
      const id = attr(el, "id");
      if (id !== undefined) notes.set(`${prefix}${id}`, { el, part, kind });
    }
  }

  // By index, because a note can cite another, which joins the end of the list as it is read.
  for (let i = 0; i < state.citedNotes.length; i += 1) {
    const identifier = state.citedNotes[i]!;
    const note = notes.get(identifier);
    const locator = note ? `/${note.part}/w:${note.kind}[@w:id='${identifier.slice(2)}']` : undefined;
    const children = note ? state.inPart(note.part, () => parseBlocks(note.el, state, locator!)) : [];
    const node: AnyNode = {
      type: "footnoteDefinition",
      identifier,
      label: String(i + 1),
      ...(note?.kind === "endnote" ? { kind: "endnote" } : {}),
      // A definition with nothing in it still has to exist, or its reference dangles.
      children: children.length > 0 ? children : [{ type: "paragraph", children: [] }],
    };
    if (locator !== undefined) state.locators.set(node, locator);
    out.push(node);
  }

  const uncited = [...notes].filter(([id, n]) => !state.citedNotes.includes(id) && textOf(n.el).trim() !== "").length;
  if (uncited > 0) {
    state.diagnostics.lost(
      DiagnosticCode.DOCX_UNKNOWN_ELEMENT,
      "w:footnote",
      `${uncited === 1 ? "A note is" : `${uncited} notes are`} stored in the file but nothing in the text refers to ${uncited === 1 ? "it" : "them"}, so ${uncited === 1 ? "it was" : "they were"} left out.`,
    );
  }
  return out;
}

/** Comments, read before the body so that the text each one covers can be wrapped as it passes. */
function loadComments(state: ParseState): void {
  const xml = state.pkg.xml(Part.COMMENTS);
  for (const c of xml ? childrenNamed(xml, "comment") : []) {
    const id = attr(c, "id");
    if (id === undefined) continue;
    const locator = `/${Part.COMMENTS}/w:comment[@w:id='${id}']`;
    const children = state.inPart(Part.COMMENTS, () => parseBlocks(c, state, locator));
    if (children.length === 0) continue;
    const record: CommentRecord = { body: rootOf(children), locator };
    const author = attr(c, "author");
    const date = attr(c, "date");
    if (author) record.author = author;
    if (date) record.date = date;
    state.comments.set(id, record);
  }
}

/** Word leaves a comment behind when the text it was on is deleted. Nobody can see it. */
function reportUnanchoredComments(state: ParseState): void {
  const orphans = [...state.comments.keys()].filter((id) => !state.anchoredComments.has(id));
  if (orphans.length === 0) return;
  state.diagnostics.lost(
    DiagnosticCode.DOCX_COMMENT_OMITTED,
    "w:comment",
    `${orphans.length === 1 ? "A comment is" : `${orphans.length} comments are`} stored in the file but attached to no text, so ${orphans.length === 1 ? "it was" : "they were"} left out.`,
  );
}

function reportUndefinedStyles(state: ParseState): void {
  const names = [...state.undefinedStyles];
  if (names.length === 0) return;
  state.diagnostics.degraded(
    DiagnosticCode.DOCX_BROKEN_STYLE_CHAIN,
    "w:pStyle",
    `The document uses ${names.length === 1 ? "a style" : `${names.length} styles`} it does not define (${names.slice(0, 5).join(", ")}${names.length > 5 ? ", ..." : ""}). ` +
      `Headings were recognised by the style's name. Any other formatting the style had is unknown.`,
  );
}

/** Says once that `1.1`, `(a)` and `IV.` become `1.`, which is all Markdown can number with. */
function reportNumbering(state: ParseState): void {
  const labels = state.unusualNumbers.slice(0, 3);
  if (labels.length === 0) return;
  state.diagnostics.degraded(
    DiagnosticCode.DOCX_NUMBERING_AS_LIST,
    "w:numPr",
    `Some lists are numbered in a way Markdown does not have (${labels.map((l) => `"${l}"`).join(", ")}). They became ordinary numbered lists, so check any text that refers to an item by its number.`,
  );
}

/** Headers and footers, by the section and the pages they are for (ADR-0002). */
function parseFurniture(state: ParseState, body: XmlElement): Furniture[] {
  const out: Furniture[] = [];
  const seen = new Set<string>();
  const sections = descendantsNamed(body, "sectPr").filter((s) => childElements(s).length > 0);
  sections.forEach((section, sectionIndex) => {
    for (const reference of childElements(section)) {
      if (reference.local !== "headerReference" && reference.local !== "footerReference") continue;
      const rel = state.relationship(attr(reference, "id"));
      if (!rel || (rel.type !== RelType.HEADER && rel.type !== RelType.FOOTER)) continue;
      const path = resolveTarget(Part.DOCUMENT, rel.target);
      const xml = state.pkg.xml(path);
      // Word writes a part for every kind of page, most of them empty.
      if (!xml || seen.has(path)) continue;
      seen.add(path);
      const children = state.inPart(path, () => parseBlocks(xml, state, `/${path}`));
      if (!children.some((c) => c.type !== "paragraph" || (c.children ?? []).length > 0)) continue;
      const type = attr(reference, "type");
      out.push({
        kind: reference.local === "headerReference" ? "header" : "footer",
        scope: type === "first" ? "firstPage" : type === "even" ? "evenPage" : "default",
        sectionIndex,
        content: rootOf(children),
      });
    }
  });
  return out.sort((a, b) => a.kind.localeCompare(b.kind));
}

function parseMetadata(pkg: OpcPackage): MarkForgeDocument["metadata"] {
  const out: MarkForgeDocument["metadata"] = {};
  const core = pkg.xml(Part.CORE_PROPS);
  if (!core) return out;
  const read = (local: string): string | undefined => {
    const el = childNamed(core, local);
    const t = el ? textOf(el).trim() : "";
    return t.length > 0 ? t : undefined;
  };
  const list = (value: string | undefined): string[] => (value ?? "").split(/[;,]/).map((v) => v.trim()).filter((v) => v !== "");
  const title = read("title");
  const authors = (read("creator") ?? "").split(";").map((v) => v.trim()).filter((v) => v !== "");
  const created = read("created");
  const modified = read("modified");
  const language = read("language");
  const keywords = list(read("keywords"));
  const subject = read("subject");
  const description = read("description");
  if (title) out.title = title;
  if (authors.length > 0) out.authors = authors;
  if (created) out.created = created;
  if (modified) out.modified = modified;
  if (language) out.language = language;
  if (keywords.length > 0) out.keywords = keywords;
  if (subject ?? description) out.custom = { ...(subject ? { subject } : {}), ...(description ? { description } : {}) };
  return out;
}

/**
 * Builds the schema's OOXML locator variant.
 *
 * `locator` is required on every Provenance entry, so a node whose XPath was not
 * tracked still gets one pointing at the part. A locator that says "somewhere in
 * word/document.xml" is weak but true; omitting it would make provenance optional
 * in practice, which is the thing rule A4 exists to prevent.
 */
function toLocator(xpath: string | undefined): Provenance["locator"] {
  return { kind: "ooxml", part: Part.DOCUMENT, xpath: xpath ?? "/w:document/w:body" };
}

/** Moves identity-keyed evidence and provenance onto the id-keyed side tables. */
function materializeSideTables(doc: MarkForgeDocument, state: ParseState): void {
  const attach = (root: AnyNode): void => {
    const walk = (node: AnyNode): void => {
      const id = node.id;
      if (typeof id === "string") {
        const evidence = state.evidence.get(node);
        if (evidence && Object.keys(evidence).length > 0) doc.sidecar[id] = evidence;

        const locator = state.locators.get(node);
        // A4: every node gets provenance, with a locator when one is known.
        doc.provenance[id] = {
          sourceId: SOURCE_ID,
          producedBy: ADAPTER,
          locator: toLocator(locator),
        };
      }
      for (const key of ["children", "body"] as const) {
        const arr = node[key];
        if (Array.isArray(arr)) for (const c of arr) walk(c as AnyNode);
      }
    };
    walk(root);
  };
  attach(doc.body as unknown as AnyNode);
  for (const f of doc.furniture) attach(f.content as unknown as AnyNode);
}

/**
 * After normalisation, ids change and some nodes are gone. Provenance is rebuilt so
 * A4 still holds — a node with no provenance entry would fail the audit, and
 * silently dropping the check would defeat the point of having it.
 */
function reattachProvenance(doc: MarkForgeDocument, state: ParseState): void {
  const next: Record<string, Provenance> = {};
  const nextSidecar: Record<string, StyleEvidence> = {};
  const walk = (node: AnyNode): void => {
    const id = node.id;
    if (typeof id === "string") {
      const evidence = state.evidence.get(node);
      if (evidence && Object.keys(evidence).length > 0) nextSidecar[id] = evidence;
      const existingSidecar = doc.sidecar[id];
      if (existingSidecar) nextSidecar[id] = { ...existingSidecar, ...nextSidecar[id] };
      const locator = state.locators.get(node);
      next[id] = {
        sourceId: SOURCE_ID,
        producedBy: ADAPTER,
        locator: toLocator(locator),
      };
    }
    for (const key of ["children", "body"] as const) {
      const arr = node[key];
      if (Array.isArray(arr)) for (const c of arr) walk(c as AnyNode);
    }
  };
  walk(doc.body as unknown as AnyNode);
  for (const f of doc.furniture) walk(f.content as unknown as AnyNode);
  doc.provenance = next;
  doc.sidecar = nextSidecar;
}
