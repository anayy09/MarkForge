/**
 * mdast to Markdown text.
 *
 * `mdast-util-to-markdown` with a pinned option set (ADR-0006) and three things done our way:
 *
 * - Escapes. The library escapes every character that could mean something somewhere, which is
 *   where `snake\_case`, `AT\&T` and `https\://` came from. Each backslash is kept only if
 *   leaving it out would parse differently.
 * - Marks. CommonMark cannot close bold between a quote and a letter, and the library's answer
 *   is to write the letter as `&#x74;`. An HTML tag says the same thing readably.
 * - Tables and maths, whose escaping rules inside a cell are GitHub's.
 */
import { defaultHandlers, toMarkdown, type Options, type State } from "mdast-util-to-markdown";
import { gfmToMarkdown } from "mdast-util-gfm";
import { frontmatterToMarkdown } from "mdast-util-frontmatter";
import { parseMdast } from "@markforge/adapters-md";
import type { AnyNode } from "@markforge/ir";
import type { MarkdownRenderOptions } from "./index.js";
import { largestSafeSet } from "./safe-subset.js";
import { layoutTable, type Align } from "./table.js";

/** Stands for a backslash we may not need. A noncharacter, so no document contains it. */
const ESC = "\ufdd0";

interface Info {
  before: string;
  after: string;
}
type Handler = { (node: AnyNode, parent: AnyNode | undefined, state: State, info: Info): string; peek?: () => string };

export function stringify(tree: AnyNode, opts: Required<MarkdownRenderOptions>): string {
  const labels = new Set<string>();
  const collect = (n: AnyNode): void => {
    if (n.type === "footnoteDefinition") labels.add(String(n["label"] ?? n["identifier"]));
    for (const c of n.children ?? []) collect(c);
  };
  collect(tree);
  const notes = [...labels].map((l) => `\n\n[^${l}]: x`).join("");
  const budget = { left: ESCAPE_BUDGET };
  /** Resolves the escapes in one block, `wrap` putting it where it will stand. */
  const settle = (value: string, wrap: (block: string) => string = (v) => v): string => settleEscapes(value, wrap, notes, budget);

  const handlers: Record<string, Handler> = {
    text: (node, _, state, info) => markEscapes(state.safe(String(node["value"] ?? ""), info as never), String(node["value"] ?? "")),
    paragraph: (node, parent, state, info) => {
      const value = within(state, ["paragraph", "phrasing"], () => state.containerPhrasing(node as never, info as never));
      // `[ ]` and `-` mean something at the start of a list item that they do not elsewhere.
      return settle(value, parent?.type === "listItem" ? (v) => `- ${v.replace(/\n/g, "\n  ")}` : undefined);
    },
    heading: (node, _, state) => {
      const depth = Number(node["depth"] ?? 1);
      const setext = opts.headings === "setext" && depth <= 2;
      const value = within(state, [setext ? "headingSetext" : "headingAtx", "phrasing"], () =>
        state.containerPhrasing(node as never, { before: setext ? "\n" : "# ", after: "\n" } as never));
      if (value === "") return "#".repeat(depth);
      return settle(setext ? `${value}\n${(depth === 1 ? "=" : "-").repeat(Math.max(3, value.length))}` : `${"#".repeat(depth)} ${value}`);
    },
    table: (node, _, state) => {
      const rows = (node.children ?? []).map((row) => (row.children ?? []).map((cell) => {
        const value = within(state, ["phrasing"], () => state.containerPhrasing(cell as never, { before: " ", after: " " } as never));
        return settle(value.replace(/\|/g, "\\|"), (v) => `| ${v} |\n| - |`);
      }));
      const columns = Math.max(1, ...rows.map((r) => r.length));
      return layoutTable(rows.map((r) => [...r, ...Array<string>(columns - r.length).fill("")]), (node["align"] as Align[] | undefined) ?? []).join("\n");
    },

    strong: mark(["**", "__"], "strong", opts.strong),
    emphasis: mark(["*", "_"], "em", opts.emphasis),
    delete: mark(["~~"], "del", "~"),
    mark: mark(["=="], "mark", "="),

    // A heading or a cell has one line, and there the library writes a space, which joins two.
    break: (_, _parent, state) => (state.stack.some((c) => c === "paragraph") ? "\\\n" : "<br>"),
    thematicBreak: (node, parent) =>
      // `---` is what people write. On line 1 it would open front matter, and under a line of
      // text in a tight list it would turn that line into a heading.
      parent?.type === "root" && (parent.children ?? []).indexOf(node) > 0 ? "---" : "***",
    math: (node) => `$$\n${String(node["value"] ?? "").replace(/\n[ \t]*(?=\n)/g, "").trim()}\n$$`,
    inlineMath: (node, _, _state, info) => inlineMath(node, info),
    raw: (node) => String(node["value"] ?? ""),
  };
  // GitHub links a bare address by itself, and that is how people write one.
  handlers["link"] = (node, parent, state, info) => {
    const label = node.children?.length === 1 && node.children[0]!.type === "text" ? String(node.children[0]!["value"]) : "";
    const alone = isSpace(info.before.slice(-1)) && isSpace(info.after.slice(0, 1));
    return alone && opts.flavor !== "commonmark" && !node["title"] && isBareLink(label, String(node["url"]))
      ? label
      : plainAddress(defaultHandlers.link(node as never, parent as never, state, info as never), String(node["url"]));
  };
  handlers["link"].peek = () => "[";
  handlers["image"] = (node, parent, state, info) =>
    plainAddress(defaultHandlers.image(node as never, parent as never, state, info as never), String(node["url"]));
  handlers["image"].peek = () => "!";
  handlers["inlineMath"]!.peek = () => "$";
  handlers["raw"]!.peek = () => "<";

  const options: Options = {
    bullet: opts.bullet,
    // Alternating bullets by depth is the library default, and it makes moving a list change
    // characters that have nothing to do with the edit.
    bulletOther: opts.bullet === "-" ? "*" : "-",
    bulletOrdered: ".",
    emphasis: opts.emphasis,
    strong: opts.strong,
    fence: opts.fence,
    // Indented code is indistinguishable from nested list content on a re-parse.
    fences: true,
    listItemIndent: opts.listIndent,
    setext: opts.headings === "setext",
    resourceLink: false,
    tightDefinitions: true,
    incrementListMarker: true,
    join: [tightJoin as never],
    extensions: [
      gfmToMarkdown(),
      frontmatterToMarkdown(["yaml", "toml"]),
      {
        handlers: handlers as never,
        unsafe: [
          { character: "=", after: "=", inConstruct: "phrasing" },
          { character: "^", inConstruct: "phrasing" },
          { character: "$", inConstruct: "phrasing" },
          { character: "\\", after: "begin\\{", inConstruct: "phrasing" },
        ],
      },
    ],
  };
  const markdown = toMarkdown(tree as never, options).replaceAll(ESC, "\\");
  return markdown.endsWith("\n") ? markdown : `${markdown}\n`;
}

function within(state: State, constructs: string[], run: () => string): string {
  const exits = constructs.map((c) => state.enter(c as never));
  const value = run();
  for (const exit of exits.reverse()) exit();
  return value;
}

/**
 * Blocks in a tight list item sit on consecutive lines, except where the second would be read
 * as part of the first: text under a quote or a table, or a list that cannot interrupt a paragraph.
 */
function tightJoin(left: AnyNode, right: AnyNode, parent: AnyNode): number | undefined {
  if (left["alertMarker"] === true) return right.type === "paragraph" || right.type === "table" || right.type === "html" ? 1 : 0;
  if (parent.type !== "listItem" || parent["spread"] === true) return undefined;
  return canTouch(left, right) ? 0 : 1;
}

/** Whether `right` can start on the line under `left` and still be read as its own block. */
export function canTouch(left: AnyNode, right: AnyNode): boolean {
  return left.type === "paragraph" && (
    right.type === "code" || right.type === "blockquote" || right.type === "heading" ||
    (right.type === "list" && (right["ordered"] !== true || (right["start"] ?? 1) === 1) && (right.children?.[0]?.children?.length ?? 0) > 0)
  );
}

// --------------------------------------------------------------------------------- marks

const isSpace = (char: string): boolean => char === "" || /\s/u.test(char);
const isPunctuation = (char: string): boolean => char === ESC || /[\p{P}\p{S}]/u.test(char);
const isWord = (char: string): boolean => !isSpace(char) && !isPunctuation(char);

/** Writes a mark with the preferred delimiter, another that works here, or the HTML tag. */
function mark(delimiters: string[], tag: string, preferred: string): Handler {
  const ordered = [...delimiters].sort((a, b) => Number(b.startsWith(preferred)) - Number(a.startsWith(preferred)));
  const handler: Handler = (node, _, state, info) => {
    const inner = within(state, [tag === "em" ? "emphasis" : "strong"], () =>
      state.containerPhrasing(node as never, { before: ordered[0]!, after: ordered[0]![0]! } as never));
    const before = info.before.slice(-1);
    const after = info.after.slice(0, 1);
    const first = inner[0] ?? "";
    const last = inner.at(-1) ?? "";
    const fits = ordered.find((d) => {
      const c = d[0]!;
      if (before === c || after === c || (c === "=" && after === ESC)) return false;
      if ((first === c || last === c) && c !== "*") return false;
      if (isSpace(first) || isSpace(last)) return false;
      // The flanking rule: punctuation just inside needs space or punctuation just outside.
      if (isPunctuation(first) && isWord(before)) return false;
      if (isPunctuation(last) && isWord(after)) return false;
      return !((c === "_" || c === "=") && (isWord(before) || isWord(after)));
    });
    return fits === undefined ? `<${tag}>${inner}</${tag}>` : fits + inner + fits;
  };
  handler.peek = () => ordered[0]![0]!;
  return handler;
}

/**
 * Undoes the escapes an address does not need: `&` between parameters, `_`, and `(` where it pairs
 * up, as in `/wiki/Ada_(name)`.
 */
function plainAddress(link: string, url: string): string {
  if (!/^[^()\s\\<]*(?:\([^()\s\\<]*\)[^()\s\\<]*)*$/.test(url) || /&(?:#|[a-z]\w*;)/i.test(url)) return link;
  const start = link.lastIndexOf("](") + 2;
  const written = link.slice(start);
  let end = 0;
  for (const char of url) {
    if (written[end] === "\\" && char !== "\\") end++;
    if (!written.startsWith(char, end)) return link;
    end += char.length;
  }
  return link.slice(0, start) + url + written.slice(end);
}

/** Whether an address written as plain text is read as a link to that address. */
function isBareLink(label: string, url: string): boolean {
  if (!/^(?:https?:\/\/|www\.|[^\s@]+@)/i.test(label)) return false;
  const only = parseMdast(label, { frontMatter: false }).tree.children?.[0]?.children;
  return only?.length === 1 && only[0]!.type === "link" && only[0]!["url"] === url;
}

/** `$x$`, or GitHub's $`x`$ where a neighbour would stop the plain form from being read. */
function inlineMath(node: AnyNode, info: Info): string {
  const value = String(node["value"] ?? "").replace(/\s*\n\s*/g, " ").trim();
  if (node["display"] === true) return `$$${value}$$`;
  const plain =
    (!/[A-Za-z0-9$\\]/.test(info.before.slice(-1)) || (/^[_^]/.test(value) && /[A-Za-z0-9]/.test(info.before.slice(-1)))) && !/[\d$]/.test(info.after.slice(0, 1)) &&
    !/[`]|\]\(|(?<!\\)\$|[/:,;-]$|^\d[\d.,]*[KMBkmb]?\s+[A-Za-z]{2}/.test(value);
  return plain || value.includes("`") ? `$${value}$` : `$\`${value}\`$`;
}

// ------------------------------------------------------------------------------- escapes

/** Finds the backslashes the library added to `value` and turns them into `ESC`. */
function markEscapes(escaped: string, value: string): string {
  let out = "";
  let j = 0;
  for (let i = 0; i < escaped.length; i++) {
    const char = escaped[i]!;
    if (char === "\\" && (value[j] !== "\\" || escaped[i + 1] === "\\")) {
      out += ESC + (escaped[++i] ?? "");
    } else if (char === "&" && value[j] !== "&") {
      const end = escaped.indexOf(";", i);
      out += escaped.slice(i, end + 1);
      i = end;
    } else {
      out += char;
    }
    j++;
  }
  return out;
}

/**
 * Characters that may be parsed again to find out which escapes matter: in all, and for one
 * block. Every block gets at least a few tries, so ordinary text never notices. Text made of
 * nothing but `*` and `[` keeps more backslashes than it needs, which is still correct.
 */
const ESCAPE_BUDGET = 300_000;
const BLOCK_BUDGET = 60_000;
const TRIES = 4;
/** What starting the parser costs, in characters. It is most of the time for a short line. */
const PARSE_COST = 200;

/** Drops every escape that makes no difference to how the block parses. */
function settleEscapes(value: string, wrap: (block: string) => string, notes: string, budget: { left: number }): string {
  const parts = value.split(ESC);
  if (parts.length === 1) return value;
  const suffix = value.includes("[^") || value.includes(`[${ESC}^`) ? notes : "";
  const build = (dropped: ReadonlySet<number>): string =>
    parts.reduce((text, part, i) => text + (i === 0 || dropped.has(i - 1) ? "" : "\\") + part, "");
  const shape = (dropped: ReadonlySet<number>): string => {
    budget.left -= value.length + PARSE_COST;
    return fingerprint(parseMdast(wrap(build(dropped)) + suffix, { frontMatter: false }).tree);
  };
  // Beyond this even a few tries are slow, and nobody wrote the paragraph.
  if (value.length > 100_000) return build(new Set());
  const meant = shape(new Set());
  const checks = Math.max(TRIES, Math.floor(Math.min(BLOCK_BUDGET, Math.max(0, budget.left)) / (value.length + PARSE_COST)));
  return build(largestSafeSet(parts.length - 1, (dropped) => shape(dropped) === meant, {
    checks,
    kindOf: (i) => parts[i + 1]![0] ?? "",
    // One escaped dollar of two is right and looks like a slip.
    whole: "$",
  }));
}

/**
 * A tree as a string, without positions. An address that became a link by being an address
 * counts as its text: that is how the reader would show it anyway.
 */
export function fingerprint(tree: AnyNode): string {
  const strip = (node: AnyNode): unknown => {
    const { position: _position, data: _data, children, ...rest } = node as AnyNode & { data?: unknown };
    if (!children) return rest;
    const kids: AnyNode[] = [];
    for (const child of children) {
      const text = child.type === "link" ? child.children?.[0] : undefined;
      const literal = child.children?.length === 1 && text?.type === "text" &&
        [text["value"], `http://${String(text["value"])}`, `mailto:${String(text["value"])}`].includes(child["url"] as string);
      const next = literal ? (text as AnyNode) : child;
      const last = kids.at(-1);
      if (next.type === "text" && last?.type === "text") kids[kids.length - 1] = { type: "text", value: `${String(last["value"])}${String(next["value"])}` } as AnyNode;
      else kids.push(next);
    }
    return { ...rest, children: kids.map(strip) };
  };
  return JSON.stringify(strip(tree));
}
