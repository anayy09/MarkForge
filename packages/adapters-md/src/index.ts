/**
 * @markforge/adapters-md: Markdown to IR.
 *
 * Built on `mdast-util-from-markdown`, because ADR-0001 chose extended mdast as the IR
 * foundation: the mapping is close to identity for standard constructs, and identity mappings do
 * not lose things.
 *
 * The interesting work is what Markdown leaves half-said. A reference link is resolved here, so
 * no renderer needs a definition table. HTML is read here, so no renderer needs to know that a
 * README centres its logo with `<p align="center">`. What a reader would never have seen, such
 * as a comment or a link definition, leaves nothing behind, not even an empty paragraph.
 */
import { parseHtmlDocument } from "@markforge/adapters-html";
import {
  DiagnosticBag,
  DiagnosticCode,
  assignIds,
  contentHashOfBytes,
  emptyDocument,
  normalize,
  textContent,
  visit,
  type AnyNode,
  type MarkForgeDocument,
  type Provenance,
} from "@markforge/ir";
import { cleanAssistantText } from "./clean.js";
import { decodeText } from "./encoding.js";
import { readFrontMatter } from "./front-matter.js";
import {
  NOT_CONVERTIBLE,
  NOT_TEXT,
  VOID_ELEMENTS,
  imageSize,
  isPageBreakComment,
  isPageBreakTag,
  mergeText,
  resolveInline,
  tokenizeHtml,
  trimAroundBreaks,
  type HtmlToken,
  type InlineReport,
} from "./html.js";
import { parseMdast } from "./syntax.js";

const ADAPTER = { kind: "adapter" as const, name: "@markforge/adapters-md", version: "0.1.0" };

export interface MarkdownParseOptions {
  path?: string;
  normalize?: boolean;
  /**
   * Tidy text copied from an AI assistant: citation markers go, and `**Note:**text` becomes bold
   * instead of literal asterisks. Off by default, because it changes what the file says.
   */
  cleanAssistantText?: boolean;
  /**
   * Every line ending is a line break. Off by default, because Markdown joins the lines of a
   * paragraph and files wrapped at 80 columns count on it. Poems and addresses do not.
   */
  keepLineBreaks?: boolean;
}

export interface MarkdownParseResult {
  document: MarkForgeDocument;
  diagnostics: DiagnosticBag;
}

interface Position {
  line: number;
  column: number;
  offset: number;
}

interface Context {
  source: string;
  diagnostics: DiagnosticBag;
  positions: Map<AnyNode, Position>;
  definitions: Map<string, AnyNode>;
  inline: InlineReport;
  htmlBlocks: number;
  inCell: boolean;
  /** Labels of references that no definition gives an address for. */
  noAddress: Set<string>;
  /** Pandoc citations such as `[@smith2020]`, as written. */
  citations: string[];
}

export function parseMarkdown(
  source: string | Uint8Array,
  options: MarkdownParseOptions = {},
): MarkdownParseResult {
  const diagnostics = new DiagnosticBag(ADAPTER);
  const bytes = typeof source === "string" ? new TextEncoder().encode(source) : source;
  let text = (typeof source === "string" ? source : decodeText(source, diagnostics)).replace(/^\ufeff/, "");
  if (options.cleanAssistantText) text = cleanAssistantText(text);

  let parsed = parseMdast(text);
  const visible = hideComments(text, parsed.tree);
  if (visible.hidden > 0) {
    text = visible.text;
    parsed = parseMdast(text);
  }
  const doc = emptyDocument();
  const first = parsed.tree.children?.[0];
  if (first?.type === "yaml" || first?.type === "toml") {
    const front = readFrontMatter(first.type, String(first["value"] ?? ""));
    // Two rules with a sentence between them. Reading that as front matter would hide it.
    if (front === undefined) parsed = parseMdast(text, { frontMatter: false });
    else {
      doc.metadata = front.metadata;
      if (front.problem !== undefined) {
        diagnostics.info(
          DiagnosticCode.MD_FRONTMATTER_UNPARSEABLE,
          `The settings block at the top of the file is not valid YAML (${front.problem}). Its simple ` +
            `"name: value" lines were used; check the rest.`,
        );
      }
    }
  }

  const sourceId = "s0";
  doc.sources[sourceId] = {
    sourceId,
    displayPath: options.path ?? "document.md",
    mediaType: "text/markdown",
    contentHash: contentHashOfBytes(bytes),
    byteLength: bytes.byteLength,
    adapter: { name: ADAPTER.name, version: ADAPTER.version },
  };

  const ctx: Context = {
    source: text,
    diagnostics,
    positions: new Map(),
    definitions: new Map(),
    inline: { comments: visible.hidden, unpaired: [], dropped: [] },
    htmlBlocks: 0,
    inCell: false,
    noAddress: new Set(),
    citations: [],
  };
  visit(parsed.tree, (n) => {
    // The first definition of a label is the one that counts, as in every Markdown renderer.
    if (n.type === "definition" && !ctx.definitions.has(String(n["identifier"]))) ctx.definitions.set(String(n["identifier"]), n);
  });

  const body: AnyNode = { type: "root", children: convertFlow(parsed.tree.children ?? [], ctx) };
  doc.body = body as unknown as MarkForgeDocument["body"];
  if (options.keepLineBreaks) breakLines(body);
  body.children = checkFootnotes(body, diagnostics);
  removeControlCharacters(body, diagnostics);
  report(ctx, parsed.unclosedMath);

  finish(doc, sourceId, ctx.positions);
  if (options.normalize !== false) {
    const result = normalize(body, doc.sidecar);
    diagnostics.merge(result.diagnostics);
    finish(doc, sourceId, ctx.positions);
  }

  doc.diagnostics = diagnostics.all();
  return { document: doc, diagnostics };
}

/** Stands in for hidden text, so that every offset stays what it was. A noncharacter, never in a file. */
const HIDDEN = "\ufdd1";

/** Blanks Obsidian's `%%comments%%`, which its reader never sees. Those in code are code. */
function hideComments(source: string, tree: AnyNode): { text: string; hidden: number } {
  if (!/%%[\s\S]*%%/.test(source)) return { text: source, hidden: 0 };
  const marks: number[] = [];
  visit(tree, (n) => {
    const at = n["position"] as { start: Position; end: Position } | undefined;
    if (n.type !== "text" || !at) return;
    for (let i = source.indexOf("%%", at.start.offset); i !== -1 && i < at.end.offset; i = source.indexOf("%%", i + 2)) marks.push(i);
  });
  let text = "";
  let last = 0;
  let hidden = 0;
  for (let i = 0; i + 1 < marks.length; i++) {
    const [open, close] = [marks[i]!, marks[i + 1]!];
    // "100%% and 50%%" is a typo for two percentages. A comment starts on its own.
    if (open < last || /[^\s(>*_]/.test(source[open - 1] ?? " ")) continue;
    text += source.slice(last, open) + source.slice(open, close + 2).replace(/\S/g, HIDDEN);
    last = close + 2;
    hidden++;
    i++;
  }
  return { text: text + source.slice(last), hidden };
}

function finish(doc: MarkForgeDocument, sourceId: string, positions: Map<AnyNode, Position>): void {
  assignIds(doc.body as unknown as AnyNode);
  if (typeof doc.body.id === "string") doc.id = doc.body.id;
  if (typeof doc.body.contentHash === "string") doc.contentHash = doc.body.contentHash;
  attachProvenance(doc, sourceId, positions);
}

// ------------------------------------------------------------------------------- blocks

function convertFlow(nodes: AnyNode[], ctx: Context): AnyNode[] {
  const spans = structuralSpans(nodes);
  const out: AnyNode[] = [];
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i]!;
    const end = spans.get(i) ?? i;
    const converted = node.type === "html" ? convertHtml(nodes.slice(i, end + 1), ctx) : convertBlock(node, ctx);
    for (const c of converted) if (!ctx.positions.has(c)) record(node, c, ctx);
    for (const c of converted) appendBlock(out, c);
    i = node.type === "html" ? end : i;
  }
  return captionFigures(out);
}

const FIGURE_LABEL = /^(?:figure|fig\.?)\s*\d+(?:[.-]\d+)*/i;

/** `![Figure 2: Yield](a.png)` on its own is a figure, and its description is the caption. */
function captionFigures(blocks: AnyNode[]): AnyNode[] {
  return blocks.map((block, i) => {
    const only = block.type === "paragraph" && block.children?.length === 1 ? block.children[0]! : undefined;
    const label = only?.type === "image" ? FIGURE_LABEL.exec(String(only["alt"] ?? ""))?.[0].toLowerCase() : undefined;
    // Many authors write the caption out as well, above or below. One is enough.
    const written = (other: AnyNode | undefined): boolean => other?.type === "paragraph" && textContent(other).trim().toLowerCase().startsWith(label!);
    if (!only || label === undefined || written(blocks[i - 1]) || written(blocks[i + 1])) return block;
    return { type: "figure", children: [block, { type: "caption", for: "figure", children: [{ type: "text", value: only["alt"] }] }] };
  });
}

/** Joins a definition written after a blank line to its term, and runs of definitions to each other. */
function appendBlock(out: AnyNode[], block: AnyNode): void {
  const last = out.at(-1);
  if (block.type === "descriptionList" && last?.type === "descriptionList") {
    last.children = [...(last.children ?? []), ...(block.children ?? [])];
    return;
  }
  const first = block.type === "paragraph" ? block.children?.[0] : undefined;
  if (first?.type === "text" && /^:[ \t]+\S/.test(String(first["value"])) && (last?.type === "paragraph" || last?.type === "descriptionList")) {
    const details = splitLines(block.children ?? []).map(definitionOf);
    if (last.type === "descriptionList") last.children = [...(last.children ?? []), ...details];
    else out[out.length - 1] = { type: "descriptionList", children: [{ type: "descriptionTerm", children: last.children ?? [] }, ...details] };
    return;
  }
  out.push(block);
}

function convertBlock(node: AnyNode, ctx: Context): AnyNode[] {
  switch (node.type) {
    case "paragraph":
      return convertParagraph(convertInline(node, ctx));

    case "heading": {
      // Both numbers, because a Word heading at outline level 7 has a level Markdown cannot say.
      const depth = Number(node["depth"] ?? 1);
      return [{ type: "heading", depth, resolvedLevel: depth, children: convertInline(node, ctx) }];
    }

    case "blockquote":
      return [toAlert(convertFlow(node.children ?? [], ctx))];

    case "list":
      return [{
        type: "list",
        ordered: node["ordered"] === true,
        ...(typeof node["start"] === "number" ? { start: node["start"] } : {}),
        spread: node["spread"] === true,
        children: (node.children ?? []).map((item) => {
          const out: AnyNode = {
            type: "listItem",
            ...(typeof item["checked"] === "boolean" ? { checked: item["checked"] } : {}),
            spread: item["spread"] === true,
            children: convertFlow(item.children ?? [], ctx),
          };
          record(item, out, ctx);
          return out;
        }),
      }];

    case "code": {
      const value = String(node["value"] ?? "");
      if (String(node["lang"] ?? "").toLowerCase() === "math" && value.trim() !== "") return [{ type: "math", value: value.trim() }];
      return [{
        type: "code",
        ...(node["lang"] ? { lang: node["lang"] } : {}),
        ...(node["meta"] ? { meta: node["meta"] } : {}),
        value,
      }];
    }

    case "table":
      return [convertTable(node, ctx)];

    case "footnoteDefinition":
      return [{
        type: "footnoteDefinition",
        identifier: node["identifier"],
        ...(node["label"] ? { label: node["label"] } : {}),
        children: convertFlow(node.children ?? [], ctx),
      }];

    // Already used, by the references to it.
    case "definition":
      return [];

    case "thematicBreak":
      return [{ type: "thematicBreak" }];

    case "math": case "yaml": case "toml":
      return [{ type: node.type, value: node["value"] ?? "" }];

    default:
      ctx.diagnostics.degraded(
        DiagnosticCode.MD_UNKNOWN_CONSTRUCT,
        node.type,
        `A part of the Markdown (${node.type}) is of a kind this version does not know. Its text was kept as it is.`,
      );
      return [{ type: "unknown", construct: node.type, raw: String(node["value"] ?? textContent(node)) }];
  }
}

function convertTable(node: AnyNode, ctx: Context): AnyNode {
  ctx.inCell = true;
  const rows = (node.children ?? []).map((row) => {
    const cells = (row.children ?? []).map((cell) => {
      const out: AnyNode = { type: "tableCell", rowSpan: 1, colSpan: 1, isHeader: false, children: convertInline(cell, ctx) };
      record(cell, out, ctx);
      return out;
    });
    const out: AnyNode = { type: "tableRow", children: cells };
    record(row, out, ctx);
    return out;
  });
  ctx.inCell = false;
  // The first row is the header: that is what the line of dashes under it says.
  return { type: "table", ...(node["align"] ? { align: node["align"] } : {}), ...(rows.length > 0 ? { headerRowCount: 1 } : {}), children: rows };
}

const TOC_MARKER = /^(?:\[toc\]|\[\[_?toc_?\]\])$/i;
const PAGE_BREAK = /^\\(?:newpage|pagebreak|clearpage)(?:\[\d\])?$/;

/** A paragraph, or the block some tools let you write as one. */
function convertParagraph(children: AnyNode[]): AnyNode[] {
  if (children.every(isBlank)) return [];
  const only = children.length === 1 ? children[0]! : undefined;
  if (only?.type === "inlineMath" && only["display"] === true) return [{ type: "math", value: only["value"] }];
  // GitLab's `[[_TOC_]]` arrives as two brackets around emphasis.
  if (children.length === 3 && children[1]!.type === "emphasis" && textContent({ type: "paragraph", children }) === "[[TOC]]") {
    return [{ type: "tableOfContents", marker: "[[_TOC_]]" }];
  }
  if (only?.type === "text" && TOC_MARKER.test(String(only["value"]).trim())) {
    return [{ type: "tableOfContents", marker: String(only["value"]).trim() }];
  }

  children = keepLabelledLines(children);
  const text = children.filter((c) => c.type === "text").map((c) => String(c["value"])).join("\0");
  if (!/\\(?:newpage|pagebreak|clearpage)|\n:[ \t]/.test(text)) return [{ type: "paragraph", children }];

  const lines = splitLines(children);
  const literal = (line: AnyNode[]): string => (line.length === 1 && line[0]!.type === "text" ? String(line[0]!["value"]).trim() : "");
  if (lines.some((line) => PAGE_BREAK.test(literal(line)))) {
    const out: AnyNode[] = [];
    let open: AnyNode[][] = [];
    const flush = (): void => {
      if (open.length > 0) out.push(...convertParagraph(joinLines(open)));
      open = [];
    };
    for (const line of lines) {
      if (!PAGE_BREAK.test(literal(line))) {
        open.push(line);
        continue;
      }
      flush();
      out.push({ type: "pageBreak" });
    }
    flush();
    return out;
  }

  const isDefinition = (line: AnyNode[]): boolean => line[0]?.type === "text" && /^:[ \t]+/.test(String(line[0]["value"]));
  const start = lines.findIndex(isDefinition);
  if (start < 1) return [{ type: "paragraph", children }];
  const items: AnyNode[] = lines.slice(0, start).map((line) => ({ type: "descriptionTerm", children: line }));
  for (const line of lines.slice(start)) {
    const last = items.at(-1)!;
    if (isDefinition(line)) items.push(definitionOf(line));
    // A wrapped line belongs to the definition above it.
    else last.children = [{ type: "paragraph", children: joinLines([last.children![0]!.children!, line]) }];
  }
  return [{ type: "descriptionList", children: items }];
}

function definitionOf(line: AnyNode[]): AnyNode {
  const [first, ...rest] = line;
  const text = first?.type === "text" ? { ...first, value: String(first["value"]).replace(/^:[ \t]+/, "") } : first;
  return { type: "descriptionDetails", children: [{ type: "paragraph", children: text ? [text, ...rest] : rest }] };
}

/** Splits phrasing at the line ends its author typed. Those inside a mark stay where they are. */
function splitLines(children: AnyNode[]): AnyNode[][] {
  const lines: AnyNode[][] = [[]];
  for (const child of children) {
    if (child.type !== "text") {
      lines.at(-1)!.push(child);
      continue;
    }
    String(child["value"]).split("\n").forEach((value, i) => {
      if (i > 0) lines.push([]);
      if (value !== "") lines.at(-1)!.push({ ...child, value });
    });
  }
  return lines.filter((line) => line.length > 0);
}

const joinLines = (lines: AnyNode[][]): AnyNode[] =>
  mergeText(lines.flatMap((line, i): AnyNode[] => (i === 0 ? line : [{ type: "text", value: "\n" }, ...line])));

/** `a.`, `(b)`, `iv.`, `C)` and `(2)`, as what they could be counting. `i.` is a letter and a number. */
function labelsOf(line: string): { style: string; value: number }[] {
  const m = /^\s*(\(?)([A-Za-z]{1,6}|\d{1,3})([.)])\s+\S/.exec(line);
  if (!m || (m[1] === "(" && m[3] !== ")") || (/\d/.test(m[2]!) && m[1] !== "(")) return [];
  const word = m[2]!;
  if (/\d/.test(word)) return [{ style: "(1)", value: Number(word) }];
  if (word !== word.toLowerCase() && word !== word.toUpperCase()) return [];
  const style = `${m[1]}${word === word.toLowerCase() ? "a" : "A"}${m[3]}`;
  const letters = word.toLowerCase();
  const out = letters.length === 1 ? [{ style, value: letters.charCodeAt(0) - 96 }] : [];
  if (/^(?=.)(?:xc|xl|l?x{0,3})(?:ix|iv|v?i{0,3})$/.test(letters)) {
    const digits = [...letters].map((c) => ({ i: 1, v: 5, x: 10, l: 50, c: 100 })[c]!);
    out.push({ style: `${style} roman`, value: digits.reduce((sum, d, i) => sum + (d < (digits[i + 1] ?? 0) ? -d : d), 0) });
  }
  return out;
}

/**
 * Keeps the line of each answer or clause in a paragraph whose lines are labelled in order.
 *
 * Markdown has no lettered lists, so it joins `A) 10 m` and `B) 25 m` into one line. Nobody who
 * types them under each other means that.
 */
function keepLabelledLines(children: AnyNode[]): AnyNode[] {
  if (!children.some((c) => c.type === "text" && String(c["value"]).includes("\n"))) return children;
  const lines: { broken: boolean; nodes: AnyNode[] }[] = [{ broken: false, nodes: [] }];
  for (const child of children) {
    if (child.type === "break") lines.push({ broken: true, nodes: [] });
    else if (child.type !== "text") lines.at(-1)!.nodes.push(child);
    else {
      String(child["value"]).split("\n").forEach((value, i) => {
        if (i > 0) lines.push({ broken: false, nodes: [] });
        if (value !== "") lines.at(-1)!.nodes.push({ ...child, value });
      });
    }
  }
  const texts = lines.map((l) => textContent({ type: "paragraph", children: l.nodes }));
  const labels = texts.map(labelsOf);
  const known = new Set(labels.flat().map((l) => `${l.style} ${l.value}`));
  const counted = labels.map((own) => own.some((l) => known.has(`${l.style} ${l.value - 1}`) || known.has(`${l.style} ${l.value + 1}`)));
  if (!counted.includes(true)) return children;
  return mergeText(lines.flatMap((line, i): AnyNode[] => {
    if (i === 0) return line.nodes;
    const breaks = line.broken || (counted[i]! && !ALERT.test(texts[i - 1]!));
    return [breaks ? { type: "break" } : { type: "text", value: "\n" }, ...line.nodes];
  }));
}

/** Turns the line endings left in text into breaks. HTML has none left: its reader reads them as spaces. */
function breakLines(node: AnyNode): void {
  if (!node.children) return;
  for (const child of node.children) breakLines(child);
  node.children = trimAroundBreaks(node.children.flatMap((child): AnyNode[] =>
    child.type === "text"
      ? String(child["value"]).split("\n").flatMap((value, i): AnyNode[] => [...(i > 0 ? [{ type: "break" }] : []), { ...child, value }])
      : [child]));
}

const ALERT = /^\[!([A-Za-z][\w-]*)\][+-]?[ \t]*/;
const ALERT_KINDS = new Set(["note", "tip", "warning", "caution", "important"]);

/** `> [!NOTE]` is an alert. A title after the marker is Obsidian's, and so is any other kind. */
function toAlert(children: AnyNode[]): AnyNode {
  const [first, ...rest] = children;
  const lead = first?.type === "paragraph" ? first.children?.[0] : undefined;
  const marker = lead?.type === "text" ? ALERT.exec(String(lead["value"])) : null;
  if (!first || !lead || !marker) return { type: "blockquote", children };

  const kind = marker[1]!.toLowerCase();
  const known = ALERT_KINDS.has(kind);
  const value = String(lead["value"]).slice(marker[0].length);
  // A line end straight after the marker means there is no title.
  const [titleLine, ...lines] = splitLines([{ ...lead, value: value.startsWith("\n") ? `\0${value}` : value }, ...first.children!.slice(1)]);
  const title = textContent({ type: "paragraph", children: titleLine ?? [] }).replace("\0", "").trim();
  const body = joinLines(lines);
  return {
    type: "admonition",
    kind: known ? kind : "custom",
    ...(known ? {} : { customKind: marker[1]! }),
    ...(title !== "" ? { title } : {}),
    children: body.every(isBlank) ? rest : [{ ...first, children: body }, ...rest],
  };
}

const isBlank = (node: AnyNode): boolean =>
  node.type === "break" || (node.type === "text" && String(node["value"]).trim() === "");

// ----------------------------------------------------------------------------- phrasing

function convertInline(parent: AnyNode, ctx: Context): AnyNode[] {
  const children = (parent.children ?? []).flatMap((child) => {
    if (child.type === "html") return [child];
    const converted = convertPhrase(child, ctx);
    for (const c of converted) record(child, c, ctx);
    return converted;
  });
  return resolveInline(sizeImages(children), ctx.inline);
}

/** A picture whose file name has spaces in it. CommonMark wants those written `<like this.png>`. */
const SPACED_IMAGE = /!\[([^\[\]\n]*)\]\(([^()<>\n"]*\s[^()<>\n"]*\.(?:png|jpe?g|gif|svg|webp|bmp|tiff?|emf|wmf))(?:\s+"([^"\n]*)")?\)/gi;
/** Pandoc attributes: `{width=50%}`, `{#fig:one .wide height=3cm}`. */
const ATTRIBUTES = /^\{((?:\s*(?:[#.][\w:.-]+|[\w-]+=(?:"[^"\n]*"|[^\s"}]+)))+)\s*\}/;

/** Obsidian writes a picture's width after its description: `![Plan|300](a.png)`. */
function obsidianSize(alt: string): Record<string, unknown> {
  const m = /^(.*)\|(\d{1,4})(?:x(\d{1,4}))?$/.exec(alt);
  return m ? { alt: m[1], ...imageSize({ width: m[2]!, ...(m[3] ? { height: m[3] } : {}) }) } : { alt };
}

function sizeImages(nodes: AnyNode[]): AnyNode[] {
  const out: AnyNode[] = [];
  for (const node of nodes) {
    const image = out.at(-1);
    const attributes = image?.type === "image" && node.type === "text" ? ATTRIBUTES.exec(String(node["value"])) : null;
    if (!image || !attributes) {
      out.push(node);
      continue;
    }
    const attrs = Object.fromEntries([...attributes[1]!.matchAll(/([\w-]+)=(?:"([^"]*)"|([^\s"]+))/g)].map((m) => [m[1]!.toLowerCase(), m[2] ?? m[3] ?? ""]));
    Object.assign(image, imageSize(attrs));
    const rest = String(node["value"]).slice(attributes[0].length);
    if (rest !== "") out.push({ ...node, value: rest });
  }
  return out;
}

/** Text, minus what is hidden, with the pictures CommonMark did not recognise. Notes what it could not resolve. */
function convertText(node: AnyNode, ctx: Context): AnyNode[] {
  const value = String(node["value"] ?? "").replace(new RegExp(`(?:${HIDDEN}+\\s*)+`, "g"), "");
  const at = node["position"] as { start: Position; end: Position } | undefined;
  // The parser forgets where text was when it finds an e-mail address in it.
  const source = at ? ctx.source.slice(at.start.offset, at.end.offset) : value;
  if (!source.includes("[")) return [{ type: "text", value }];

  for (const m of source.matchAll(/(?<![\w\])\\!])!?\[[^\[\]\n]+\]\[([^\[\]\n]+)\]/g)) if (!/^\d+$/.test(m[1]!)) ctx.noAddress.add(m[1]!);
  for (const m of source.matchAll(/(?<!\\)\[[^\[\]\n]*(?<![\w.])-?@[\w][\w:.#$%&+?<>~/-]*[^\[\]\n]*\]/g)) ctx.citations.push(m[0]);

  const out: AnyNode[] = [];
  let last = 0;
  for (const m of value.matchAll(SPACED_IMAGE)) {
    // Escaped, it is not in the source, or not without a backslash in front.
    if (!source.replaceAll(`\\${m[0]}`, "").includes(m[0])) continue;
    out.push({ type: "text", value: value.slice(last, m.index) }, { type: "image", url: m[2]!.trim(), alt: m[1]!, ...(m[3] ? { title: m[3] } : {}) });
    last = m.index + m[0].length;
  }
  return [...out, { type: "text", value: value.slice(last) }].filter((n) => n.type !== "text" || n["value"] !== "" || value === "");
}

function convertPhrase(node: AnyNode, ctx: Context): AnyNode[] {
  const titled = (from: AnyNode): Record<string, unknown> => (from["title"] ? { title: from["title"] } : {});
  switch (node.type) {
    case "text":
      return convertText(node, ctx);
    case "inlineCode":
      return [{ type: node.type, value: node["value"] ?? "" }];
    case "break":
      return [{ type: "break" }];
    case "inlineMath": {
      const value = String(node["value"] ?? "");
      // In a table cell `\|` is how a bar is written, in maths as in everything else.
      return [{ type: "inlineMath", value: ctx.inCell ? value.replace(/\\\|/g, "|") : value, ...(node["display"] ? { display: true } : {}) }];
    }
    case "emphasis": case "strong": case "delete": case "highlight": case "subscript": case "superscript": {
      const children = convertInline(node, ctx);
      return children.length === 0 ? [] : [{ type: node.type, children }];
    }
    case "footnoteReference":
      return [{ type: "footnoteReference", identifier: node["identifier"], ...(node["label"] ? { label: node["label"] } : {}) }];
    case "link":
      return [{ type: "link", url: node["url"] ?? "", ...titled(node), children: convertInline(node, ctx) }];
    case "image":
      return [{ type: "image", url: node["url"] ?? "", ...obsidianSize(String(node["alt"] ?? "")), ...titled(node) }];
    case "linkReference": {
      const target = ctx.definitions.get(String(node["identifier"]));
      if (!target) return convertInline(node, ctx);
      return [{ type: "link", url: target["url"] ?? "", ...titled(target), children: convertInline(node, ctx) }];
    }
    case "imageReference": {
      const target = ctx.definitions.get(String(node["identifier"]));
      if (!target) return [{ type: "text", value: String(node["alt"] ?? "") }];
      return [{ type: "image", url: target["url"] ?? "", alt: node["alt"] ?? "", ...titled(target) }];
    }
    default:
      ctx.diagnostics.degraded(
        DiagnosticCode.MD_UNKNOWN_CONSTRUCT,
        node.type,
        `A part of the Markdown (${node.type}) is of a kind this version does not know. Its text was kept as it is.`,
      );
      return [{ type: "text", value: String(node["value"] ?? textContent(node)) }];
  }
}

// -------------------------------------------------------------------------- HTML blocks

/** Elements that shape what is inside them, so they have to be read together with it. */
const STRUCTURAL = new Set(
  "table thead tbody tfoot tr td th caption ul ol li dl dt dd blockquote figure figcaption pre h1 h2 h3 h4 h5 h6 a b strong i em".split(" "),
);

/**
 * Finds HTML elements whose content is Markdown: index of the opening block to the closing one.
 *
 * An HTML block ends at a blank line, so `<td>`, a fenced block and `</td>` arrive as three
 * siblings. A `<div>` or `<details>` needs no pairing: it only wraps, and its content reads the
 * same without it. One pass with a stack, so a page of unclosed tags stays linear.
 */
function structuralSpans(nodes: AnyNode[]): Map<number, number> {
  const spans = new Map<number, number>();
  if (nodes.filter((n) => n.type === "html").length < 2) return spans;
  const open: { name: string; at: number }[] = [];
  nodes.forEach((node, i) => {
    if (node.type !== "html") return;
    for (const token of tokenizeHtml(String(node["value"]))) {
      if (!STRUCTURAL.has(token.name)) continue;
      if (token.kind === "open") open.push({ name: token.name, at: i });
      else if (token.kind === "close") {
        const at = open.findLastIndex((o) => o.name === token.name);
        if (at === -1) continue;
        const start = open[at]!.at;
        open.length = at;
        if (start !== i) spans.set(start, Math.max(spans.get(start) ?? 0, i));
      }
    }
  });
  // Outermost only, and spans that overlap become one.
  const merged = new Map<number, number>();
  let start = -1;
  let end = -1;
  for (const [s, e] of [...spans].sort((a, b) => a[0] - b[0])) {
    if (s > end) start = s;
    end = Math.max(end, e);
    merged.set(start, end);
  }
  return merged;
}

/** Marks where a Markdown block sits in the HTML around it, in private-use characters. */
const slot = (i: number): string => `<p>\ue000${i}\ue001</p>`;
const SLOTS = /^\s*(?:\ue000\d+\ue001\s*)+$/;

function convertHtml(parts: AnyNode[], ctx: Context): AnyNode[] {
  const slots: AnyNode[][] = [];
  const fill = (nodes: AnyNode[]): string => slot(slots.push(nodes) - 1);
  /** Kept for the way out below. Converting a part again would double the work at every level of nesting. */
  const converted = new Map<AnyNode, AnyNode[]>();
  const images: HtmlToken[] = [];
  let html = "";
  let visible = false;

  for (const part of parts) {
    if (part.type !== "html") {
      converted.set(part, convertFlow([part], ctx));
      html += fill(converted.get(part)!);
      visible = true;
      continue;
    }
    const raw = String(part["value"]);
    const tokens = tokenizeHtml(raw);
    // `<your-api-key>` alone on a line is an HTML block to Markdown and a sentence to its author.
    if (tokens.every((t) => t.kind === "text")) {
      const escaped = raw.replace(/<(?=[A-Za-z/!?])/g, "\\<");
      const reread = convertFlow(parseMdast(escaped, { frontMatter: false }).tree.children ?? [], { ...ctx, source: escaped, positions: new Map() });
      html += fill(reread);
      visible = true;
      continue;
    }
    for (let i = 0; i < tokens.length; i++) {
      const token = tokens[i]!;
      if (token.kind === "comment") {
        if (isPageBreakComment(token.raw)) {
          html += fill([{ type: "pageBreak" }]);
          visible = true;
        } else ctx.inline.comments++;
        continue;
      }
      if (token.kind === "text") {
        html += token.raw.replace(/<(?=[A-Za-z/])/g, "&lt;");
        visible ||= token.raw.trim() !== "";
        continue;
      }
      if (NOT_TEXT.has(token.name) || NOT_CONVERTIBLE.has(token.name)) {
        if (token.kind === "open" && NOT_CONVERTIBLE.has(token.name)) ctx.inline.dropped.push(token.name);
        if (token.kind === "open" && tokens[i + 1]?.kind === "close") i++;
        continue;
      }
      // The HTML reader turns it into the break. Here it only has to count as something to read.
      visible ||= isPageBreakTag(token);
      if (token.kind === "open" && token.name === "img") {
        if (!token.attrs["src"]) continue;
        images.push(token);
      }
      visible ||= token.name === "img" || token.name === "hr";
      html += rewriteTag(token);
    }
  }
  if (!visible) return [];

  const { document, diagnostics } = parseHtmlDocument(html, { path: "embedded.html" });
  const root = document.body as unknown as AnyNode;
  const found: AnyNode[] = [];
  visit(root, (n) => {
    if (n.type === "image") found.push(n);
  });
  if (found.length === images.length) found.forEach((image, i) => Object.assign(image, { ...imageSize(images[i]!.attrs), ...pick(image, "widthPx", "heightPx") }));

  const filled = new Set<number>();
  const blocks = adopt(root, slots, filled);
  if (filled.size !== slots.length) {
    // The HTML has no place for a block where the author put one. Keep everything, in order.
    if (parts.length > 1) return parts.flatMap((part) => converted.get(part) ?? convertHtml([part], ctx));
    slots.forEach((nodes, i) => {
      if (!filled.has(i)) blocks.push(...nodes);
    });
  }
  for (const d of diagnostics.all()) if (d.severity !== "info") ctx.diagnostics.add(d);
  ctx.htmlBlocks++;
  return blocks;
}

function pick(node: AnyNode, ...keys: string[]): Record<string, unknown> {
  return Object.fromEntries(keys.filter((k) => node[k] !== undefined).map((k) => [k, node[k]]));
}

/** Spells a few elements as ones every HTML reader agrees on. */
function rewriteTag(token: HtmlToken): string {
  const closing = token.kind === "close";
  switch (token.name) {
    case "summary": return closing ? "</strong></p>" : "<p><strong>";
    case "details": case "center": return closing ? "</div>" : "<div>";
    case "kbd": case "samp": case "tt": return closing ? "</code>" : "<code>";
    case "ins": return closing ? "</u>" : "<u>";
    case "var": case "cite": case "dfn": return closing ? "</em>" : "<em>";
    case "picture": case "source": case "input": case "label": case "button": return "";
    default: return token.raw;
  }
}

const PHRASING_PARENT = new Set([
  "paragraph", "heading", "emphasis", "strong", "delete", "link", "underline", "highlight", "subscript", "superscript",
  "smallCaps", "caption", "descriptionTerm", "crossReference", "insertion", "deletion",
]);
const PHRASING = new Set([
  "text", "emphasis", "strong", "delete", "inlineCode", "break", "link", "image", "underline", "highlight", "subscript",
  "superscript", "smallCaps", "inlineMath", "footnoteReference", "crossReference", "insertion", "deletion",
]);

/** Takes a tree the HTML reader made into this document: slots filled, loose text in paragraphs. */
function adopt(parent: AnyNode, slots: AnyNode[][], filled: Set<number>): AnyNode[] {
  const inPhrasing = PHRASING_PARENT.has(parent.type);
  const out: AnyNode[] = [];
  let loose: AnyNode[] = [];
  const flush = (): void => {
    const children = trimAroundBreaks(mergeText(loose));
    loose = [];
    if (!children.every(isBlank)) out.push({ type: "paragraph", children });
  };
  const takeSlots = (text: string): AnyNode[] | undefined => {
    if (!SLOTS.test(text)) return undefined;
    const indexes = [...text.matchAll(/\ue000(\d+)\ue001/g)].map((m) => Number(m[1]));
    const nodes = indexes.flatMap((i) => slots[i] ?? []);
    if (inPhrasing && !nodes.every((n) => n.type === "paragraph")) return [];
    for (const i of indexes) filled.add(i);
    return inPhrasing ? nodes.flatMap((n, i): AnyNode[] => [...(i > 0 ? [{ type: "break" }] : []), ...(n.children ?? [])]) : nodes;
  };

  for (const child of parent.children ?? []) {
    const { id: _id, contentHash: _hash, ...node } = child as AnyNode & { id?: unknown; contentHash?: unknown };
    const taken = node.type === "text" || node.type === "paragraph" ? takeSlots(textContent(node as AnyNode)) : undefined;
    if (taken) {
      if (inPhrasing) loose.push(...taken);
      else {
        flush();
        out.push(...taken);
      }
      continue;
    }
    if (Array.isArray(node.children)) node.children = adopt(node as AnyNode, slots, filled);
    let adopted = node as AnyNode;
    if (node.type === "crossReference") adopted = { type: "link", url: `#${String(node["targetKey"] ?? "")}`, children: node.children ?? [] };
    if (node.type === "insertion") adopted = { type: "underline", children: node.children ?? [] };
    if (node.type === "deletion") adopted = { type: "delete", children: node.children ?? [] };
    if (node.type === "unknown") adopted = { type: "text", value: String(node["raw"] ?? "") };

    if (PHRASING.has(adopted.type)) loose.push(adopted);
    else if (inPhrasing) {
      // `<a><h3>...</h3></a>`: a link holds words, so the heading in it can only be a line of them.
      const words = (adopted.children ?? []).every((c) => PHRASING.has(c.type)) && adopted.children?.length ? adopted.children : [{ type: "text", value: textContent(adopted) }];
      loose.push(...(loose.every(isBlank) ? [] : [{ type: "break" } as AnyNode]), ...words);
    } else {
      flush();
      if (adopted.type === "paragraph" && (adopted.children ?? []).every(isBlank)) continue;
      out.push(adopted);
    }
  }
  if (inPhrasing) return trimAroundBreaks(mergeText(loose));
  if (parent.type === "tableCell") {
    // A simple cell holds its text directly, which is also what a pipe table produces.
    if (out.length === 0) {
      const inline = trimAroundBreaks(mergeText(loose));
      return inline.length > 0 ? inline : [{ type: "paragraph", children: [] }];
    }
  }
  flush();
  return out;
}

// ------------------------------------------------------------------------------- checks

/** Drops repeated notes, and says which notes nobody can reach. */
function checkFootnotes(body: AnyNode, diagnostics: DiagnosticBag): AnyNode[] {
  const definitions = new Map<string, AnyNode>();
  const repeated = new Set<AnyNode>();
  visit(body, (n) => {
    if (n.type !== "footnoteDefinition") return;
    const id = String(n["identifier"]);
    if (definitions.has(id)) repeated.add(n);
    else definitions.set(id, n);
  });
  if (definitions.size === 0) return body.children ?? [];

  const cited = new Set<string>();
  const follow = (node: AnyNode): void => {
    if (node.type === "footnoteReference") {
      const id = String(node["identifier"]);
      if (cited.has(id)) return;
      cited.add(id);
      for (const c of definitions.get(id)?.children ?? []) follow(c);
    }
    for (const c of node.children ?? []) if (c.type !== "footnoteDefinition") follow(c);
  };
  follow(body);

  const label = (n: AnyNode): string => String(n["label"] ?? n["identifier"]);
  for (const [id, n] of definitions) {
    if (cited.has(id)) continue;
    diagnostics.degraded(
      DiagnosticCode.MD_FOOTNOTE_UNUSED,
      "footnote",
      `The footnote [^${label(n)}] is written but nothing in the text cites it, so it has no place in the document. ` +
        `Add [^${label(n)}] where it belongs, or remove it.`,
    );
  }
  for (const n of repeated) {
    diagnostics.degraded(
      DiagnosticCode.MD_FOOTNOTE_UNUSED,
      "footnote",
      `The footnote [^${label(n)}] is written twice. Only the first one was used; give the second a different name.`,
    );
  }
  return (body.children ?? []).filter((n) => !repeated.has(n));
}

const TERMINAL_CODE = /\u001b(?:\[[0-?]*[ -/]*[@-~]|\][^\u0007\u001b]*(?:\u0007|\u001b\\)|[@-Z\\-_])/g;
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;

function removeControlCharacters(body: AnyNode, diagnostics: DiagnosticBag): void {
  let removed = 0;
  const strip = (match: string): string => {
    removed += 1;
    // A form feed or vertical tab separated two words.
    return match === "\f" || match === "\v" ? " " : "";
  };
  visit(body, (n) => {
    for (const key of ["value", "alt", "title", "url"]) {
      const value = n[key];
      if (typeof value === "string") n[key] = value.replace(TERMINAL_CODE, strip).replace(CONTROL, strip);
    }
  });
  if (removed === 0) return;
  diagnostics.degraded(
    DiagnosticCode.INPUT_CONTROL_CHARACTERS,
    "control characters",
    `Removed ${removed} invisible control character(s), such as the colour codes in copied terminal output. ` +
      `Documents cannot hold them, and Word refuses a file that does.`,
  );
}

function report(ctx: Context, unclosedMath: number[]): void {
  const { diagnostics, inline } = ctx;
  for (const line of unclosedMath) {
    diagnostics.info(
      DiagnosticCode.MD_UNCLOSED_MATH,
      `An equation opens on line ${line} and is never closed, so it was kept as ordinary text. Add the closing ` +
        `delimiter if it is meant to be an equation.`,
    );
  }
  if (ctx.htmlBlocks > 0) {
    diagnostics.info(DiagnosticCode.MD_EMBEDDED_HTML_RECOVERED, `Read ${ctx.htmlBlocks} block(s) of HTML in the Markdown and converted what they show.`);
  }
  const names = (list: string[]): string => [...new Set(list)].sort().map((n) => `<${n}>`).join(", ");
  if (inline.unpaired.length > 0) {
    diagnostics.info(
      DiagnosticCode.MD_HTML_UNSUPPORTED,
      `Ignored HTML tags with no matching partner: ${names(inline.unpaired)}. The text around them was kept.`,
    );
  }
  if (inline.dropped.length > 0) {
    diagnostics.lost(
      DiagnosticCode.MD_HTML_UNSUPPORTED,
      "html",
      `Left out ${inline.dropped.length} embedded item(s) that a document cannot hold: ${names(inline.dropped)}.`,
    );
  }
  if (inline.comments > 0) {
    diagnostics.info(DiagnosticCode.MD_HTML_UNSUPPORTED, `Left out ${inline.comments} hidden HTML comment(s). They are not part of what a reader sees.`);
  }
  if (ctx.citations.length > 0) {
    diagnostics.info(
      DiagnosticCode.MD_UNRESOLVED_REFERENCE,
      `Kept ${ctx.citations.length} citation(s) as written, such as ${ctx.citations[0]}. References are not looked up, so replace them with the text you want to see.`,
    );
  }
  for (const label of ctx.noAddress) {
    diagnostics.info(
      DiagnosticCode.MD_UNRESOLVED_REFERENCE,
      `A link or picture refers to [${label}], but the file gives no address for it, so it was kept as text.`,
    );
  }
}

/**
 * Remembers where in the file a node came from.
 *
 * In a side table rather than on the node: carrying positions would make every `.mfir.json` diff
 * noisy with coordinates nobody reads.
 */
function record(source: AnyNode, target: AnyNode, ctx: Context): void {
  const start = (source["position"] as { start?: Partial<Position> } | undefined)?.start;
  if (typeof start?.line !== "number") return;
  ctx.positions.set(target, { line: start.line, column: start.column ?? 1, offset: start.offset ?? 0 });
}

/** A4: every node gets provenance. One made during conversion points at the block it is in. */
function attachProvenance(doc: MarkForgeDocument, sourceId: string, positions: Map<AnyNode, Position>): void {
  const provenance: Record<string, Provenance> = {};
  const walk = (node: AnyNode, inherited: Position): void => {
    const position = positions.get(node) ?? inherited;
    if (typeof node.id === "string") {
      provenance[node.id] = { sourceId, producedBy: ADAPTER, locator: { kind: "markdown", ...position } };
    }
    for (const c of node.children ?? []) walk(c, position);
  };
  walk(doc.body as unknown as AnyNode, { line: 1, column: 1, offset: 0 });
  doc.provenance = provenance;
}

export { cleanAssistantText } from "./clean.js";
export { decodeText } from "./encoding.js";
export { parseMdast } from "./syntax.js";
