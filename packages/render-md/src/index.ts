/**
 * @markforge/render-md: IR to Markdown, and `fmt`.
 *
 * Two jobs that are easy to confuse. `renderMarkdown` writes Markdown for a document that came
 * from somewhere else, so every character is ours to choose (`stringify.ts`). `formatMarkdown`
 * tidies a file somebody wrote, so almost none are (`format.ts`).
 *
 * What Markdown cannot say goes to the nearest thing it can, and the caller is told. Nothing
 * internal is ever written into the output: a comment about a construct we could not handle is
 * a thing for the user to delete.
 */
import {
  DiagnosticBag,
  DiagnosticCode,
  cellSpan,
  createSlugger,
  fromBase64,
  textContent,
  visit,
  type AnyNode,
  type MarkForgeDocument,
} from "@markforge/ir";
import { isAllowedLink, renderHtmlFragment } from "@markforge/render-html";
import { resolveFlavor, type FlavorPreset } from "./flavors.js";
import { canTouch, stringify } from "./stringify.js";

const RENDERER = { kind: "adapter" as const, name: "@markforge/render-md", version: "0.1.0" };

export interface MarkdownRenderOptions {
  /** Which Markdown to write: `gfm`, `commonmark` or `obsidian`. See `flavors.ts`. */
  flavor?: string;
  /** ATX (`#`) or Setext (`===`) headings. ATX round-trips at every level. */
  headings?: "atx" | "setext";
  bullet?: "-" | "*" | "+";
  emphasis?: "_" | "*";
  strong?: "_" | "*";
  fence?: "`" | "~";
  /** `one` keeps list indentation at one space past the marker. */
  listIndent?: "one" | "tab" | "mixed";
  /** What to do with tracked changes (SPEC section 7), as in the Word and PDF writers. */
  revisionMode?: "clean" | "showInsertions" | "showAll";
  /**
   * How to write a table a pipe table cannot hold: merged cells, or a list, code or a table in
   * a cell. `auto` writes those as HTML and the rest as pipes, `gfm` flattens them into pipes
   * and says so, `html` writes every table as HTML.
   */
  tables?: "auto" | "gfm" | "html";
  /**
   * What to do with pictures carried by the document. `files` returns them as `assets` and
   * links to them; `embed` writes `data:` addresses; `omit` keeps only the description.
   */
  images?: "files" | "embed" | "omit";
  /** Folder name for `images: "files"`, relative to the Markdown. */
  imageDir?: string;
  /** Write reviewer comments as HTML comments. Off by default: they name people. */
  comments?: boolean;
  /** `omit` drops page breaks, which Markdown has no word for; `rule` writes a rule. */
  pageBreaks?: "omit" | "rule";
}

/** A file written beside the Markdown, at a path relative to it. */
export interface OutputAsset {
  path: string;
  bytes: Uint8Array;
  mediaType: string;
}

export interface MarkdownRenderResult {
  markdown: string;
  /** Pictures the Markdown links to. Empty unless the document carries image bytes. */
  assets: OutputAsset[];
  diagnostics: DiagnosticBag;
}

export const DEFAULT_MD_OPTIONS: Required<MarkdownRenderOptions> = {
  flavor: "gfm",
  headings: "atx",
  bullet: "-",
  emphasis: "_",
  strong: "*",
  fence: "`",
  listIndent: "one",
  revisionMode: "clean",
  tables: "auto",
  images: "files",
  imageDir: "media",
  comments: false,
  pageBreaks: "omit",
};

export function renderMarkdown(
  doc: MarkForgeDocument,
  options: MarkdownRenderOptions = {},
): MarkdownRenderResult {
  const preset = resolveFlavor(options.flavor);
  // Preset first, explicit options second: a flavour is a default rather than a lock.
  const opts = { ...DEFAULT_MD_OPTIONS, ...preset.stringify, ...options } as Required<MarkdownRenderOptions>;
  const body = doc.body as unknown as AnyNode;
  const ctx: Context = {
    doc,
    opts,
    preset,
    diagnostics: new DiagnosticBag(RENDERER),
    counts: new Map(),
    headings: headingsOf(body),
    assets: new Map(),
  };

  const markdown = stringify({ type: "root", children: blocks(body.children ?? [], ctx) }, opts);
  reportCounts(ctx);
  return { markdown, diagnostics: ctx.diagnostics, assets: [...ctx.assets.values()] };
}

interface HeadingTarget {
  node: AnyNode;
  slug: string;
  level: number;
}

interface Context {
  doc: MarkForgeDocument;
  opts: Required<MarkdownRenderOptions>;
  preset: FlavorPreset;
  diagnostics: DiagnosticBag;
  /** Things said once per document rather than once per occurrence. */
  counts: Map<Counted, number>;
  headings: HeadingTarget[];
  assets: Map<string, OutputAsset>;
}

function headingsOf(body: AnyNode): HeadingTarget[] {
  const slug = createSlugger();
  const out: HeadingTarget[] = [];
  visit(body, (node) => {
    if (node.type !== "heading") return;
    out.push({ node, slug: slug(textContent(node)), level: Number(node["resolvedLevel"] ?? node["depth"] ?? 1) });
  });
  return out;
}

/** What is reported once with a count. `true` means the reader of the Markdown misses something. */
const COUNTED = {
  pageBreak: [false, DiagnosticCode.RENDER_CONSTRUCT_DROPPED, (n: number) => `Left out ${n} page or column break(s): Markdown has no pages.`],
  comment: [true, DiagnosticCode.DOCX_COMMENT_OMITTED, (n: number) => `Left out ${n} reviewer comment(s). The text they were attached to is unchanged.`],
  deletion: [true, DiagnosticCode.RENDER_CONSTRUCT_DROPPED, (n: number) => `Left out ${n} piece(s) of text marked as deleted in tracked changes.`],
  smallCaps: [true, DiagnosticCode.RENDER_CONSTRUCT_DROPPED, (n: number) => `Wrote ${n} piece(s) of small capitals as ordinary text: Markdown has no small capitals.`],
  headingNumber: [true, DiagnosticCode.RENDER_CONSTRUCT_DROPPED, (n: number) => `Left out the automatic numbers of ${n} heading(s), such as 3.2: Markdown does not number headings.`],
  textBox: [false, DiagnosticCode.RENDER_CONSTRUCT_DROPPED, (n: number) => `Wrote ${n} text box(es) as quotes, at the place where they are anchored.`],
  pictureOmitted: [true, DiagnosticCode.RENDER_CONSTRUCT_DROPPED, (n: number) => `Left out ${n} picture(s), as asked, and kept their descriptions.`],
  taskState: [true, DiagnosticCode.RENDER_CONSTRUCT_DROPPED, (n: number) => `Wrote ${n} task box(es) as the characters \u2610 and \u2611: this Markdown flavour has no task lists.`],
  footnote: [true, DiagnosticCode.RENDER_CONSTRUCT_DROPPED, (n: number) => `Wrote ${n} footnote reference(s) as "(note 1)" with the notes as paragraphs: this Markdown flavour has no footnotes.`],
  math: [true, DiagnosticCode.RENDER_EQUATION_AS_TEXT, (n: number) => `Wrote ${n} equation(s) as code: this Markdown flavour has no equations.`],
  strikethrough: [false, DiagnosticCode.RENDER_CONSTRUCT_DROPPED, (n: number) => `Wrote ${n} struck-out piece(s) of text with an HTML tag: this Markdown flavour has no strikethrough.`],
  blockedLink: [true, DiagnosticCode.RENDER_LINK_BLOCKED, (n: number) => `Turned ${n} link(s) into plain text because the address is not a web, mail or phone address or a place next to the document, so opening it could run a program or open a file on the reader's computer.`],
  equationText: [true, DiagnosticCode.RENDER_EQUATION_AS_TEXT, (n: number) => `Wrote ${n} equation(s) as plain text because they could not be converted. Check them against the original.`],
} as const satisfies Record<string, readonly [boolean, string, (n: number) => string]>;
type Counted = keyof typeof COUNTED;

const tally = (ctx: Context, what: Counted): void => void ctx.counts.set(what, (ctx.counts.get(what) ?? 0) + 1);

function reportCounts(ctx: Context): void {
  for (const [what, n] of ctx.counts) {
    const [lossy, code, message] = COUNTED[what];
    // The construct name is what `--strict` output and the flavour gate filter on.
    const construct = what === "footnote" ? "footnoteReference" : what;
    ctx.diagnostics.add({ code, severity: lossy ? "warning" : "info", lossy, construct, message: message(n) });
  }
}

const at = (node: AnyNode): { nodeId?: string } => (typeof node.id === "string" ? { nodeId: node.id } : {});
const text = (value: string): AnyNode => ({ type: "text", value });
const raw = (value: string): AnyNode => ({ type: "raw", value });
const paragraph = (children: AnyNode[]): AnyNode => ({ type: "paragraph", children });

// ------------------------------------------------------------------------------- blocks

const BLOCKS = new Set([
  "paragraph", "heading", "blockquote", "list", "code", "thematicBreak", "definition", "table", "footnoteDefinition",
  "yaml", "toml", "math", "section", "figure", "captionedFigure", "caption", "admonition", "equationBlock", "descriptionList",
  "textBox", "tableOfContents", "pageBreak", "columnBreak", "slide", "sheet", "tableRow", "tableCell",
]);

/**
 * Converts the children of a block container.
 *
 * Loose text among blocks gets a paragraph. An inline node left at this level makes the
 * library write the whole document as one line, which has happened twice.
 */
function blocks(nodes: AnyNode[], ctx: Context): AnyNode[] {
  const out: AnyNode[] = [];
  let loose: AnyNode[] = [];
  const flush = (): void => {
    const children = phrasing(loose, ctx);
    loose = [];
    if (children.length > 0) out.push(paragraph(children));
  };
  for (const node of nodes) {
    const isBlock = BLOCKS.has(node.type) || (node.type === "html" && !/^<\/?[a-z][^>]*>$/i.test(String(node["value"])));
    if (!isBlock) {
      loose.push(node);
      continue;
    }
    flush();
    out.push(...block(node, ctx));
  }
  flush();
  return out;
}

function block(node: AnyNode, ctx: Context): AnyNode[] {
  const { diagnostics, opts, preset } = ctx;
  const children = node.children ?? [];
  const inside = (): AnyNode[] => blocks(children, ctx);

  switch (node.type) {
    case "paragraph": {
      const content = phrasing(children, ctx);
      return content.length > 0 ? [paragraph(content)] : [];
    }

    case "heading": {
      const level = Number(node["resolvedLevel"] ?? node["depth"] ?? 1);
      if (level > 6) {
        diagnostics.degraded(
          DiagnosticCode.RENDER_DEPTH_CLAMPED,
          "heading",
          `A level ${level} heading was written at level 6, the deepest Markdown has.`,
          at(node),
        );
      }
      if (typeof node["numberLabel"] === "string") tally(ctx, "headingNumber");
      const content = phrasing(children, ctx);
      return content.length > 0 ? [{ type: "heading", depth: Math.min(6, Math.max(1, level)), children: content }] : [];
    }

    case "blockquote": case "textBox": {
      if (node.type === "textBox") tally(ctx, "textBox");
      const content = inside();
      return content.length > 0 ? [{ type: "blockquote", children: content }] : [];
    }

    case "list": {
      const items = children.map((item) => {
        const content = blocks(item.children ?? [], ctx);
        const checked = item["checked"];
        // One blank line makes the whole item loose when it is read back, so write it that way.
        const spread = item["spread"] === true || content.some((c, i) => i > 0 && !canTouch(content[i - 1]!, c));
        if (typeof checked !== "boolean") return { type: "listItem", spread, children: content };
        if (preset.syntax.taskLists) {
          // The box is written before a paragraph, so an item that has none needs one.
          if (content[0]?.type !== "paragraph") content.unshift(paragraph([raw("")]));
          return { type: "listItem", checked, spread, children: content };
        }
        tally(ctx, "taskState");
        const box = text(checked ? "\u2611 " : "\u2610 ");
        if (content[0]?.type === "paragraph") content[0] = paragraph([box, ...(content[0].children ?? [])]);
        else content.unshift(paragraph([box]));
        return { type: "listItem", spread, children: content };
      });
      if (items.length === 0) return [];
      return [{
        type: "list",
        ordered: node["ordered"] === true,
        ...(typeof node["start"] === "number" ? { start: node["start"] } : {}),
        spread: node["spread"] === true,
        children: items,
      }];
    }

    case "code":
      return [{ type: "code", lang: node["lang"] ?? null, meta: node["meta"] ?? null, value: node["value"] ?? "" }];

    case "thematicBreak":
      return [{ type: "thematicBreak" }];

    case "definition":
      return [{ type: "definition", identifier: node["identifier"], label: node["label"], url: node["url"], title: node["title"] }];

    case "table":
      return [table(node, ctx)];

    case "footnoteDefinition": {
      const label = String(node["label"] ?? node["identifier"] ?? "1");
      const content = inside();
      if (preset.syntax.footnotes) return [{ type: "footnoteDefinition", identifier: node["identifier"], label, children: content }];
      const lead = text(`Note ${label}: `);
      return content[0]?.type === "paragraph" ? [paragraph([lead, ...(content[0].children ?? [])]), ...content.slice(1)] : [paragraph([lead]), ...content];
    }

    case "yaml": case "toml":
      if (preset.syntax.frontMatter) return [{ type: node.type, value: node["value"] ?? "" }];
      diagnostics.degraded(
        DiagnosticCode.RENDER_CONSTRUCT_DROPPED,
        node.type,
        `${preset.displayName} has no settings block, so the one at the top of the file was written as a code block.`,
        at(node),
      );
      return [{ type: "code", lang: node.type, value: node["value"] ?? "" }];

    case "math":
      if (preset.syntax.math) return [{ type: "math", value: node["value"] ?? "" }];
      tally(ctx, "math");
      return [{ type: "code", lang: "math", value: node["value"] ?? "" }];

    case "equationBlock": {
      const source = String(node["source"] ?? node["value"] ?? "");
      if ((node["notation"] ?? "tex") === "tex") return source.trim() === "" ? [] : block({ type: "math", value: source }, ctx);
      const content = equationText(source, ctx);
      return content.length > 0 ? [paragraph(content)] : [];
    }

    case "section": case "slide": case "sheet":
      return inside();

    // The picture and its caption are separate paragraphs. They used to share one, on one line.
    case "figure": case "captionedFigure": {
      const content = inside();
      const [first, caption] = content;
      const picture = first?.type === "paragraph" && first.children?.length === 1 ? first.children[0]! : undefined;
      // A picture described as "Figure 2: ..." gets that as its caption when it is read.
      const repeats = content.length === 2 && picture?.type === "image" && /^fig/i.test(String(picture["alt"])) && textContent(caption!) === picture["alt"];
      return repeats ? [first!] : content;
    }

    case "caption": {
      const content = phrasing(children, ctx);
      const label = typeof node["numberLabel"] === "string" ? node["numberLabel"].trim() : "";
      if (label !== "" && !textContent(node).trim().startsWith(label)) content.unshift(text(content.length > 0 ? `${label}: ` : label));
      return content.length > 0 ? [paragraph(content)] : [];
    }

    case "admonition":
      return [admonition(node, inside(), ctx)];

    case "descriptionList": {
      diagnostics.info(
        DiagnosticCode.RENDER_CONSTRUCT_DROPPED,
        "Wrote a list of definitions as HTML, which Markdown viewers show correctly: Markdown has no syntax for one.",
        { construct: "descriptionList", ...at(node) },
      );
      return [html(node, ctx)];
    }

    case "tableOfContents":
      return tableOfContents(node, ctx);

    case "pageBreak": case "columnBreak":
      if (opts.pageBreaks === "rule") return [{ type: "thematicBreak" }];
      tally(ctx, "pageBreak");
      return [];

    // Block HTML in the tree. The Markdown reader leaves none, but other producers may.
    case "html":
      return [{ type: "html", value: node["value"] ?? "" }];

    // A row or a cell that has lost its table still has its text.
    case "tableRow": case "tableCell":
    default:
      return inside();
  }
}

const KIND_ALIASES: Record<string, string> = {
  info: "note", todo: "note", abstract: "note", summary: "note", tldr: "note", example: "note", quote: "note", question: "note",
  hint: "tip", success: "tip", check: "tip", done: "tip", help: "note", faq: "note", cite: "note",
  attention: "warning", danger: "caution", error: "caution", bug: "caution", failure: "caution", fail: "caution", missing: "caution",
};

function admonition(node: AnyNode, content: AnyNode[], ctx: Context): AnyNode {
  const spelling = ctx.preset.syntax.admonitions;
  const custom = node["kind"] === "custom" ? String(node["customKind"] ?? "note") : undefined;
  const kind = custom ?? String(node["kind"] ?? "note");
  const label = kind.charAt(0).toUpperCase() + kind.slice(1);
  const title = typeof node["title"] === "string" && node["title"].trim() !== "" ? node["title"].trim() : undefined;
  const marked = (marker: string, body: AnyNode[]): AnyNode => {
    const [first, ...rest] = body;
    // The marker has its own line in the first paragraph. `alertMarker` tells the join rule.
    return first?.type === "paragraph"
      ? { type: "blockquote", children: [paragraph([raw(`${marker}\n`), ...(first.children ?? [])]), ...rest] }
      : { type: "blockquote", children: [{ ...paragraph([raw(marker)]), alertMarker: true }, ...body] };
  };
  const bold = (value: string): AnyNode => paragraph([{ type: "strong", children: [text(value)] }]);

  if (spelling === "obsidian") return marked(`[!${kind.toLowerCase()}]${title ? ` ${title.replace(/\s+/g, " ")}` : ""}`, content);
  if (spelling === "gfm") {
    // GitHub knows five kinds and no titles, so both go in the text.
    const known = custom === undefined ? kind : (KIND_ALIASES[custom.toLowerCase()] ?? "note");
    const heading = title ?? (custom === undefined ? undefined : label);
    return marked(`[!${known.toUpperCase()}]`, heading === undefined ? content : [bold(heading), ...content]);
  }
  ctx.diagnostics.degraded(
    DiagnosticCode.RENDER_CONSTRUCT_DROPPED,
    "admonition",
    `${ctx.preset.displayName} has no alerts, so a "${label}" alert was written as a quote that starts with its label.`,
    at(node),
  );
  return { type: "blockquote", children: [bold(title ?? label), ...content] };
}

/**
 * `[TOC]` when the author wrote that, otherwise a list of links to the headings.
 *
 * GitHub shows `[TOC]` as those five characters, so a table of contents from Word is written
 * out. It is built from the headings: the page numbers and bookmarks Word stored lead nowhere.
 */
function tableOfContents(node: AnyNode, ctx: Context): AnyNode[] {
  if (typeof node["marker"] === "string") return [paragraph([raw(node["marker"])])];
  const min = Number(node["minLevel"] ?? 1);
  const max = Number(node["maxLevel"] ?? 3);
  const order: AnyNode[] = [];
  visit(ctx.doc.body as unknown as AnyNode, (n) => {
    if (n.type === "heading" || n === node) order.push(n);
  });
  const here = order.indexOf(node);
  const wanted = ctx.headings.filter((h) => h.level >= min && h.level <= max && textContent(h.node).trim() !== "");
  // The document title and "Contents" itself come before the table and are not entries in it.
  const after = wanted.filter((h) => order.indexOf(h.node) > here);
  const entries = after.length > 0 ? after : wanted;
  if (entries.length === 0) return [];

  const root: AnyNode = { type: "list", ordered: false, spread: false, children: [] };
  const open: { level: number; list: AnyNode }[] = [{ level: entries[0]!.level, list: root }];
  for (const entry of entries) {
    while (open.length > 1 && entry.level <= open.at(-2)!.level) open.pop();
    const current = open.at(-1)!;
    const parent = current.list.children!.at(-1);
    let list = current.list;
    if (entry.level > current.level && parent) {
      list = { type: "list", ordered: false, spread: false, children: [] };
      parent.children!.push(list);
      open.push({ level: entry.level, list });
    } else current.level = Math.min(current.level, entry.level);
    const link: AnyNode = { type: "link", url: `#${entry.slug}`, children: [text(textContent(entry.node).replace(/\s+/g, " ").trim())] };
    list.children!.push({ type: "listItem", spread: false, children: [paragraph([link])] });
  }
  return [root];
}

// ------------------------------------------------------------------------------ tables

/** Blocks a pipe cell, which is one line, cannot hold. Several paragraphs it can, with `<br>`. */
const PIPE_HOSTILE = new Set(["table", "list", "code", "blockquote", "heading", "thematicBreak", "math", "admonition", "descriptionList"]);

function table(node: AnyNode, ctx: Context): AnyNode {
  const { diagnostics, opts, preset } = ctx;
  const cells = (node.children ?? []).flatMap((row) => row.children ?? []);
  const merged = cells.filter((c) => cellSpan(c).rowSpan > 1 || cellSpan(c).colSpan > 1).length;
  const holding = cells.filter((c) => (c.children ?? []).some((k) => PIPE_HOSTILE.has(k.type))).length;
  const reasons = [
    ...(merged > 0 ? [`${merged} merged cell(s)`] : []),
    ...(holding > 0 ? [`${holding} cell(s) holding a list, code or another block`] : []),
  ].join(" and ");
  const mode = preset.syntax.tables ? opts.tables : "html";

  if (mode === "html" || (mode === "auto" && reasons !== "")) {
    const why = !preset.syntax.tables ? `${preset.displayName} has no tables` : reasons === "" ? undefined : `it has ${reasons}, which a Markdown table cannot show`;
    if (why !== undefined) {
      diagnostics.info(
        DiagnosticCode.RENDER_TABLE_AS_HTML,
        `A table was written as HTML, because ${why}. Markdown viewers show it correctly and nothing was lost.`,
        at(node),
      );
    }
    return html(node, ctx);
  }
  if (reasons !== "") {
    diagnostics.degraded(
      DiagnosticCode.RENDER_TABLE_SPANS_FLATTENED,
      "table",
      `A table has ${reasons}, which a Markdown table cannot show, so it was flattened. Written as HTML it would keep them.`,
      at(node),
    );
  }
  const rows: AnyNode[] = onGrid(node.children ?? []).map((row) => ({
    type: "tableRow",
    children: row.map((cell) => ({ type: "tableCell", children: cellContent(cell?.children ?? [], ctx) })),
  }));
  // Markdown makes the first row a heading whatever it holds. Where the document says it is not
  // one, a blank heading above it keeps it an ordinary row.
  if (node["headerRowCount"] === 0 && rows.length > 0) {
    const columns = Math.max(...rows.map((row) => row.children!.length));
    rows.unshift({ type: "tableRow", children: Array.from({ length: columns }, () => ({ type: "tableCell", children: [] })) });
  }
  return { type: "table", align: node["align"] ?? [], children: rows };
}

/** More than any real table has. A page can ask for `colspan="99999"`. */
const MOST_SPANNED = 100;

/**
 * The cells of each row, every one in the column it stands in.
 *
 * A merged cell is written once, and the places it also covered are left empty. Without them the
 * cells after it would move up, under the headings of other columns.
 */
function onGrid(rows: readonly AnyNode[]): (AnyNode | undefined)[][] {
  const grid: (AnyNode | undefined)[][] = rows.map(() => []);
  const covered = rows.map(() => new Set<number>());
  rows.forEach((row, y) => {
    let x = 0;
    for (const cell of row.children ?? []) {
      while (covered[y]!.has(x)) x += 1;
      const { rowSpan, colSpan } = cellSpan(cell);
      const width = Math.min(colSpan, MOST_SPANNED);
      grid[y]![x] = cell;
      for (let dy = 0; dy < rowSpan && y + dy < rows.length; dy += 1) for (let dx = 0; dx < width; dx += 1) covered[y + dy]!.add(x + dx);
      x += width;
    }
  });
  const columns = Math.max(0, ...grid.map((row) => row.length));
  return grid.map((row) => Array.from({ length: columns }, (_, x) => row[x]));
}

/** One line of phrasing from a cell, its paragraphs separated by breaks. */
function cellContent(children: AnyNode[], ctx: Context): AnyNode[] {
  const lines: AnyNode[][] = [];
  let loose: AnyNode[] = [];
  const flush = (): void => {
    const content = phrasing(loose, ctx);
    if (content.length > 0) lines.push(content);
    loose = [];
  };
  for (const child of children) {
    if (!BLOCKS.has(child.type)) {
      loose.push(child);
      continue;
    }
    flush();
    if (child.type === "paragraph" || child.type === "caption") lines.push(phrasing(child.children ?? [], ctx));
    else if (child.type === "code") lines.push([{ type: "inlineCode", value: String(child["value"] ?? "").replace(/\s*\n\s*/g, " ") }]);
    else if (child.type === "math") lines.push(phrasing([{ type: "inlineMath", value: child["value"] }], ctx));
    else lines.push(...(child.children ?? []).map((c) => cellContent(BLOCKS.has(c.type) ? [c] : c.children ? c.children : [c], ctx)));
  }
  flush();
  return lines.filter((l) => l.length > 0).flatMap((l, i): AnyNode[] => (i === 0 ? l : [{ type: "break" }, ...l]));
}

/**
 * Writes a construct with the HTML writer, whose output our own HTML reader takes back.
 *
 * A cell with an equation or a footnote is written as Markdown between blank lines, which is how
 * GitHub lets Markdown into HTML. As HTML the note would lose its text and the equation its form.
 */
function html(node: AnyNode, ctx: Context): AnyNode {
  const cells: string[] = [];
  const { html: source, diagnostics } = renderHtmlFragment([forHtml(node, ctx, cells)], { headingIds: false });
  ctx.diagnostics.merge(diagnostics);
  // An HTML block ends at a blank line, and code in a cell may well have one.
  const block = source.trim().replace(/\n((?:[ \t]*\n)+)/g, (_, blank: string) => `\n${"&#10;".repeat(blank.split("\n").length - 1)}`);
  return { type: "html", value: block.replace(/\s*\ufdd2(\d+)\ufdd2\s*/g, (_, i: string) => `\n\n${cells[Number(i)]!}\n\n`) };
}

const HOLDS_CONTENT = new Set(["tableCell", "descriptionTerm", "descriptionDetails"]);
const needsMarkdown = (node: AnyNode): boolean =>
  ["footnoteReference", "math", "inlineMath", "equationBlock"].includes(node.type) || (node.children ?? []).some(needsMarkdown);

/** Applies to a subtree the choices the HTML writer does not know about. */
function forHtml(node: AnyNode, ctx: Context, cells: string[]): AnyNode {
  if (HOLDS_CONTENT.has(node.type) && needsMarkdown(node)) {
    const written = stringify({ type: "root", children: blocks(node.children ?? [], ctx) }, ctx.opts).trim();
    return { ...node, children: [{ type: "text", value: `\ufdd2${cells.push(written) - 1}\ufdd2` }] };
  }
  const children = (node.children ?? []).flatMap((child): AnyNode[] => {
    switch (child.type) {
      case "comment": tally(ctx, "comment"); return (forHtml(child, ctx, cells).children ?? []);
      case "insertion": return forHtml(child, ctx, cells).children ?? [];
      case "deletion":
        if (ctx.opts.revisionMode === "showAll") return [{ ...forHtml(child, ctx, cells), type: "delete" }];
        tally(ctx, "deletion");
        return [];
      case "pageBreak": case "columnBreak": tally(ctx, "pageBreak"); return [];
      case "crossReference": return crossReference(child, ctx).map((c) => forHtml(c, ctx, cells));
      case "link":
        if (isAllowedLink(String(child["url"] ?? ""))) return [forHtml(child, ctx, cells)];
        tally(ctx, "blockedLink");
        return forHtml(child, ctx, cells).children ?? [];
      case "image": {
        const url = imageUrl(child, ctx);
        return url === undefined ? phrase(child, ctx) : [{ ...child, url }];
      }
      case "unknown": return phrase(child, ctx);
      default: return [forHtml(child, ctx, cells)];
    }
  });
  return node.children ? { ...node, children } : node;
}

// ----------------------------------------------------------------------------- phrasing

const MARKS = new Set(["emphasis", "strong", "delete", "underline", "highlight", "subscript", "superscript", "link"]);

/** Converts inline content and tidies its spacing. Empty when there is nothing to see. */
function phrasing(nodes: AnyNode[], ctx: Context): AnyNode[] {
  return trim(tidy(nodes.flatMap((n) => phrase(n, ctx))));
}

function phrase(node: AnyNode, ctx: Context): AnyNode[] {
  const { opts, preset, diagnostics } = ctx;
  const inside = (): AnyNode[] => (node.children ?? []).flatMap((c) => phrase(c, ctx));
  const tagged = (tag: string): AnyNode[] => [{ type: "tagged", tag, children: inside() }];

  switch (node.type) {
    case "text":
      return [text(String(node["value"] ?? "").replace(/\s*[\r\n]\s*/g, " "))];
    case "inlineCode":
      return String(node["value"] ?? "") === "" ? [] : [{ type: "inlineCode", value: String(node["value"]).replace(/\r?\n/g, " ") }];
    case "break":
      return [{ type: "break" }];
    case "emphasis": case "strong":
      return [{ type: node.type, children: inside() }];
    case "delete":
      if (preset.syntax.strikethrough) return [{ type: "delete", children: inside() }];
      tally(ctx, "strikethrough");
      return tagged("del");
    case "underline": return tagged("u");
    case "subscript": return tagged("sub");
    case "superscript": return tagged("sup");
    case "highlight": return preset.syntax.highlight ? [{ type: "mark", children: inside() }] : tagged("mark");
    case "smallCaps":
      tally(ctx, "smallCaps");
      return inside();

    case "link": {
      const children = inside();
      if (!isAllowedLink(String(node["url"] ?? ""))) {
        tally(ctx, "blockedLink");
        return children;
      }
      return tidy(children).length === 0 ? [] : [{ type: "link", url: node["url"] ?? "", title: node["title"] ?? null, children }];
    }
    case "crossReference":
      return crossReference(node, ctx).flatMap((c) => phrase(c, ctx));
    case "linkReference": case "imageReference":
      return [{ ...node, ...(node.children ? { children: inside() } : {}) }];
    case "image":
      return image(node, ctx);

    case "footnoteReference": {
      const label = String(node["label"] ?? node["identifier"] ?? "1");
      if (preset.syntax.footnotes) return [{ type: "footnoteReference", identifier: node["identifier"], label }];
      tally(ctx, "footnote");
      return [text(` (note ${label})`)];
    }

    case "inlineMath": {
      const value = String(node["value"] ?? "");
      if (value.trim() === "") return [];
      if (preset.syntax.math) return [{ type: "inlineMath", value, display: node["display"] }];
      tally(ctx, "math");
      return [{ type: "inlineCode", value }];
    }
    case "equationBlock":
      return (node["notation"] ?? "tex") === "tex"
        ? phrase({ type: "inlineMath", value: node["source"] ?? node["value"] ?? "" }, ctx)
        : equationText(String(node["source"] ?? ""), ctx);

    case "insertion":
      return opts.revisionMode === "clean" ? inside() : tagged("ins");
    case "deletion":
      if (opts.revisionMode === "showAll") return [{ type: "delete", children: inside() }];
      tally(ctx, "deletion");
      return [];

    case "comment": {
      const children = inside();
      if (!opts.comments) {
        tally(ctx, "comment");
        return children;
      }
      const author = typeof node["author"] === "string" ? `${node["author"]}: ` : "";
      const note = node["body"] ? textContent(node["body"] as AnyNode).replace(/\s+/g, " ").trim() : "";
      // `-->` in a note would end the comment and spill the rest into the document.
      return [...children, raw(`<!-- ${(author + note).replace(/-(?=-)/g, "- ").replace(/>/g, "&gt;")} -->`)];
    }

    case "citation":
      return [text(`[@${(node["keys"] as string[] | undefined)?.join("; @") ?? ""}]`)];
    case "html":
      return [raw(String(node["value"] ?? ""))];
    case "pageBreak": case "columnBreak":
      tally(ctx, "pageBreak");
      return [];

    case "unknown": {
      const source = String(node["raw"] ?? "");
      const what = String(node["construct"] ?? "item");
      const readable = source.trim() !== "" && !/<[A-Za-z!/?]/.test(source) && node["rawIsResourceId"] !== true;
      diagnostics.degraded(
        DiagnosticCode.RENDER_CONSTRUCT_DROPPED,
        what,
        readable
          ? `A part of the document (${what}) has no Markdown form, so only its text was kept.`
          : `A part of the document (${what}) has no Markdown form and was left out. Check the original for it.`,
        at(node),
      );
      return readable ? [text(source.replace(/\s+/g, " "))] : [];
    }

    default: {
      if (BLOCKS.has(node.type)) return textContent(node).trim() === "" ? [] : [text(textContent(node))];
      diagnostics.degraded(
        DiagnosticCode.RENDER_CONSTRUCT_DROPPED,
        node.type,
        `A part of the document (${node.type}) has no Markdown form, so only its content was kept.`,
        at(node),
      );
      return inside();
    }
  }
}

/** A cross-reference as a link to its heading, or as its words when it points at none we have. */
function crossReference(node: AnyNode, ctx: Context): AnyNode[] {
  const key = String(node["targetKey"] ?? "");
  const target = ctx.headings.find((h) => (node["targetId"] !== undefined && h.node.id === node["targetId"]) || h.slug === key);
  const children = (node.children ?? []).length > 0 ? node.children! : [text(String(node["label"] ?? (target ? textContent(target.node) : "")))];
  return target ? [{ type: "link", url: `#${target.slug}`, children }] : children;
}

/** The letters and numbers of a Word or MathML equation, for when it has no TeX. */
function equationText(source: string, ctx: Context): AnyNode[] {
  tally(ctx, "equationText");
  const runs = [...source.matchAll(/<m:t(?:\s[^>]*)?>([^<]*)<\/m:t>/g)].map((m) => m[1]!);
  const plain = (runs.length > 0 ? runs.join("") : source.replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();
  const decoded = plain.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
  return decoded === "" ? [] : [text(decoded)];
}

// ------------------------------------------------------------------------------ images

const EXTENSIONS: Record<string, string> = {
  "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp", "image/svg+xml": "svg",
  "image/bmp": "bmp", "image/tiff": "tiff", "image/x-emf": "emf", "image/x-wmf": "wmf",
};

/** The address to write for a picture, adding its file to the assets. Undefined: there is none. */
function imageUrl(node: AnyNode, ctx: Context): string | undefined {
  if (ctx.opts.images === "omit") {
    tally(ctx, "pictureOmitted");
    return undefined;
  }
  if (typeof node["url"] === "string" && node["url"] !== "") return node["url"];
  const id = String(node["resourceId"] ?? "");
  const resource = ctx.doc.resources[id];
  if (!resource?.data) {
    ctx.diagnostics.lost(
      DiagnosticCode.IMAGE_NOT_LOADED,
      "image",
      "A picture could not be read from the document, so only its description was kept.",
      at(node),
    );
    return undefined;
  }
  if (ctx.opts.images === "embed") return `data:${resource.mediaType};base64,${resource.data}`;
  let asset = ctx.assets.get(id);
  if (!asset) {
    const folder = ctx.opts.imageDir.replace(/\\/g, "/").replace(/\/+$/, "");
    const name = `image-${ctx.assets.size + 1}.${EXTENSIONS[resource.mediaType] ?? "bin"}`;
    asset = { path: folder === "" ? name : `${folder}/${name}`, bytes: fromBase64(resource.data), mediaType: resource.mediaType };
    ctx.assets.set(id, asset);
  }
  return asset.path;
}

/** Roughly how wide a page of text is, so the widest a picture is shown when nothing sizes it. */
const PAGE_WIDTH = 650;

function image(node: AnyNode, ctx: Context): AnyNode[] {
  const alt = String(node["alt"] ?? "");
  const url = imageUrl(node, ctx);
  if (url === undefined) return alt === "" ? [] : [text(alt)];

  // Markdown has no width. A tag is worth it only when leaving it out would blow the picture up.
  const width = Number(node["widthPx"] ?? 0);
  const natural = ctx.doc.resources[String(node["resourceId"] ?? "")]?.widthPx ?? PAGE_WIDTH;
  if (width > 0 && width < 0.75 * Math.min(natural, PAGE_WIDTH)) {
    const attribute = (name: string, value: string): string => ` ${name}="${value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/\s*\n\s*/g, " ")}"`;
    return [raw(`<img${attribute("src", url)}${attribute("alt", alt)}${node["title"] ? attribute("title", String(node["title"])) : ""} width="${Math.round(width)}">`)];
  }
  return [{ type: "image", url, alt: alt.replace(/\s*\n\s*/g, " "), title: node["title"] ?? null }];
}

// ------------------------------------------------------------------------------ spacing

const isMark = (node: AnyNode): boolean => MARKS.has(node.type) || node.type === "tagged" || node.type === "mark";
const markOf = (node: AnyNode): string => `${node.type} ${String(node["tag"] ?? "")}`;
const isSpace = (node: AnyNode): boolean => node.type === "break" || (node.type === "text" && String(node["value"]).trim() === "" && !/\u00a0/.test(String(node["value"])));

/**
 * Moves spaces and breaks out of the marks that start or end with them, joins what became
 * neighbours, and turns `tagged` marks into their HTML.
 *
 * Word users select "word " and press Ctrl+B. Markdown does not close bold after a space, and
 * the library's way round that is to write the space as `&#x20;`.
 */
function tidy(nodes: AnyNode[], active: string[] = []): AnyNode[] {
  // Word splits "**one two**" wherever it likes. Joined first, so the space between stays inside.
  const joined: AnyNode[] = [];
  for (const node of nodes) {
    const last = joined.at(-1);
    if (last && isMark(node) && node.type !== "link" && markOf(node) === markOf(last)) {
      joined[joined.length - 1] = { ...last, children: [...(last.children ?? []), ...(node.children ?? [])] };
    } else joined.push(node);
  }
  const out: AnyNode[] = [];
  const push = (node: AnyNode): void => {
    const last = out.at(-1);
    if (node.type === "text") {
      if (node["value"] === "") return;
      if (last?.type === "text") {
        out[out.length - 1] = text(`${String(last["value"])}${String(node["value"])}`);
        return;
      }
    } else if (node.type === "inlineCode" && last?.type === "inlineCode") {
      // Word splits a run of code wherever a property changed; two code spans in a row are not two.
      out[out.length - 1] = { ...last, value: `${String(last["value"])}${String(node["value"])}` };
      return;
    } else if (node.type === "inlineMath" && last?.type === "inlineMath" && last["display"] === node["display"]) {
      // `$a$$b$` reads as display maths. One equation holding both looks the same.
      out[out.length - 1] = { ...last, value: `${String(last["value"])} ${String(node["value"])}` };
      return;
    } else if (last && isMark(node) && node.type === last.type && node["tag"] === last["tag"] && node.type !== "link") {
      last.children = tidy([...(last.children ?? []), ...(node.children ?? [])], [...active, markOf(node)]);
      return;
    }
    out.push(node);
  };
  for (const node of joined) {
    if (!isMark(node)) {
      push(node);
      continue;
    }
    // Bold inside bold is bold, and written twice it is asterisks.
    if (active.includes(markOf(node))) {
      tidy(node.children ?? [], active).forEach(push);
      continue;
    }
    const children = tidy(node.children ?? [], [...active, markOf(node)]);
    const before: AnyNode[] = [];
    const after: AnyNode[] = [];
    while (children.length > 0) {
      const first = children[0]!;
      const lead = first.type === "text" ? /^[ \t]+/.exec(String(first["value"]))?.[0] : undefined;
      if (!isSpace(first) && lead === undefined) break;
      before.push(lead === undefined || isSpace(first) ? first : text(lead));
      if (lead === undefined || isSpace(first)) children.shift();
      else children[0] = text(String(first["value"]).slice(lead.length));
    }
    while (children.length > 0) {
      const end = children.at(-1)!;
      const tail = end.type === "text" ? /[ \t]+$/.exec(String(end["value"]))?.[0] : undefined;
      if (!isSpace(end) && tail === undefined) break;
      after.unshift(tail === undefined || isSpace(end) ? end : text(tail));
      if (tail === undefined || isSpace(end)) children.pop();
      else children[children.length - 1] = text(String(end["value"]).slice(0, -tail.length));
    }
    before.forEach(push);
    if (children.length > 0) push({ ...node, children });
    after.forEach(push);
  }
  return trimEdges(out, (neighbour) => neighbour?.type === "break");
}

/** Removes spaces from text whose neighbour on that side, or the lack of one, is an `edge`. */
function trimEdges(nodes: AnyNode[], edge: (neighbour: AnyNode | undefined) => boolean): AnyNode[] {
  return nodes.map((node, i) => {
    if (node.type !== "text") return node;
    let value = String(node["value"]);
    if (edge(nodes[i - 1])) value = value.replace(/^[ \t]+/, "");
    if (edge(nodes[i + 1])) value = value.replace(/[ \t]+$/, "");
    return text(value);
  }).filter((n) => n.type !== "text" || n["value"] !== "");
}

/** Removes space and breaks at the ends of a block, and writes out the tags. */
function trim(nodes: AnyNode[]): AnyNode[] {
  let kids = trimEdges(nodes, (neighbour) => neighbour === undefined);
  while (kids[0]?.type === "break") kids = kids.slice(1);
  while (kids.at(-1)?.type === "break") kids = kids.slice(0, -1);
  return kids.flatMap(expandTag);
}

function expandTag(node: AnyNode): AnyNode[] {
  const children = node.children?.flatMap(expandTag);
  if (node.type === "tagged") return [raw(`<${String(node["tag"])}>`), ...(children ?? []), raw(`</${String(node["tag"])}>`)];
  return [children ? { ...node, children } : node];
}

export { FLAVORS, resolveFlavor, type FlavorPreset, type FlavorSyntax } from "./flavors.js";
export { formatMarkdown, type FormatResult } from "./format.js";
