/**
 * HTML inside Markdown: which `<...>` is a tag, and what an inline tag means.
 *
 * The rule throughout is that anything a reader would have seen stays. A name HTML does not
 * define is not a tag, it is the author writing `<your-api-key>` or `List<String>`, so it is text.
 */
import { textContent, type AnyNode } from "@markforge/ir";
import { parseHtmlDocument } from "@markforge/adapters-html";

const ELEMENTS = new Set(
  ("a abbr acronym address area article aside audio b base basefont bdi bdo big blink blockquote body br button " +
    "canvas caption center cite code col colgroup data datalist dd del details dfn dialog dir div dl dt em embed " +
    "fieldset figcaption figure font footer form frame frameset h1 h2 h3 h4 h5 h6 head header hgroup hr html i " +
    "iframe img input ins kbd label legend li link main map mark marquee math menu meta meter nav nobr noframes " +
    "noscript object ol optgroup option output p param picture pre progress q rp rt ruby s samp script search " +
    "section select slot small source span strike strong style sub summary sup svg table tbody td template " +
    "textarea tfoot th thead time title tr track tt u ul var video wbr").split(" "),
);

export const VOID_ELEMENTS = new Set("area base br col embed frame hr img input link meta param source track wbr".split(" "));

/** Elements whose content is not text for the reader, dropped together with what they hold. */
export const NOT_TEXT = new Set("script style template head".split(" "));
/** The same, but the reader would have seen something there, so the author is told. */
export const NOT_CONVERTIBLE = new Set("svg math video audio iframe object canvas select textarea".split(" "));

export interface HtmlToken {
  kind: "text" | "comment" | "open" | "close";
  /** Lower case. Empty for text and comments. */
  name: string;
  raw: string;
  attrs: Record<string, string>;
}

const TOKEN = /<!--[\s\S]*?(?:-->|$)|<\?[\s\S]*?\?>|<![A-Za-z[][\s\S]*?>|<(\/?)([A-Za-z][A-Za-z0-9-]*)((?:"[^"]*"|'[^']*'|[^"'>])*)>/g;

/** Splits HTML source into tags, comments and text. Names HTML does not define come out as text. */
export function tokenizeHtml(source: string): HtmlToken[] {
  const out: HtmlToken[] = [];
  const text = (raw: string): void => {
    if (raw !== "") out.push({ kind: "text", name: "", raw, attrs: {} });
  };
  let last = 0;
  TOKEN.lastIndex = 0;
  for (let m = TOKEN.exec(source); m !== null; m = TOKEN.exec(source)) {
    text(source.slice(last, m.index));
    last = m.index + m[0].length;
    if (m[2] === undefined) {
      out.push({ kind: "comment", name: "", raw: m[0], attrs: {} });
      continue;
    }
    const name = m[2].toLowerCase();
    // `Map<Object>` and `Vec<Option>`: a real element name in the spelling of a type.
    if (!ELEMENTS.has(name) || (/^[A-Z][a-z]/.test(m[2]) && m[3]!.trim() === "")) {
      text(m[0]);
      continue;
    }
    out.push({ kind: m[1] === "/" ? "close" : "open", name, raw: m[0], attrs: m[1] === "/" ? {} : attributes(m[3]!) });
    if (m[1] === "" && (NOT_TEXT.has(name) || NOT_CONVERTIBLE.has(name))) {
      // Markup in here is not HTML text, and script source is full of stray angle brackets.
      const close = new RegExp(`</${name}\\s*>`, "gi");
      close.lastIndex = last;
      const end = close.exec(source);
      if (end) {
        last = end.index;
        TOKEN.lastIndex = last;
      }
    }
  }
  text(source.slice(last));
  return out;
}

function attributes(source: string): Record<string, string> {
  const out: Record<string, string> = Object.create(null) as Record<string, string>;
  for (const m of source.matchAll(/([^\s=/>"']+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g)) {
    const name = m[1]!.toLowerCase();
    if (!(name in out)) out[name] = decode(m[2] ?? m[3] ?? m[4] ?? "");
  }
  return out;
}

/** Resolves `&amp;` and friends by asking the HTML reader, which has the table. */
function decode(value: string): string {
  if (!value.includes("&")) return value;
  return textContent(parseHtmlDocument(`<p>${value.replace(/</g, "&lt;")}</p>`).document.body as unknown as AnyNode);
}

/** The text of a Letter page with one inch margins, which is what 100% of the width means on paper. */
const PAGE_WIDTH_PX = 624;
const PIXELS: Record<string, number> = { "": 1, px: 1, in: 96, cm: 96 / 2.54, mm: 96 / 25.4, pt: 96 / 72, "%": PAGE_WIDTH_PX / 100 };

/** A picture's size in pixels from `width="45%"`, `height=3cm` or a style. */
export function imageSize(attrs: Record<string, string>): { widthPx?: number; heightPx?: number } {
  const out: { widthPx?: number; heightPx?: number } = {};
  for (const side of ["width", "height"] as const) {
    const styled = new RegExp(`(?:^|;)\\s*${side}\\s*:\\s*([^;]+)`, "i").exec(attrs["style"] ?? "")?.[1];
    const m = /^\s*(\d+(?:\.\d+)?|\.\d+)\s*(px|in|cm|mm|pt|%|)\s*$/i.exec(styled ?? attrs[side] ?? "");
    // A share of the height has nothing to be a share of.
    if (!m || (side === "height" && m[2] === "%")) continue;
    const px = Math.round(Number(m[1]) * PIXELS[m[2]!.toLowerCase()]!);
    if (px > 0) out[side === "width" ? "widthPx" : "heightPx"] = px;
  }
  return out;
}

export function imageFrom(attrs: Record<string, string>): AnyNode | undefined {
  if (!attrs["src"]) return undefined;
  return {
    type: "image",
    url: attrs["src"],
    ...(attrs["alt"] !== undefined ? { alt: attrs["alt"] } : {}),
    ...(attrs["title"] ? { title: attrs["title"] } : {}),
    ...imageSize(attrs),
  };
}

export const isPageBreakComment = (raw: string): boolean =>
  /^<!--\s*\\?(?:page[-_ ]?break|new[-_ ]?page)\s*-->$/i.test(raw);

export const isPageBreakTag = (token: HtmlToken): boolean =>
  token.kind === "open" &&
  (/(?:page-)?break-(?:before|after)\s*:\s*(?:always|page)/i.test(token.attrs["style"] ?? "") ||
    /(?:^|\s)page-?break(?:\s|$)/i.test(token.attrs["class"] ?? ""));

// ------------------------------------------------------------------------------ inline

const MARKS: Record<string, string> = {
  sub: "subscript", sup: "superscript",
  u: "underline", ins: "underline",
  mark: "highlight",
  b: "strong", strong: "strong",
  i: "emphasis", em: "emphasis", var: "emphasis", cite: "emphasis", dfn: "emphasis",
  s: "delete", strike: "delete", del: "delete",
};
const CODE = new Set(["code", "kbd", "samp", "tt"]);

export interface InlineReport {
  comments: number;
  /** Tag names that opened or closed with no partner. */
  unpaired: string[];
  /** Embedded media with no equivalent in a document. */
  dropped: string[];
}

interface Frame {
  name: string;
  attrs: Record<string, string>;
  children: AnyNode[];
}

/**
 * Turns the tags among some siblings into nodes around what they hold.
 *
 * Markdown leaves each tag as its own node, so `H<sub>2</sub>O` arrives as five siblings.
 */
export function resolveInline(nodes: AnyNode[], report: InlineReport): AnyNode[] {
  if (!nodes.some((n) => n.type === "html" || n.type === "break")) return nodes;
  const stack: Frame[] = [{ name: "", attrs: {}, children: [] }];
  const add = (...added: AnyNode[]): void => void stack.at(-1)!.children.push(...added);
  const unwind = (depth: number): void => {
    while (stack.length > depth) {
      const frame = stack.pop()!;
      report.unpaired.push(frame.name);
      add(...frame.children);
    }
  };
  /** Closes the innermost frame of that name. False when there is none. */
  const close = (name: string): boolean => {
    let depth = stack.length - 1;
    while (depth > 0 && stack[depth]!.name !== name) depth--;
    if (depth === 0) return false;
    unwind(depth + 1);
    const frame = stack.pop()!;
    // Bold inside bold is bold. Building it anyway made a tree as deep as the file had tags.
    add(...(stack.some((f) => f.name === frame.name) ? frame.children : wrap(frame, report)));
    return true;
  };

  for (const node of nodes) {
    if (node.type !== "html") {
      add(node);
      continue;
    }
    for (const token of tokenizeHtml(String(node["value"] ?? ""))) {
      if (token.kind === "text") add({ type: "text", value: token.raw });
      else if (token.kind === "comment") report.comments++;
      else if (token.name === "br") add({ type: "break" });
      else if (token.kind === "close") {
        if (!close(token.name) && !VOID_ELEMENTS.has(token.name)) report.unpaired.push(token.name);
      } else if (token.name === "img") {
        const image = imageFrom(token.attrs);
        if (image) add(image);
      } else if (!VOID_ELEMENTS.has(token.name)) stack.push({ name: token.name, attrs: token.attrs, children: [] });
    }
  }
  unwind(1);
  return trimAroundBreaks(mergeText(stack[0]!.children));
}

function wrap(frame: Frame, report: InlineReport): AnyNode[] {
  const { name, attrs } = frame;
  if (NOT_TEXT.has(name)) return [];
  if (NOT_CONVERTIBLE.has(name)) {
    report.dropped.push(name);
    return [];
  }
  const children = mergeText(frame.children);
  if (children.length === 0) return [];
  if (MARKS[name]) return [{ type: MARKS[name], children }];
  if (CODE.has(name)) {
    const value = textContent({ type: "root", children } as AnyNode);
    return value.trim() === "" ? children : [{ type: "inlineCode", value }];
  }
  if (name === "a" && attrs["href"]) {
    return [{ type: "link", url: attrs["href"], ...(attrs["title"] ? { title: attrs["title"] } : {}), children }];
  }
  if (name === "q") return [{ type: "text", value: "\u201c" }, ...children, { type: "text", value: "\u201d" }];
  const style = attrs["style"] ?? "";
  let out = children;
  if (/font-style\s*:\s*(?:italic|oblique)/i.test(style)) out = [{ type: "emphasis", children: out }];
  if (/font-weight\s*:\s*(?:bold|[6-9]00)/i.test(style)) out = [{ type: "strong", children: out }];
  return out;
}

export function mergeText(nodes: AnyNode[]): AnyNode[] {
  const out: AnyNode[] = [];
  for (const node of nodes) {
    const last = out.at(-1);
    if (node.type === "text" && last?.type === "text") out[out.length - 1] = { ...last, value: `${String(last["value"])}${String(node["value"])}` };
    else out.push(node);
  }
  return out;
}

/** A break already separates its lines: spaces beside it would indent the next one. */
export function trimAroundBreaks(nodes: AnyNode[]): AnyNode[] {
  const out = nodes.map((node, i) => {
    if (node.type !== "text") return node;
    let value = String(node["value"]);
    if (nodes[i - 1]?.type === "break") value = value.replace(/^\s+/, "");
    if (nodes[i + 1]?.type === "break") value = value.replace(/\s+$/, "");
    return value === node["value"] ? node : { ...node, value };
  }).filter((node) => node.type !== "text" || node["value"] !== "");
  while (out[0]?.type === "break") out.shift();
  while (out.at(-1)?.type === "break") out.pop();
  return out;
}
