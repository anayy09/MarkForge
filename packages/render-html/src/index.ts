/**
 * @markforge/render-html: IR to semantic HTML.
 *
 * Semantic, not styled. The IR knows a node is a heading; it does not know it should be
 * 24px. Emitting `<h2>` and letting a stylesheet decide is the same argument as SPEC §4.2's
 * named-styles rule, applied to a different format.
 *
 * Nothing here indents. White space inside `<pre>` is content, and a renderer that pads its
 * output for looks sooner or later pads a line of code.
 */
import {
  DiagnosticBag,
  DiagnosticCode,
  cellSpan,
  createSlugger,
  headerRowCount,
  selectType,
  textContent,
  visit,
  type AnyNode,
  type MarkForgeDocument,
  type Resource,
} from "@markforge/ir";
import { isUnsafeUrl, sanitizeHtml } from "@markforge/adapters-html";
import { collectMacros, isOnlyDefinitions, ommlToTex, replaceReferences, resolveEquations, texToMathml } from "@markforge/math";

export { DEFAULT_STYLESHEET } from "./stylesheet.js";

const RENDERER = { kind: "adapter" as const, name: "@markforge/render-html", version: "0.1.0" };

export interface HtmlRenderOptions {
  /** Emit a full document with `<html>`, `<head>`, and `<body>`. */
  fullDocument?: boolean;
  /** Inlined into a `<style>` element when `fullDocument` is set. */
  stylesheet?: string;
  /** Link to an external stylesheet instead of inlining. */
  stylesheetHref?: string;
  /** `id` attributes on headings, so links to them and the table of contents work. */
  headingIds?: boolean;
  title?: string;
  lang?: string;
}

export interface HtmlRenderResult {
  html: string;
  diagnostics: DiagnosticBag;
}

export function renderHtml(doc: MarkForgeDocument, options: HtmlRenderOptions = {}): HtmlRenderResult {
  const diagnostics = new DiagnosticBag(RENDERER);
  const body = doc.body as unknown as AnyNode;
  const ctx = context(body.children ?? [], diagnostics, options.headingIds ?? true, doc.resources);
  const content = [renderNodes(body.children, ctx), renderNotes(ctx)].filter(Boolean).join("\n");
  finish(ctx);

  if (options.fullDocument === false) return { html: content + "\n", diagnostics };

  const heading = selectType(body, "heading").map((h) => plainText(h)).find((t) => t !== "");
  const title = options.title || doc.metadata.title || heading || "Document";
  const lang = options.lang ?? doc.metadata.language ?? "en";
  const style = options.stylesheetHref
    ? [`<link rel="stylesheet" href="${escapeAttr(options.stylesheetHref)}">`]
    : options.stylesheet
      ? ["<style>", options.stylesheet.replace(/<\/(?=style)/gi, "<\\/"), "</style>"]
      : [];

  const html = [
    "<!doctype html>",
    `<html lang="${escapeAttr(lang)}">`,
    "<head>",
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${escapeText(title)}</title>`,
    ...(doc.metadata.authors ?? []).map((a) => `<meta name="author" content="${escapeAttr(a)}">`),
    ...style,
    "</head>",
    "<body>",
    content,
    "</body>",
    "</html>",
    "",
  ].join("\n");
  return { html, diagnostics };
}

/**
 * Renders a subtree as an HTML fragment.
 *
 * Exists so another renderer can embed real HTML for a construct its own format cannot
 * express: `@markforge/render-md` uses it for merged table cells. Sharing this serializer
 * means the embedded HTML and the HTML we emit standalone cannot drift apart, and
 * `@markforge/adapters-html` reads this exact output back.
 *
 * A fragment goes into a document whose ids it does not know, so headings get none by
 * default. It never holds an empty line, because in Markdown that would end the HTML block.
 */
export function renderHtmlFragment(
  nodes: AnyNode[],
  options: HtmlRenderOptions & { resources?: Record<string, Resource> } = {},
): HtmlRenderResult {
  const diagnostics = new DiagnosticBag(RENDERER);
  const ctx = context(nodes, diagnostics, options.headingIds ?? false, options.resources ?? {});
  const html = [renderNodes(nodes, ctx), renderNotes(ctx)].filter(Boolean).join("\n");
  finish(ctx);
  // An empty line of code keeps its line end, written so that Markdown does not see one.
  return { html: html.replace(/\n([ \t]*)(?=\n)/g, "&#10;$1"), diagnostics };
}

interface Note {
  number: number;
  id: string;
  node: AnyNode;
  references: number;
}

interface Ctx {
  diagnostics: DiagnosticBag;
  headingIds: boolean;
  resources: Record<string, Resource>;
  /** Address of every heading, worked out first because a table of contents comes before them. */
  slugs: Map<AnyNode, string>;
  notes: Map<string, Note>;
  equations: Equations;
  removedHtml: Set<string>;
  comments: number;
  blockedLinks: number;
}

function context(nodes: AnyNode[], diagnostics: DiagnosticBag, headingIds: boolean, resources: Record<string, Resource>): Ctx {
  const root: AnyNode = { type: "root", children: nodes };
  const slug = createSlugger();
  const slugs = new Map(headingIds ? selectType(root, "heading").map((h) => [h, slug(textContent(h))] as const) : []);
  return { diagnostics, headingIds, resources, slugs, notes: numberNotes(root), equations: readEquations(root), removedHtml: new Set(), comments: 0, blockedLinks: 0 };
}

/** What equations share: commands defined in one hold in all, and a label in one is a number in others. */
interface Equations {
  macros: Record<string, string>;
  labels: Record<string, string>;
  /** TeX with its labels turned into numbers. */
  resolved: Map<AnyNode, string>;
}

function readEquations(root: AnyNode): Equations {
  const nodes: AnyNode[] = [];
  visit(root, (n) => {
    if ((n.type === "math" || n.type === "inlineMath") && typeof n["value"] === "string") nodes.push(n);
  });
  if (nodes.length === 0) return { macros: {}, labels: {}, resolved: new Map() };
  const sources = nodes.map((n) => ({ value: n["value"] as string, display: n.type === "math" || n["display"] === true }));
  const { values, labels } = resolveEquations(sources);
  return { macros: collectMacros(sources.map((s) => s.value)), labels, resolved: new Map(nodes.map((n, i) => [n, values[i]!])) };
}

/** Numbers notes in the order a reader meets them. A note nobody cites still has text, so it goes last. */
function numberNotes(root: AnyNode): Map<string, Note> {
  const definitions = new Map<string, AnyNode>();
  for (const d of selectType(root, "footnoteDefinition")) {
    const key = String(d["identifier"] ?? "");
    if (!definitions.has(key)) definitions.set(key, d);
  }
  const notes = new Map<string, Note>();
  const cite = (key: string): void => {
    const node = definitions.get(key);
    if (!node || notes.has(key)) return;
    notes.set(key, { number: notes.size + 1, id: key.replace(/\s+/g, "-"), node, references: 0 });
    // A note may cite another.
    for (const inner of selectType(node, "footnoteReference")) cite(String(inner["identifier"] ?? ""));
  };
  visit(root, (n, at) => {
    if (n.type === "footnoteReference" && !at.ancestors.some((a) => a.type === "footnoteDefinition")) cite(String(n["identifier"] ?? ""));
  });
  for (const key of definitions.keys()) cite(key);
  return notes;
}

function finish(ctx: Ctx): void {
  if (ctx.removedHtml.size > 0) {
    ctx.diagnostics.degraded(
      DiagnosticCode.RENDER_CONSTRUCT_DROPPED, "html",
      `Took out parts of the HTML written in the document that could run code or load another page: ${[...ctx.removedHtml].join(", ")}.`,
    );
  }
  if (ctx.blockedLinks > 0) {
    ctx.diagnostics.degraded(
      DiagnosticCode.RENDER_LINK_BLOCKED, "link",
      `${ctx.blockedLinks === 1 ? "A link was" : `${ctx.blockedLinks} links were`} turned into plain text because the address could run code or open a file on the reader's computer.`,
    );
  }
  if (ctx.comments > 0) {
    ctx.diagnostics.info(DiagnosticCode.DOCX_COMMENT_OMITTED, `Left out ${ctx.comments === 1 ? "a reviewer's comment" : `${ctx.comments} reviewers' comments`}. The text it was attached to is unchanged.`);
  }
}

/**
 * Node types `renderInline` handles. A run of these among blocks, which is what a figure or an
 * unwrapped table cell holds, is one line of text and must not be split at each piece.
 */
const INLINE_TYPES = new Set([
  "text", "strong", "emphasis", "delete", "underline", "insertion", "deletion", "highlight",
  "subscript", "superscript", "smallCaps", "inlineCode", "inlineMath", "break", "link",
  "crossReference", "image", "footnoteReference", "comment", "citation", "linkReference", "imageReference",
]);

function renderNodes(nodes: AnyNode[] | undefined, ctx: Ctx): string {
  const out: string[] = [];
  let run: AnyNode[] = [];
  const flush = (): void => {
    if (run.length > 0) out.push(renderInline(run, ctx));
    run = [];
  };
  for (const n of nodes ?? []) {
    if (INLINE_TYPES.has(n.type) || (n.type === "html" && run.length > 0)) { run.push(n); continue; }
    flush();
    out.push(renderNode(n, ctx));
  }
  flush();
  return out.filter((s) => s.trim() !== "").join("\n");
}

const element = (tag: string, attrs: string, content: string): string =>
  content === "" ? `<${tag}${attrs}></${tag}>` : `<${tag}${attrs}>\n${content}\n</${tag}>`;

function renderNode(node: AnyNode, ctx: Ctx): string {
  const kids = (): string => renderNodes(node.children, ctx);
  const inline = (): string => renderInline(node.children, ctx);

  switch (node.type) {
    case "root":
    case "textBox":
      return kids();

    case "paragraph":
      return `<p>${inline()}</p>`;

    case "heading": {
      // HTML stops at h6. `data-level` keeps the real level so it can be read back.
      const resolved = typeof node["resolvedLevel"] === "number" ? node["resolvedLevel"] : 1;
      const level = Math.min(6, Math.max(1, resolved));
      if (resolved > 6) {
        ctx.diagnostics.degraded(DiagnosticCode.RENDER_DEPTH_CLAMPED, "heading", `A level ${resolved} heading became level 6, the deepest a web page has.`);
      }
      const slug = ctx.slugs.get(node);
      const id = slug !== undefined ? ` id="${escapeAttr(slug)}"` : "";
      const label = typeof node["numberLabel"] === "string" && node["numberLabel"] !== "" ? `${escapeText(node["numberLabel"])} ` : "";
      return `<h${level}${id}${resolved > 6 ? ` data-level="${resolved}"` : ""}>${label}${inline()}</h${level}>`;
    }

    case "blockquote":
      return element("blockquote", "", kids());

    case "list": {
      const items = node.children ?? [];
      const ordered = node["ordered"] === true;
      const start = ordered && typeof node["start"] === "number" && node["start"] !== 1 ? ` start="${node["start"]}"` : "";
      const tasks = items.length > 0 && items.every((i) => typeof i["checked"] === "boolean") ? ' class="contains-task-list"' : "";
      return element(ordered ? "ol" : "ul", start + tasks, items.map((i) => renderItem(i, ctx)).join("\n"));
    }
    case "listItem":
      return renderItem(node, ctx);

    case "code": {
      const lang = typeof node["lang"] === "string" && node["lang"] !== "" ? node["lang"] : undefined;
      const cls = lang ? ` class="language-${escapeAttr(lang.replace(/\s+/g, "-"))}"` : "";
      return `<pre><code${cls}>${escapeText(String(node["value"] ?? ""))}</code></pre>`;
    }

    case "thematicBreak":
      return "<hr>";

    case "table":
      return renderTable(node, ctx);
    case "tableRow":
      return element("tr", "", (node.children ?? []).map((c) => renderCell(c, "td", null, ctx)).join("\n"));

    case "figure":
      return element("figure", "", kids());
    case "caption":
      return `<figcaption>${inline()}</figcaption>`;

    case "admonition":
      return renderAdmonition(node, ctx);

    case "descriptionList":
      return element("dl", "", kids());
    case "descriptionTerm":
      return `<dt>${inline()}</dt>`;
    case "descriptionDetails": {
      const only = node.children?.length === 1 && node.children[0]!.type === "paragraph" ? node.children[0]! : undefined;
      return only ? `<dd>${renderInline(only.children, ctx)}</dd>` : element("dd", "", kids());
    }

    case "math": {
      const tex = String(node["value"] ?? "");
      // TeX prints nothing for a block that only defines commands.
      if (isOnlyDefinitions(tex)) return "";
      return `<div class="math math-display">${renderMath(tex, true, ctx, ctx.equations.resolved.get(node))}</div>`;
    }

    case "equationBlock": {
      // Only an equation that could not be read as TeX arrives like this, but another try is cheap.
      const source = String(node["source"] ?? "");
      if (node["notation"] === "tex") return `<div class="math math-display">${renderMath(source, true, ctx)}</div>`;
      const tex = node["notation"] === "omml" ? ommlToTex(source) : undefined;
      if (tex?.ok) return `<div class="math math-display">${renderMath(tex.value, true, ctx)}</div>`;
      const letters = source.replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim();
      equationAsText(ctx, letters, tex ? tex.reason : "its notation is not known");
      return `<div class="math math-display"><code>${escapeText(letters)}</code></div>`;
    }

    case "footnoteDefinition":
      // Written at the end, by `renderNotes`.
      return "";

    case "tableOfContents":
      return renderContents(node, ctx);

    case "html":
      return rawHtml(node, ctx);

    case "pageBreak":
      return `<div class="page-break" style="break-after: page"></div>`;

    case "columnBreak":
      // A page has one column.
      return "";

    case "yaml":
    case "toml":
    case "definition":
      // Neither is text: the first two fill the page's title and author, and the links that
      // used the third already carry its address.
      return "";

    case "unknown":
      return renderUnknown(node, "div", ctx);

    case "section":
    case "slide":
    case "sheet":
      return element("section", "", kids());

    default:
      if (Array.isArray(node.children)) return kids();
      dropped(node, ctx);
      return "";
  }
}

function dropped(node: AnyNode, ctx: Ctx): void {
  const text = typeof node["value"] === "string" ? node["value"] : "";
  ctx.diagnostics.lost(DiagnosticCode.RENDER_CONSTRUCT_DROPPED, node.type, `Something in the document has no place in a web page and was left out${text ? `: ${text.slice(0, 80)}` : "."}`);
}

function renderUnknown(node: AnyNode, tag: "div" | "span", ctx: Ctx): string {
  if (node["renderHint"] === "drop") return "";
  const raw = String(node["raw"] ?? "");
  // Markup from inside a Word file means nothing to a reader; words do.
  const text = node["rawIsResourceId"] === true || /^\s*</.test(raw) ? "" : raw;
  const what = String(node["construct"] ?? "unknown");
  ctx.diagnostics.degraded(
    DiagnosticCode.RENDER_CONSTRUCT_DROPPED, what,
    text.trim() === "" ? "A part of the document could not be shown in a web page and was left out." : `A part of the document could not be converted, so only its text is shown: ${text.trim().slice(0, 80)}`,
  );
  return text.trim() === "" ? "" : `<${tag} data-markforge-unknown="${escapeAttr(what)}">${escapeText(text)}</${tag}>`;
}

function renderItem(item: AnyNode, ctx: Ctx): string {
  const children = item.children ?? [];
  const checked = item["checked"];
  const box = typeof checked === "boolean" ? `<input type="checkbox" disabled${checked ? " checked" : ""}> ` : "";
  const value = typeof item["restartsAt"] === "number" ? ` value="${item["restartsAt"]}"` : "";
  const attrs = `${typeof checked === "boolean" ? ' class="task-list-item"' : ""}${value}`;
  const first = children[0];
  if (first?.type !== "paragraph") return element("li", attrs, [box.trim(), renderNodes(children, ctx)].filter(Boolean).join("\n"));

  // One paragraph, alone or above a nested list, is the item's own line and not a paragraph in it.
  const text = box + renderInline(first.children, ctx);
  if (children.filter((c) => c.type === "paragraph").length > 1) return element("li", attrs, [`<p>${text}</p>`, renderNodes(children.slice(1), ctx)].filter(Boolean).join("\n"));
  const rest = renderNodes(children.slice(1), ctx);
  return `<li${attrs}>${text}${rest === "" ? "" : `\n${rest}\n`}</li>`;
}

const ALERT_LABELS = new Map([["note", "Note"], ["tip", "Tip"], ["important", "Important"], ["warning", "Warning"], ["caution", "Caution"]]);

function renderAdmonition(node: AnyNode, ctx: Ctx): string {
  const kind = String(node["kind"] ?? "note");
  const custom = typeof node["customKind"] === "string" && node["customKind"] !== "" ? node["customKind"] : undefined;
  const name = kind === "custom" ? custom ?? "note" : kind;
  const label = String(node["title"] ?? "") || ALERT_LABELS.get(name) || name.charAt(0).toUpperCase() + name.slice(1);
  const content = [`<p class="admonition-title">${escapeText(label)}</p>`, renderNodes(node.children, ctx)].filter(Boolean).join("\n");
  return element("aside", ` class="admonition admonition-${escapeAttr(name.toLowerCase().replace(/[^\w-]+/g, "-"))}"`, content);
}

// --- Tables -----------------------------------------------------------------------------

/** Block types that mean a cell cannot be written on one line. */
const CELL_BLOCK_TYPES = new Set([
  "paragraph", "heading", "list", "blockquote", "code", "table", "thematicBreak", "figure", "caption",
  "admonition", "descriptionList", "equationBlock", "math", "tableOfContents", "pageBreak", "textBox",
]);

function renderTable(node: AnyNode, ctx: Ctx): string {
  const rows = node.children ?? [];
  const align = Array.isArray(node["align"]) ? (node["align"] as (string | null)[]) : [];
  const headerRows = headerRowCount(node);
  /** For each column, how many more rows a cell from above still covers. */
  const covered: number[] = [];
  const render = (row: AnyNode, header: boolean): string => {
    let column = 0;
    const cells = (row.children ?? []).map((cell) => {
      while ((covered[column] ?? 0) > 0) column++;
      const { rowSpan, colSpan, isHeader } = cellSpan(cell);
      const side = colSpan === 1 ? align[column] ?? null : null;
      for (let i = 0; i < Math.min(colSpan, 1000); i++) covered[column + i] = rowSpan;
      column += colSpan;
      return renderCell(cell, header || isHeader ? "th" : "td", side, ctx);
    });
    for (let i = 0; i < covered.length; i++) covered[i] = Math.max(0, (covered[i] ?? 0) - 1);
    return element("tr", "", cells.join("\n"));
  };
  const parts: string[] = [];
  const head = rows.slice(0, headerRows).map((r) => render(r, true));
  const body = rows.slice(headerRows).map((r) => render(r, false));
  if (head.length > 0) parts.push(element("thead", "", head.join("\n")));
  if (body.length > 0) parts.push(element("tbody", "", body.join("\n")));
  return element("table", "", parts.join("\n"));
}

/**
 * A cell holds either text directly (the shape Markdown produces) or blocks (Word and
 * PowerPoint). Both are legal, and treating one as the other once rendered every Markdown
 * table with empty cells.
 */
function renderCell(cell: AnyNode, tag: "td" | "th", align: string | null, ctx: Ctx): string {
  const { rowSpan, colSpan } = cellSpan(cell);
  const attrs = [
    rowSpan > 1 ? ` rowspan="${rowSpan}"` : "",
    colSpan > 1 ? ` colspan="${colSpan}"` : "",
    align === "left" || align === "right" || align === "center" ? ` style="text-align: ${align}"` : "",
  ].join("");
  const children = cell.children ?? [];
  const only = children.length === 1 && children[0]!.type === "paragraph" ? children[0]!.children : undefined;
  const content = only
    ? renderInline(only, ctx)
    : children.some((c) => CELL_BLOCK_TYPES.has(c.type)) ? renderNodes(children, ctx) : renderInline(children, ctx);
  return `<${tag}${attrs}>${content}</${tag}>`;
}

// --- Footnotes and contents -------------------------------------------------------------

function renderNotes(ctx: Ctx): string {
  if (ctx.notes.size === 0) return "";
  const items = [...ctx.notes.values()].map((note) => [note, renderNodes(note.node.children, ctx)] as const);
  const list = items.map(([note, content]) => {
    const back = Array.from({ length: note.references }, (_, i) =>
      `<a class="footnote-back" href="#${escapeAttr(refId(note, i))}" role="doc-backlink" aria-label="Back to where note ${note.number} is cited">\u21a9\ufe0e</a>`).join(" ");
    // The way back belongs at the end of the note's last line, not on a line of its own.
    const body = back === "" ? content : content.endsWith("</p>") ? `${content.slice(0, -4)} ${back}</p>` : `${content}\n<p>${back}</p>`;
    return element("li", ` id="fn-${escapeAttr(note.id)}"`, body);
  });
  return element("section", ' class="footnotes" role="doc-endnotes"', element("ol", "", list.join("\n")));
}

const refId = (note: Note, index: number): string => `fnref-${note.id}${index === 0 ? "" : `-${index + 1}`}`;

function renderReference(node: AnyNode, ctx: Ctx): string {
  const key = String(node["identifier"] ?? "");
  const note = ctx.notes.get(key);
  if (!note) {
    // A fragment does not hold the notes, so the label is all there is to show.
    return `<sup class="footnote-ref"><a href="#fn-${escapeAttr(key.replace(/\s+/g, "-"))}">${escapeText(String(node["label"] ?? key))}</a></sup>`;
  }
  const id = refId(note, note.references++);
  return `<sup class="footnote-ref"><a href="#fn-${escapeAttr(note.id)}" id="${escapeAttr(id)}" role="doc-noteref">${note.number}</a></sup>`;
}

function renderContents(node: AnyNode, ctx: Ctx): string {
  const min = typeof node["minLevel"] === "number" ? node["minLevel"] : 1;
  const max = typeof node["maxLevel"] === "number" ? node["maxLevel"] : 3;
  const levelOf = (h: AnyNode): number => Number(h["resolvedLevel"] ?? 1);
  const entries = [...ctx.slugs].filter(([h]) => levelOf(h) >= min && levelOf(h) <= max && plainText(h) !== "");
  if (entries.length === 0) return "";
  const build = (from: number, to: number): string => {
    const items: string[] = [];
    for (let i = from; i < to; ) {
      let end = i + 1;
      while (end < to && levelOf(entries[end]![0]) > levelOf(entries[i]![0])) end++;
      const [h, slug] = entries[i]!;
      const nested = end > i + 1 ? `\n${build(i + 1, end)}\n` : "";
      items.push(`<li><a href="#${escapeAttr(slug)}">${escapeText(plainText(h))}</a>${nested}</li>`);
      i = end;
    }
    return element("ul", "", items.join("\n"));
  };
  const marker = typeof node["marker"] === "string" ? ` data-marker="${escapeAttr(node["marker"])}"` : "";
  return element("nav", ` class="toc" role="doc-toc"${marker}`, build(0, entries.length));
}

// --- Inline -----------------------------------------------------------------------------

function renderInline(nodes: AnyNode[] | undefined, ctx: Ctx): string {
  return (nodes ?? []).map((n) => renderInlineNode(n, ctx)).join("");
}

function renderInlineNode(n: AnyNode, ctx: Ctx): string {
  const kids = (): string => renderInline(n.children, ctx);
  const dated = typeof n["date"] === "string" ? ` datetime="${escapeAttr(n["date"])}"` : "";
  switch (n.type) {
    case "text": return escapeText(replaceReferences(String(n["value"] ?? ""), ctx.equations.labels));
    case "strong": return `<strong>${kids()}</strong>`;
    case "emphasis": return `<em>${kids()}</em>`;
    case "delete": return `<del>${kids()}</del>`;
    case "underline": return `<u>${kids()}</u>`;
    case "insertion": return `<ins${dated}>${kids()}</ins>`;
    case "deletion": return `<del${dated}>${kids()}</del>`;
    case "highlight": return `<mark>${kids()}</mark>`;
    case "subscript": return `<sub>${kids()}</sub>`;
    case "superscript": return `<sup>${kids()}</sup>`;
    case "smallCaps": return `<span style="font-variant: small-caps">${kids()}</span>`;
    case "inlineCode": return `<code>${escapeText(String(n["value"] ?? ""))}</code>`;
    case "inlineMath": return renderMath(String(n["value"] ?? ""), n["display"] === true, ctx, ctx.equations.resolved.get(n));
    case "break": return "<br>\n";
    case "link": {
      const url = String(n["url"] ?? "");
      if (isUnsafeUrl(url)) { ctx.blockedLinks++; return kids(); }
      const title = n["title"] ? ` title="${escapeAttr(String(n["title"]))}"` : "";
      return `<a href="${escapeAttr(url)}"${title}>${kids()}</a>`;
    }
    case "crossReference": {
      const text = kids() || escapeText(String(n["label"] ?? n["targetKey"] ?? ""));
      return n["targetKey"] ? `<a href="#${escapeAttr(String(n["targetKey"]))}">${text}</a>` : text;
    }
    case "image": return renderImage(n, ctx);
    case "footnoteReference": return renderReference(n, ctx);
    case "comment":
      // The commented words are body text. The remark and its author's name are not for readers.
      ctx.comments++;
      return kids();
    case "citation":
      return escapeText(`[${[n["prefix"], ((n["keys"] as string[] | undefined) ?? []).join("; "), n["suffix"]].filter(Boolean).join(" ")}]`);
    case "linkReference":
      return kids();
    case "imageReference":
      return escapeText(String(n["alt"] ?? n["label"] ?? ""));
    case "html": return rawHtml(n, ctx);
    case "unknown": return renderUnknown(n, "span", ctx);
    default:
      if (Array.isArray(n.children)) return kids();
      dropped(n, ctx);
      return "";
  }
}

/** Picture formats a browser can show. Word files also hold EMF, WMF and TIFF, which none can. */
const SHOWN = new Set(["image/png", "image/jpeg", "image/gif", "image/webp", "image/svg+xml", "image/bmp", "image/avif", "image/x-icon"]);

function renderImage(n: AnyNode, ctx: Ctx): string {
  const resource = typeof n["resourceId"] === "string" ? ctx.resources[n["resourceId"]] : undefined;
  const alt = typeof n["alt"] === "string" ? n["alt"] : undefined;
  let src = typeof n["url"] === "string" ? n["url"] : "";
  if (resource?.data !== undefined && src === "") {
    if (!SHOWN.has(resource.mediaType)) {
      ctx.diagnostics.lost(DiagnosticCode.IMAGE_FORMAT_UNSUPPORTED, "image", `A picture${alt ? ` (${alt})` : ""} is in the ${resource.mediaType.replace(/^image\/(?:x-)?/, "").toUpperCase()} format, which browsers cannot show. Its description is shown instead. Save it as PNG in the original document to keep it.`);
      return `<em>${escapeText(alt || "Picture")}</em>`;
    }
    src = `data:${resource.mediaType};base64,${resource.data}`;
  }
  if (src === "" || isUnsafeUrl(src, true)) {
    ctx.diagnostics.lost(DiagnosticCode.IMAGE_NOT_LOADED, "image", `A picture${alt ? ` (${alt})` : ""} has no usable file or address, so its description is shown instead.`);
    return `<em>${escapeText(alt || "Picture")}</em>`;
  }
  const stated = { w: n["widthPx"], h: n["heightPx"] };
  const natural = stated.w === undefined && stated.h === undefined ? { w: resource?.widthPx, h: resource?.heightPx } : stated;
  const size = (name: string, v: unknown): string => (typeof v === "number" && v > 0 ? ` ${name}="${Math.round(v)}"` : "");
  // Absent alt and empty alt differ: empty declares the picture decoration, absent says nothing.
  const described = alt !== undefined ? ` alt="${escapeAttr(alt)}"` : "";
  const title = n["title"] ? ` title="${escapeAttr(String(n["title"]))}"` : "";
  return `<img src="${escapeAttr(src)}"${described}${title}${size("width", natural.w)}${size("height", natural.h)}>`;
}

/**
 * MathML, which browsers typeset with no script. The TeX travels inside it as an annotation,
 * the standard place, so that copying or converting the page back gives the author's own source.
 */
function renderMath(tex: string, display: boolean, ctx: Ctx, resolved = tex): string {
  const result = texToMathml(resolved, { display, macros: ctx.equations.macros });
  if (!result.ok) {
    equationAsText(ctx, tex, result.reason);
    const mark = display ? "$$" : "$";
    return `<code class="math-source">${escapeText(`${mark}${tex}${mark}`)}</code>`;
  }
  const open = result.value.indexOf(">") + 1;
  const close = result.value.lastIndexOf("</math>");
  if (open === 0 || close < open) return result.value;
  return `${result.value.slice(0, open)}<semantics><mrow>${result.value.slice(open, close)}</mrow>` +
    `<annotation encoding="application/x-tex">${escapeText(tex)}</annotation></semantics>${result.value.slice(close)}`;
}

function equationAsText(ctx: Ctx, source: string, reason: string): void {
  ctx.diagnostics.degraded(DiagnosticCode.RENDER_EQUATION_AS_TEXT, "equation", `An equation could not be typeset, so its source is shown: ${source.slice(0, 80)}. Reason: ${reason}`);
}

function rawHtml(node: AnyNode, ctx: Ctx): string {
  const { html, removed } = sanitizeHtml(String(node["value"] ?? ""));
  for (const r of removed) ctx.removedHtml.add(r);
  return html;
}

// --- Text -------------------------------------------------------------------------------

/** Escapes text content. Quotes are safe outside attributes. */
function escapeText(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function escapeAttr(s: string): string {
  return escapeText(s).replace(/"/g, "&quot;");
}

const plainText = (node: AnyNode): string => textContent(node).replace(/\s+/g, " ").trim();
