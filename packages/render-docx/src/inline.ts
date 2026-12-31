/** Text and everything that sits in a line of it. */
import { DiagnosticCode, textContent, type AnyNode } from "@markforge/ir";
import { encodeEntities, parseXml, decodeEntities, type XmlElement } from "@markforge/ooxml";
import { isOnlyDefinitions, ommlToTex, replaceReferences, texToOmml } from "@markforge/math";
import { report, type Note, type RenderContext } from "./context.js";
import { drawingFor } from "./images.js";
import { NAMESPACES } from "./package-parts.js";

export interface InlineFormat {
  marks: ReadonlySet<Mark>;
  inLink?: boolean;
  /** Room for a picture, in twentieths of a point. */
  width: number;
  /** The paragraph reads right to left. */
  rtl?: boolean;
}

type Mark = "b" | "i" | "strike" | "u" | "smallCaps" | "highlight" | "sub" | "sup" | "code";

const MARKS: Readonly<Record<string, Mark>> = {
  strong: "b", emphasis: "i", delete: "strike", underline: "u", smallCaps: "smallCaps",
  highlight: "highlight", subscript: "sub", superscript: "sup",
};

/** Colours Word's highlighter has. Anything else is shown in its usual yellow. */
const HIGHLIGHTS = new Set(["yellow", "green", "cyan", "magenta", "blue", "red", "darkBlue", "darkCyan", "darkGreen", "darkMagenta", "darkRed", "darkYellow", "darkGray", "lightGray", "black"]);

const RTL = "\\u0590-\\u08ff\\ufb1d-\\ufdff\\ufe70-\\ufeff";
const RTL_LETTER = new RegExp(`[${RTL}]`);
/** Words of one direction with the spaces, digits and marks between them. */
const RTL_STRETCH = new RegExp(`([${RTL}](?:[^\\p{L}]*[${RTL}])*)`, "u");
const LTR_STRETCH = new RegExp(`((?![${RTL}])\\p{L}(?:[^\\p{L}]*(?![${RTL}])\\p{L})*)`, "u");
const CJK = /[\u2e80-\u303f\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff\uff00-\uffef]/;

/** Whether text reads right to left: its first letter decides, as in every browser. */
export function isRtl(text: string): boolean {
  const first = /\p{L}/u.exec(text)?.[0];
  return first !== undefined && RTL_LETTER.test(first);
}

export function renderInline(nodes: readonly AnyNode[], ctx: RenderContext, format: InlineFormat): string {
  let out = "";
  nodes.forEach((node, i) => {
    out += renderOne(node, ctx, format, nodes[i - 1], nodes[i + 1]);
  });
  return out;
}

function renderOne(node: AnyNode, ctx: RenderContext, format: InlineFormat, before?: AnyNode, after?: AnyNode): string {
  const children = Array.isArray(node.children) ? node.children : [];
  const mark = MARKS[node.type];
  if (mark !== undefined) {
    const inner: InlineFormat = { ...format, marks: new Set([...format.marks, mark]) };
    const xml = renderInline(children, ctx, inner);
    const color = mark === "highlight" ? node["color"] : undefined;
    return typeof color === "string" && HIGHLIGHTS.has(color) ? xml.replaceAll('<w:highlight w:val="yellow"/>', `<w:highlight w:val="${color}"/>`) : xml;
  }

  switch (node.type) {
    case "text":
      return textRuns(joinLines(replaceReferences(stringOf(node, "value"), ctx.equations.labels), before, after), ctx, format);
    case "inlineCode":
      return textRuns(stringOf(node, "value").replace(/\r\n?|\n/g, " "), ctx, { ...format, marks: new Set([...format.marks, "code"]) });
    case "break":
      return "<w:r><w:br/></w:r>";
    case "link":
      return link(node, children, ctx, format);
    case "image":
      return image(node, ctx, format);
    case "inlineMath":
    case "equationBlock":
      return equation(node, ctx, format, false);
    case "footnoteReference":
      return noteReference(node, ctx, format);
    case "insertion": {
      const inner = renderInline(children, ctx, format);
      return ctx.revisionMode === "clean" || inner === "" ? inner : `<w:ins w:id="${ctx.nextRevision++}" ${revisionAttrs(node)}>${inner}</w:ins>`;
    }
    case "deletion": {
      if (ctx.revisionMode !== "showAll") return "";
      // Deleted text lives in `w:delText`. A reader that finds `w:t` inside `w:del` takes the
      // text as still there.
      const inner = renderInline(children, ctx, format)
        .replace(/<w:t( xml:space="preserve")?>/g, "<w:delText$1>").replace(/<\/w:t>/g, "</w:delText>");
      return inner === "" ? "" : `<w:del w:id="${ctx.nextRevision++}" ${revisionAttrs(node)}>${inner}</w:del>`;
    }
    case "comment":
      ctx.counts.comments += 1;
      return renderInline(children, ctx, format);
    case "crossReference":
      return crossReference(node, ctx, format);
    case "citation": {
      const keys = Array.isArray(node["keys"]) ? (node["keys"] as string[]) : [];
      const text = `[${[stringOf(node, "prefix"), keys.map((k) => `@${k}`).join("; "), stringOf(node, "suffix")].filter(Boolean).join(" ")}]`;
      report(ctx, node, DiagnosticCode.RENDER_CONSTRUCT_DROPPED, `The citation ${text} is written as plain text. Add it with Word's own citation tools if you need a live one.`);
      return textRuns(text, ctx, format);
    }
    case "html":
      return textRuns(htmlText(node, ctx), ctx, format, /^\s*<br\b[^>]*>\s*$/i.test(stringOf(node, "value")));
    case "unknown":
      return textRuns(unknownText(node, ctx), ctx, format);
    case "linkReference":
      // The Markdown reader resolves these, so one that is left points at nothing.
      report(ctx, node, DiagnosticCode.RENDER_CONSTRUCT_DROPPED, `The link [${stringOf(node, "label") || stringOf(node, "identifier")}] has no address anywhere in the document, so only its text is written.`);
      return renderInline(children, ctx, format);
    case "imageReference":
      report(ctx, node, DiagnosticCode.RENDER_CONSTRUCT_DROPPED, `The picture [${stringOf(node, "label") || stringOf(node, "identifier")}] has no address anywhere in the document, so its description is written instead.`);
      return textRuns(`[${stringOf(node, "alt") || stringOf(node, "identifier") || "picture"}]`, ctx, format);
    default: {
      report(ctx, node, DiagnosticCode.RENDER_CONSTRUCT_DROPPED, `Something here has no equivalent in Word ("${node.type}"). ${children.length > 0 ? "Its text is kept without it." : "It was left out."}`);
      return renderInline(children, ctx, format);
    }
  }
}

export const stringOf = (node: AnyNode, key: string): string => (typeof node[key] === "string" ? (node[key] as string) : "");

/**
 * A line break in the source is a space, except between Chinese or Japanese characters, where
 * a space would be a visible gap in the middle of a sentence.
 */
function joinLines(value: string, before: AnyNode | undefined, after: AnyNode | undefined): string {
  if (!/[\r\n]/.test(value)) return value;
  return value.replace(/[ \t]*(?:\r\n?|\n)[ \t]*/g, (match, at: number) => {
    const left = at > 0 ? value.slice(0, at) : before ? textContent(before) : "";
    const right = value.slice(at + match.length) || (after ? textContent(after) : "");
    return CJK.test([...left].at(-1) ?? "") && CJK.test([...right][0] ?? "") ? "" : " ";
  });
}

/** Text as runs. Right-to-left stretches get runs of their own, or Word orders them wrongly. */
export function textRuns(value: string, ctx: RenderContext, format: InlineFormat, isBreak = false): string {
  if (isBreak) return "<w:r><w:br/></w:r>";
  // Colour codes from a terminal go whole; removing only the escape would leave `[31m` behind.
  // eslint-disable-next-line no-control-regex
  const text = value.replace(/\u001b\[[0-9;?]*[A-Za-z]|[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, () => {
    ctx.counts.controlCharacters += 1;
    return "";
  });
  if (text === "") return "";
  // Marks and digits take the direction of the paragraph, so the split is on the other one.
  const parts = format.rtl === true ? text.split(LTR_STRETCH) : RTL_LETTER.test(text) ? text.split(RTL_STRETCH) : [text];
  return parts
    .map((part, i) => {
      if (part === "") return "";
      const content = part.replace(/\r\n?|\n/g, " ").split("\t").map((piece) => (piece === "" ? "" : `<w:t xml:space="preserve">${encodeEntities(piece)}</w:t>`)).join("<w:tab/>");
      return `<w:r>${runProperties(ctx, format, (i % 2 === 1) !== (format.rtl === true))}${content}</w:r>`;
    })
    .join("");
}

/** Only what the text itself means. Fonts and sizes belong to the styles. */
function runProperties(ctx: RenderContext, format: InlineFormat, rtl: boolean): string {
  const { marks, inLink } = format;
  const code = marks.has("code");
  const linkStyle = inLink ? ctx.styles.id("link") : undefined;
  const style = code ? ctx.styles.id("inlineCode") : linkStyle;
  // The schema fixes this order, and Word enforces it.
  const props =
    (style === undefined ? "" : `<w:rStyle w:val="${encodeEntities(style)}"/>`) +
    (marks.has("b") ? `<w:b/>${rtl ? "<w:bCs/>" : ""}` : "") +
    (marks.has("i") ? `<w:i/>${rtl ? "<w:iCs/>" : ""}` : "") +
    (marks.has("smallCaps") ? "<w:smallCaps/>" : "") +
    (marks.has("strike") ? "<w:strike/>" : "") +
    // A run has one character style. Code in a link takes the code style and says the rest.
    (code && inLink ? `<w:color w:val="${ctx.styles.color(linkStyle) ?? "0563C1"}"/>` : "") +
    (marks.has("highlight") ? '<w:highlight w:val="yellow"/>' : "") +
    (marks.has("u") || (code && inLink) ? '<w:u w:val="single"/>' : "") +
    (marks.has("sub") ? '<w:vertAlign w:val="subscript"/>' : marks.has("sup") ? '<w:vertAlign w:val="superscript"/>' : "") +
    (rtl ? "<w:rtl/>" : "");
  return props === "" ? "" : `<w:rPr>${props}</w:rPr>`;
}

/** Who and when, as the source recorded them. A missing date is left out, never made up. */
function revisionAttrs(node: AnyNode): string {
  const date = stringOf(node, "date");
  return `w:author="${encodeEntities(stringOf(node, "author"))}"${date === "" ? "" : ` w:date="${encodeEntities(date)}"`}`;
}

// --- Links -----------------------------------------------------------------

const ALLOWED_SCHEMES = new Set(["http", "https", "mailto", "tel", "ftp"]);

/** The address to write, or why there is none. Exported for its tests. */
export function linkTarget(url: string): { target: string } | { blocked: string } {
  // Browsers ignore these inside an address, so `java\nscript:` has to be seen for what it is.
  // eslint-disable-next-line no-control-regex
  const clean = url.trim().replace(/[\u0000-\u001f\u007f]/g, "");
  if (clean === "") return { blocked: "it has no address" };
  const scheme = /^([A-Za-z][A-Za-z0-9+.-]*):/.exec(clean)?.[1]?.toLowerCase();
  if (scheme !== undefined && !ALLOWED_SCHEMES.has(scheme)) return { blocked: `addresses starting with "${scheme}:" are not safe to open from a document` };
  // Word reads `//host` as a network share and would sign in to it.
  if (/^\/\//.test(clean)) return { target: escapeUrl(`https:${clean}`) };
  if (/^[\\/]{2}/.test(clean)) return { blocked: "it points at a network share" };
  return { target: escapeUrl(clean) };
}

/** Characters no address may hold. Word calls the whole file corrupt over some of them. */
const escapeUrl = (url: string): string =>
  url
    .replace(/%(?![0-9A-Fa-f]{2})/g, "%25")
    .replace(/[\s"<>\\^`{|}]/g, (c) => encodeURIComponent(c));

function link(node: AnyNode, children: readonly AnyNode[], ctx: RenderContext, format: InlineFormat): string {
  const url = stringOf(node, "url");
  const label = textContent(node) || url;
  const title = stringOf(node, "title");
  const tooltip = title === "" ? "" : ` w:tooltip="${encodeEntities([...title].slice(0, 255).join(""))}"`;
  const shown = children.length > 0 ? children : [{ type: "text", value: url }];

  if (url.startsWith("#")) {
    const slug = decode(url.slice(1));
    const anchor = ctx.anchors.get(slug) ?? ctx.anchors.get(slug.toLowerCase()) ?? (/^(top)?$/i.test(slug) ? "_top" : undefined);
    if (anchor === undefined) {
      report(ctx, node, DiagnosticCode.RENDER_LINK_BLOCKED, `The link "${label}" points at "${url}", and no heading in the document has that name, so only its text is written.`);
      return renderInline(shown, ctx, format);
    }
    return hyperlink(`w:anchor="${encodeEntities(anchor)}"`);
  }

  const address = linkTarget(url);
  if ("blocked" in address) {
    report(ctx, node, DiagnosticCode.RENDER_LINK_BLOCKED, `The link on "${label}" was written as plain text: ${address.blocked}.`);
    return renderInline(shown, ctx, format);
  }
  return hyperlink(`r:id="${ctx.rels.add("hyperlink", address.target, true)}"`);

  function hyperlink(target: string): string {
    const inner = renderInline(shown, ctx, { ...format, inLink: true });
    return inner === "" ? "" : `<w:hyperlink ${target}${tooltip} w:history="1">${inner}</w:hyperlink>`;
  }
}

function decode(fragment: string): string {
  try {
    return decodeURIComponent(fragment);
  // degradation: benign, because a stray `%` means the fragment was never encoded in the first place
  } catch {
    return fragment;
  }
}

function crossReference(node: AnyNode, ctx: RenderContext, format: InlineFormat): string {
  const label = stringOf(node, "label");
  const targetId = stringOf(node, "targetId");
  const key = stringOf(node, "targetKey");
  const heading = targetId === "" ? undefined : [...ctx.headings].find(([n]) => n.id === targetId)?.[1];
  const anchor = heading?.bookmark ?? ctx.anchors.get(key.replace(/^#/, ""));
  const text = label || textContent(node) || heading?.text || key;
  const show = (inner: InlineFormat): string =>
    node.children && node.children.length > 0 ? renderInline(node.children, ctx, inner) : textRuns(text, ctx, inner);
  if (anchor !== undefined) return `<w:hyperlink w:anchor="${encodeEntities(anchor)}" w:history="1">${show({ ...format, inLink: true })}</w:hyperlink>`;
  report(ctx, node, DiagnosticCode.RENDER_CONSTRUCT_DROPPED, `The cross-reference "${text}" is written as plain text, because what it points at was not found.`);
  return show(format);
}

// --- Pictures --------------------------------------------------------------

function image(node: AnyNode, ctx: RenderContext, format: InlineFormat): string {
  const drawing = drawingFor(node, ctx, format.width);
  if (drawing !== undefined) return drawing;
  const url = stringOf(node, "url");
  const alt = stringOf(node, "alt") || (/^data:/i.test(url) ? "" : url.split(/[?#]/)[0]!.split("/").at(-1)!) || "picture";
  // A picture that names an address has already been reported by whoever tried to load it.
  if (url === "" || node["resourceId"] !== undefined) report(ctx, node, DiagnosticCode.IMAGE_NOT_LOADED, `The picture "${alt}" could not be added: the document does not hold it in a form Word can show. Its description is shown instead.`);
  const address = /^(https?:)?\/\//i.test(url) && !format.inLink ? linkTarget(url) : undefined;
  if (address && "target" in address) {
    return `<w:hyperlink r:id="${ctx.rels.add("hyperlink", address.target, true)}" w:history="1">${textRuns(alt, ctx, { ...format, inLink: true })}</w:hyperlink>`;
  }
  // Brackets say "a picture belongs here". A link already stands out, and reads better without.
  return textRuns(format.inLink ? alt : `[${alt}]`, ctx, format);
}

// --- Equations -------------------------------------------------------------

/**
 * An equation, as something Word can edit. `ownParagraph` asks for the displayed form, which
 * Word honours only when nothing else is in the paragraph.
 */
export function equation(node: AnyNode, ctx: RenderContext, format: InlineFormat, ownParagraph: boolean): string {
  const isBlock = node.type === "equationBlock";
  const notation = isBlock ? stringOf(node, "notation") : "tex";
  const source = stringOf(node, isBlock ? "source" : "value");
  const original = notation === "omml" ? source : stringOf(node, "omml");
  if (original !== "") {
    const usable = wordEquation(original, ownParagraph);
    if (usable !== undefined) {
      ctx.counts.equations += 1;
      return usable;
    }
  }

  let tex = source;
  let reason = "";
  if (notation === "tex") {
    // An equation that only defines commands prints nothing, in TeX and here.
    if (isOnlyDefinitions(source)) return "";
    const converted = texToOmml(ctx.equations.tex.get(node) ?? source, { display: ownParagraph, macros: ctx.equations.macros });
    if (converted.ok) {
      ctx.counts.equations += 1;
      for (const note of converted.notes) report(ctx, node, DiagnosticCode.RENDER_EQUATION_CONVERTED, `In an equation: ${note}.`, "info");
      return converted.value;
    }
    reason = converted.reason;
  } else if (notation === "omml") {
    const read = ommlToTex(source);
    tex = read.ok ? read.value : textOnly(source);
    reason = "its Word markup is damaged";
  } else {
    reason = "it is written in MathML";
    tex = textOnly(source);
  }

  ctx.counts.equationsAsText += 1;
  const shown = notation === "tex" && source !== "" ? (ownParagraph || node["display"] === true ? `$$${tex}$$` : `$${tex}$`) : tex;
  report(ctx, node, DiagnosticCode.RENDER_EQUATION_AS_TEXT, `An equation could not be turned into a Word equation (${reason}), so its source is shown as text: ${shown.length > 60 ? `${shown.slice(0, 57)}...` : shown}`);
  return textRuns(shown, ctx, format);
}

const textOnly = (xml: string): string => decodeEntities(xml.replace(/<[^>]*>/g, ""));

/** The markup an equation was read from, if it can go into this document as it is. */
function wordEquation(omml: string, ownParagraph: boolean): string | undefined {
  let root: XmlElement;
  try {
    root = parseXml(omml);
  // degradation: caller-diagnoses. It falls back to the TeX, and reports if that fails too.
  } catch {
    return undefined;
  }
  if (root.name !== "m:oMath" && root.name !== "m:oMathPara") return undefined;
  for (const [, prefix] of omml.matchAll(/[<\s/]([A-Za-z][\w.-]*):[A-Za-z]/g)) {
    if (prefix !== "xml" && prefix !== "xmlns" && !(`xmlns:${prefix}` in NAMESPACES)) return undefined;
  }
  // References to other parts of the file it came from would dangle here.
  if (/\sr:\w+=/.test(omml)) return undefined;
  if (ownParagraph) return root.name === "m:oMath" ? `<m:oMathPara>${omml}</m:oMathPara>` : omml;
  if (root.name === "m:oMath") return omml;
  return omml.replace(/^[\s\S]*?(?=<m:oMath[\s>/])/, "").replace(/<\/m:oMathPara>\s*$/, "");
}

// --- Footnotes -------------------------------------------------------------

function noteReference(node: AnyNode, ctx: RenderContext, format: InlineFormat): string {
  const id = stringOf(node, "identifier");
  const definition = ctx.notes.definitions.get(id);
  if (!definition) {
    report(ctx, node, DiagnosticCode.RENDER_CONSTRUCT_DROPPED, `The footnote "${id}" is referred to but never written, so its marker is shown as text.`);
    return textRuns(`[^${stringOf(node, "label") || id}]`, ctx, format);
  }

  const cited = ctx.notes.cited.get(id);
  if (cited?.bookmark !== undefined) return repeatedNote(cited, ctx);
  if (ctx.notes.open.length > 0) return noteInsideNote(id, definition, ctx, format);

  const kind = definition["kind"] === "endnote" ? "endnote" : "footnote";
  const number = [...ctx.notes.cited.values()].filter((n) => n.kind === kind).length + 1;
  const note: Note = { node: definition, kind, id: ctx.notes.firstId[kind] + number - 1, number };
  if ((ctx.notes.citations.get(id) ?? 1) > 1) note.bookmark = ctx.bookmarks.name(`_Ref_note_${kind}_${number}`);
  ctx.notes.cited.set(id, note);
  const run = `<w:r>${noteStyle(note, ctx)}<w:${kind}Reference w:id="${note.id}"/></w:r>`;
  return note.bookmark === undefined ? run : ctx.bookmarks.around(note.bookmark, run);
}

const noteStyle = (note: Pick<Note, "kind">, ctx: RenderContext): string => {
  const style = ctx.styles.id(`${note.kind}Reference`);
  return style === undefined ? '<w:rPr><w:vertAlign w:val="superscript"/></w:rPr>' : `<w:rPr><w:rStyle w:val="${encodeEntities(style)}"/></w:rPr>`;
};

/** Word allows one reference per note. A second citation is a field that repeats its number. */
function repeatedNote(note: Note, ctx: RenderContext): string {
  const style = noteStyle(note, ctx);
  const field = (type: string): string => `<w:r>${style}<w:fldChar w:fldCharType="${type}"/></w:r>`;
  return (
    field("begin") + `<w:r>${style}<w:instrText xml:space="preserve"> NOTEREF ${note.bookmark!} \\f \\h </w:instrText></w:r>` +
    field("separate") + `<w:r>${style}<w:t>${note.number}</w:t></w:r>` + field("end")
  );
}

/** Word has no footnotes inside footnotes, so the inner one goes in brackets where it was cited. */
function noteInsideNote(id: string, definition: AnyNode, ctx: RenderContext, format: InlineFormat): string {
  if (ctx.notes.open.includes(id)) return textRuns(`[^${id}]`, ctx, format);
  report(ctx, definition, DiagnosticCode.RENDER_CONSTRUCT_DROPPED, `The footnote "${id}" is only cited inside another footnote, which Word does not allow, so its text is written there in brackets.`);
  ctx.notes.mentioned.add(id);
  ctx.notes.open.push(id);
  const paragraphs = (definition.children ?? []).map((block) =>
    block.type === "paragraph" ? renderInline(block.children ?? [], ctx, format) : textRuns(textContent(block), ctx, format));
  ctx.notes.open.pop();
  return textRuns(" (", ctx, format) + paragraphs.filter((p) => p !== "").join(textRuns(" ", ctx, format)) + textRuns(")", ctx, format);
}

// --- What Word has nothing for ----------------------------------------------

/**
 * The readable part of HTML the reader could not turn into anything.
 *
 * Tags alone hold no words and vanish; text between them stays. Showing the markup itself
 * would put `<div align="center">` in someone's report.
 */
export function htmlText(node: AnyNode, ctx: RenderContext): string {
  const raw = stringOf(node, "value");
  if (/^\s*(<!--[\s\S]*?-->\s*)+$/.test(raw)) {
    report(ctx, node, DiagnosticCode.RENDER_CONSTRUCT_DROPPED, "A hidden HTML comment was left out of the Word file.", "info");
    return "";
  }
  const text = decodeEntities(raw.replace(/<!--[\s\S]*?-->/g, "").replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, "").replace(/<br\b[^>]*>/gi, " ").replace(/<\/?[A-Za-z][^>]*>/g, "")).replace(/&nbsp;/g, "\u00a0");
  const shown = raw.trim().length > 60 ? `${raw.trim().slice(0, 57)}...` : raw.trim();
  if (text.trim() === "") {
    if (raw.trim() !== "" && !/^\s*<br\b[^>]*>\s*$/i.test(raw)) report(ctx, node, DiagnosticCode.RENDER_CONSTRUCT_DROPPED, `The HTML ${shown} has no equivalent in Word and was left out.`);
    return "";
  }
  report(ctx, node, DiagnosticCode.RENDER_CONSTRUCT_DROPPED, `HTML that has no equivalent in Word was reduced to its text: ${shown}`);
  return text;
}

export function unknownText(node: AnyNode, ctx: RenderContext): string {
  const raw = stringOf(node, "raw") || stringOf(node, "value");
  const text = node["renderHint"] === "drop" || node["rawIsResourceId"] === true ? "" : /^\s*<[\s\S]*>\s*$/.test(raw) ? textOnly(raw) : raw;
  const what = stringOf(node, "construct") || "part of the document";
  report(ctx, node, DiagnosticCode.RENDER_CONSTRUCT_DROPPED, `Something MarkForge does not recognise (${what}) ${text.trim() === "" ? "was left out" : "is written as plain text"}.`);
  return text.trim() === "" ? "" : text;
}
