/**
 * @markforge/render-docx: the document model to DOCX.
 *
 * Two rules from SPEC §4.2:
 *
 *   1. **Named styles only.** Every block has a named style, and a run carries only what its
 *      text means: bold, a link, a superscript. Changing a heading's font is one edit in Word.
 *   2. **Render into a reference document.** Its styles, theme, numbering, headers, footers and
 *      page stay as they are. What it lacks is added; nothing of it is replaced.
 *
 * The writer is our own OOXML emitter rather than the `docx` library (ADR-0004), because rule 2
 * needs to use style ids a reference document defines without redefining them.
 *
 * Where things are: `looks` says what each built-in style looks like, `styles` which style a
 * role gets, `package-parts` keeps the file consistent, `blocks`, `inline`, `tables`, `images`
 * and `notes` write the content, and `context` holds what they share.
 */
import { documentEquations } from "@markforge/math";
import { DiagnosticBag, DiagnosticCode, visit, textContent, type AnyNode, type MarkForgeDocument } from "@markforge/ir";
import { OpcPackage, Part, parseXml, serializeElement } from "@markforge/ooxml";
import { append, closeWithParagraph, renderBlocks, serialize, tableOfContents, type Block, type Flow } from "./blocks.js";
import { Bookmarks, StyleBook, availableStyles, indexHeadings, type RenderContext } from "./context.js";
import { lookFontTable, lookStylesheet, type DocumentLook } from "./looks.js";
import { indexNotes, writeNotes } from "./notes.js";
import { NumberingTable } from "./numbering.js";
import { DECLARATION, DocxPackage, ROOT_NAMESPACES, writeSettings } from "./package-parts.js";
import { coreProperties, customProperties, frontMatterOf, titleBlock } from "./properties.js";
import { addFurniture, sectionFor, textArea, type PageSetup } from "./section.js";
import type { AvailableStyle } from "./styles.js";

const RENDERER = { kind: "adapter" as const, name: "@markforge/render-docx", version: "0.1.0" };

export interface DocxRenderOptions {
  /** The `.docx`/`.dotx` whose styles are used. Required for good output. */
  referenceDoc?: Uint8Array;
  /** IR role → style name or style id. The primary path for third-party templates. */
  styleMap?: Record<string, string>;
  /** What to do when a role has no matching style. */
  onMissingStyle?: "warn" | "error" | "synthesize";
  revisionMode?: "clean" | "showInsertions" | "showAll";
  /** The built-in look, used when there is no reference document. Default `report`. */
  look?: DocumentLook;
  /** Page size, orientation and margins. With a reference document, unset fields stay its own. */
  page?: PageSetup;
  /** Add a table of contents after the title, even when the source does not ask for one. */
  tableOfContents?: boolean;
  /** Write title, subtitle, authors and date from the metadata at the top. Default true. */
  titleBlock?: boolean;
  /** Page numbers in the footer. */
  pageNumbers?: boolean;
  /** Text at the top or bottom of every page. */
  header?: string;
  footer?: string;
}

export interface DocxRenderResult {
  bytes: Uint8Array;
  diagnostics: DiagnosticBag;
}

export function renderDocx(doc: MarkForgeDocument, options: DocxRenderOptions = {}): DocxRenderResult {
  const diagnostics = new DiagnosticBag(RENDERER);
  const look = options.look ?? "report";
  const template = options.referenceDoc ? DocxPackage.fromTemplate(options.referenceDoc, diagnostics) : undefined;
  const pkg = template ?? DocxPackage.create();

  const stylesPath = pkg.partOfKind("styles") ?? Part.STYLES;
  const templateStyles = pkg.xml(stylesPath);
  const stylesheet = templateStyles ?? parseXml(lookStylesheet(look, doc.metadata?.language));
  const styles = new StyleBook(stylesheet, {
    look, diagnostics, styleMap: options.styleMap ?? {}, onMissing: options.onMissingStyle ?? "warn", fromTemplate: templateStyles !== undefined,
  });
  if (!templateStyles) {
    const fonts = lookFontTable(look);
    if (fonts !== undefined && pkg.partOfKind("fontTable") === undefined) pkg.setPart("fontTable", "word/fontTable.xml", fonts);
  }

  const section = sectionFor(pkg.templateSection, options.page);
  const area = textArea(section);
  const body = doc.body as unknown as AnyNode;
  const numberingPath = pkg.partOfKind("numbering");
  const headings: AnyNode[] = [];
  const equations: { key: AnyNode; value: string; display: boolean }[] = [];
  visit(body, (node) => {
    if (node.type === "heading") headings.push(node);
    if ((node.type === "math" || node.type === "inlineMath") && typeof node["value"] === "string") {
      equations.push({ key: node, value: node["value"], display: node.type === "math" || node["display"] === true });
    }
  });
  const ctx: RenderContext = {
    equations: documentEquations(equations),
    doc, pkg, diagnostics, area, styles,
    revisionMode: options.revisionMode ?? "clean",
    numbering: new NumberingTable(numberingPath === undefined ? undefined : pkg.xml(numberingPath)),
    rels: pkg.relationshipsOf(pkg.documentPath),
    headings: new Map(), anchors: new Map(), notes: indexNotes(body, pkg), media: new Map(), bookmarks: new Bookmarks(),
    nextDrawing: 1, nextRevision: 1, nextCode: 1,
    counts: { equations: 0, equationsAsText: 0, comments: 0, controlCharacters: 0 },
  };
  indexHeadings(headings, ctx);

  const blocks = closeWithParagraph(renderBody(body, options, ctx), ctx).map((b) => serialize(b, ctx)).join("");
  writeNotes(ctx);
  addFurniture(section, options, pkg, styles, area);
  ctx.numbering.write(pkg);
  pkg.setPart("styles", stylesPath, stylesheet);
  writeSettings(pkg);
  styles.reportAdded();
  reportCounts(ctx);

  // What was kept of the template may use prefixes only its own document declared.
  const { "mc:Ignorable": alsoIgnorable, ...declared } = pkg.templateNamespaces;
  const namespaces = { ...declared, ...ROOT_NAMESPACES };
  const ignorable = [...new Set(["w14", ...(alsoIgnorable ?? "").split(/\s+/)])].filter((p) => `xmlns:${p}` in namespaces);
  namespaces["mc:Ignorable"] = ignorable.join(" ");
  const attributes = Object.entries(namespaces).map(([k, v]) => ` ${k}="${v}"`).join("");
  pkg.setDocument(`${DECLARATION}<w:document${attributes}>${pkg.background}<w:body>${blocks}${serializeElement(section)}</w:body></w:document>`);

  const custom = customProperties(frontMatterOf(doc));
  return {
    bytes: pkg.toBytes({ core: coreProperties(doc.metadata ?? {}), ...(custom === undefined ? {} : { custom }) }),
    diagnostics,
  };
}

/** The title block, the table of contents if one was asked for, and the text. */
function renderBody(body: AnyNode, options: DocxRenderOptions, ctx: RenderContext): Block[] {
  const flow: Flow = { left: 0, right: ctx.area.width, role: "paragraph" };
  const children = body.children ?? [];
  const out: Block[] = [];

  // Only front matter asks for a title block. A title from anywhere else, such as the properties
  // of a Word file, is not something its author put on the page.
  const meta = ctx.doc.metadata ?? {};
  const wantsTitle = options.titleBlock !== false && frontMatterOf(ctx.doc) !== undefined;
  const contents = options.tableOfContents === true && !children.some((c) => c.type === "tableOfContents");

  const start = children.findIndex((c) => !["yaml", "toml", "definition", "footnoteDefinition"].includes(c.type));
  const opening = children[start];
  const opensWithTitle = opening?.type === "heading" && (opening["resolvedLevel"] ?? opening["depth"]) === 1;
  const sameTitle = opensWithTitle && plain(textContent(opening)) === plain(meta.title ?? "");

  let from = 0;
  if (sameTitle || (contents && opensWithTitle && !(wantsTitle && meta.title))) {
    // The document already begins with its title, so the rest of the block follows that heading.
    append(out, renderBlocks([opening!], flow, ctx), ctx);
    from = start + 1;
  }
  if (wantsTitle) append(out, titleBlock(meta, !sameTitle, ctx), ctx);
  if (contents) append(out, tableOfContents(ctx, { titled: true }), ctx);
  append(out, renderBlocks(children.slice(from), flow, ctx), ctx);
  // Space above a heading separates it from what came before, and here nothing did.
  if (out[0]?.kind === "paragraph" && out[0].role.startsWith("heading:")) out[0].before = 0;
  return out;
}

const plain = (text: string): string => text.replace(/\s+/g, " ").trim().toLowerCase();

function reportCounts(ctx: RenderContext): void {
  const { equations, equationsAsText, comments, controlCharacters } = ctx.counts;
  const many = (n: number, one: string, more = `${one}s`): string => `${n} ${n === 1 ? one : more}`;
  if (equations > 0) {
    ctx.diagnostics.info(
      DiagnosticCode.RENDER_EQUATION_CONVERTED,
      `${many(equations, "equation")} converted to Word's own equation format${equationsAsText > 0 ? `, ${equationsAsText} kept as text` : ""}.`,
    );
  }
  if (comments > 0) {
    ctx.diagnostics.degraded(DiagnosticCode.RENDER_CONSTRUCT_DROPPED, "comment", `${many(comments, "review comment")} left out. The text each was attached to is kept.`);
  }
  if (controlCharacters > 0) {
    ctx.diagnostics.degraded(
      DiagnosticCode.INPUT_CONTROL_CHARACTERS, "text",
      `${many(controlCharacters, "invisible control character")} removed, such as the colour codes in copied terminal output. Word cannot open a file that holds them.`,
    );
  }
}

/**
 * The named styles a reference document defines.
 *
 * Exported for `markforge check --reference-doc` (SPEC §4.2.1), so the command and the renderer
 * cannot disagree about what a template offers.
 */
export function readAvailableStyles(referenceDoc: Uint8Array): AvailableStyle[] {
  return availableStyles(OpcPackage.open(referenceDoc).xml(Part.STYLES));
}

export { lookFontTable, lookStylesheet, type DocumentLook } from "./looks.js";
export type { PageSetup } from "./section.js";
export { reportCoverage, resolveStyle, PANDOC_STYLES, ALL_PANDOC_STYLE_NAMES } from "./styles.js";
export type { AvailableStyle, CoverageReport, StyleResolution, StyleRole } from "./styles.js";
