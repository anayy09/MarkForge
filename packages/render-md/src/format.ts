/**
 * `fmt`: tidy a Markdown file without changing what it says.
 *
 * It works on the source text. The file is parsed only to learn where blocks are; every change
 * is a small edit at a known place, and whatever has no edit stays byte for byte: HTML, maths,
 * code, wikilinks, `:::` fences, template tags, line wrapping, bullets, numbering, line endings.
 * Printing the parsed tree back out, which is what this once did, rewrote 68 of 70 README files
 * and broke every construct the parser had no node for.
 *
 * What is tidied: spaces at line ends that are not line breaks, runs of blank lines, a missing
 * blank line between two blocks, padding in pipe tables, spaces after `#`, and the end of the file.
 *
 * The edits are then checked rather than trusted. The result is parsed again, and any edit that
 * changes the document is left out.
 */
import { parseMdast } from "@markforge/adapters-md";
import type { AnyNode } from "@markforge/ir";
import type { MarkdownRenderOptions } from "./index.js";
import { largestSafeSet } from "./safe-subset.js";
import { fingerprint } from "./stringify.js";
import { canLineUp, layoutTable, type Align } from "./table.js";

export interface FormatResult {
  markdown: string;
  changed: boolean;
}

interface Edit {
  start: number;
  end: number;
  text: string;
}

/** Edits that only make sense together, such as the two ends of `*emphasis*`. */
interface Change {
  edits: Edit[];
}

interface Point {
  line: number;
  column: number;
  offset: number;
}

const startOf = (node: AnyNode): Point => (node["position"] as { start: Point }).start;
const endOf = (node: AnyNode): Point => (node["position"] as { end: Point }).end;

/** The style choices that can be applied in place. Unset means "as the author has it". */
export type FormatOptions = Pick<MarkdownRenderOptions, "bullet" | "emphasis" | "strong" | "fence" | "headings">;

export function formatMarkdown(source: string, options: FormatOptions = {}): FormatResult {
  const bom = source.startsWith("\ufeff") ? "\ufeff" : "";
  const text = source.slice(bom.length);
  if (text.trim() === "") return { markdown: source, changed: false };

  // Styles first: they are inside the lines that tidying a table lays out again.
  const styled = Object.values(options).some((v) => v !== undefined) ? make(text, (tree) => styleChanges(text, tree, options)) : text;
  const markdown = bom + make(styled, (tree) => tidyChanges(styled, tree));
  return { markdown, changed: markdown !== source };
}

/** Makes the changes that leave the document saying what it said. */
function make(text: string, find: (tree: AnyNode) => Change[]): string {
  const { tree } = parseMdast(text);
  const kept = safeInBlocks(text, tree, find(tree));
  if (kept.length === 0) return text;
  const meant = fingerprint(tree);
  const chosen = largestSafeSet(kept.length, (set) => fingerprint(parseMdast(apply(text, kept.filter((_, i) => set.has(i)))).tree) === meant, { checks: 40 });
  return apply(text, kept.filter((_, i) => chosen.has(i)));
}

/**
 * Drops the changes that alter the block they are in, checking each block by itself.
 *
 * The whole file is checked afterwards all the same. This keeps a refusal cheap: finding one bad
 * edit by parsing a book over and over took seconds for each.
 */
function safeInBlocks(text: string, tree: AnyNode, changes: Change[]): Change[] {
  const blocks = (tree.children ?? []).filter((b) => b["position"]).map((b) => ({ start: startOf(b).offset - startOf(b).column + 1, end: endOf(b).offset }));
  const inside = blocks.map((): Change[] => []);
  const between: Change[] = [];
  let at = 0;
  for (const change of changes) {
    while (at < blocks.length && blocks[at]!.end < change.edits[0]!.start) at++;
    const block = blocks[at];
    const [first, last] = [change.edits[0]!, change.edits.at(-1)!];
    if (block && first.start >= block.start && last.end <= block.end && first.end > first.start) inside[at]!.push(change);
    else between.push(change);
  }
  const safe = inside.flatMap((own, i) => {
    if (own.length === 0) return [];
    const { start, end } = blocks[i]!;
    const source = text.slice(start, end);
    const moved = own.map((c) => ({ ...c, edits: c.edits.map((e) => ({ ...e, start: e.start - start, end: e.end - start })) }));
    const meant = fingerprint(parseMdast(source, { frontMatter: start === 0 }).tree);
    const kept = largestSafeSet(own.length, (chosen) =>
      fingerprint(parseMdast(apply(source, moved.filter((_, k) => chosen.has(k))), { frontMatter: start === 0 }).tree) === meant,
    { checks: Math.max(4, Math.floor(100_000 / source.length)) });
    return own.filter((_, k) => kept.has(k));
  });
  return [...safe, ...between];
}

function apply(text: string, changes: Change[]): string {
  let out = "";
  let at = 0;
  for (const edit of changes.flatMap((c) => c.edits).sort((a, b) => a.start - b.start || a.end - b.end)) {
    out += text.slice(at, edit.start) + edit.text;
    at = edit.end;
  }
  return out + text.slice(at);
}

/** Nodes whose every character is content. */
const VERBATIM = new Set(["code", "inlineCode", "html", "math", "inlineMath", "yaml", "toml"]);

/**
 * Lines other tools read together with the block beside them: `{: .class}`, `{% tag %}`,
 * `:::note`, `!!! note`, a `: definition`, an Obsidian `%%` comment. No blank line goes there.
 */
const ATTACHED = /^[ \t]*(?:\{|:|!!!|\?\?\?|%%|<|\^)/;

function tidyChanges(text: string, tree: AnyNode): Change[] {
  const changes: Change[] = [];
  const add = (...edits: Edit[]): void => void changes.push({ edits });
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const lines = lineTable(text);
  const lineText = (n: number): string => text.slice(lines[n - 1]!.start, lines[n - 1]!.end);
  /** Lines spoken for by a verbatim node or a table, by number from 1. */
  const taken = new Set<number>();
  const breaks = new Set<number>();
  const blankRemoved = new Set<number>();

  const walk = (node: AnyNode, parent: AnyNode | undefined): void => {
    if (!node["position"]) return;
    if (VERBATIM.has(node.type)) {
      const last = endOf(node).line;
      for (let n = startOf(node).line; n <= last; n++) taken.add(n);
      // Space after the last character is outside the node.
      if (text.slice(endOf(node).offset, lines[last - 1]!.end).trim() === "" && node.type !== "html") taken.delete(last);
    }
    if (node.type === "break") breaks.add(startOf(node).offset);
    if (node.type === "table") {
      const rows = tableEdits(text, node, lines);
      if (rows) {
        for (let n = startOf(node).line; n <= endOf(node).line; n++) taken.add(n);
        add(...rows);
      }
    }
    if (node.type === "heading") headingEdits(text, node, parent).forEach((e) => add(e));

    const children = node.children ?? [];
    if (["root", "blockquote", "list", "listItem", "footnoteDefinition"].includes(node.type)) {
      for (let i = 1; i < children.length; i++) {
        const left = children[i - 1]!;
        const right = children[i]!;
        const from = endOf(left).line + 1;
        const to = startOf(right).line - 1;
        // Everything between two blocks is blank but for the `>` of a quote around them.
        for (let n = from + 1; n <= to; n++) blankRemoved.add(n);
        if (node.type === "root" && to < from && startOf(right).line > endOf(left).line && wantsGap(left, right, lineText)) {
          const start = lines[startOf(right).line - 1]!.start;
          add({ start, end: start, text: eol });
        }
      }
    }
    for (const child of children) walk(child, node);
  };
  walk(tree, undefined);

  const first = tree.children?.[0] ? startOf(tree.children[0]).line : 1;
  const last = lines.length;
  let content = last;
  while (content > 1 && lineText(content).trim() === "") content--;

  for (let n = 1; n <= last; n++) {
    const { start, end, next } = lines[n - 1]!;
    if (n < first && lineText(n).trim() === "") {
      add({ start, end: next, text: "" });
    } else if (n > content) {
      if (n === content + 1 && next > start) add({ start, end: text.length, text: "" });
      break;
    } else if (blankRemoved.has(n) && /^[ \t>]*$/.test(lineText(n))) {
      add({ start, end: next, text: "" });
    } else if (!taken.has(n)) {
      const space = /[ \t]+$/.exec(lineText(n));
      if (space && !breaks.has(start + space.index)) add({ start: start + space.index, end, text: "" });
    }
  }
  if (lines[content - 1]!.next === lines[content - 1]!.end) add({ start: text.length, end: text.length, text: eol });

  // Two edits in one place would undo each other's offsets; the first to claim it stands.
  const order = changes.flatMap((change) => change.edits.map((edit) => ({ change, edit }))).sort((a, b) => a.edit.start - b.edit.start || a.edit.end - b.edit.end);
  const dropped = new Set<Change>();
  let reach = -1;
  for (const { change, edit } of order) {
    if (edit.start < reach) dropped.add(change);
    else reach = Math.max(reach, edit.end);
  }
  return changes
    .map((change) => ({ change, edits: change.edits.filter((e) => text.slice(e.start, e.end) !== e.text) }))
    .filter(({ change, edits }) => edits.length > 0 && !dropped.has(change))
    .map(({ edits }) => ({ edits }))
    .sort((a, b) => a.edits[0]!.start - b.edits[0]!.start);
}

function lineTable(text: string): { start: number; end: number; next: number }[] {
  const lines = [];
  let start = 0;
  for (const m of text.matchAll(/\r\n|\n|\r/g)) {
    lines.push({ start, end: m.index, next: m.index + m[0].length });
    start = m.index + m[0].length;
  }
  if (start < text.length) lines.push({ start, end: text.length, next: text.length });
  return lines;
}

function wantsGap(left: AnyNode, right: AnyNode, lineText: (n: number) => string): boolean {
  // `<!-- prettier-ignore -->` and its like belong to the next line.
  if (left.type === "html" || right.type === "html") return false;
  if (left.type === right.type && (left.type === "definition" || left.type === "footnoteDefinition")) return false;
  return !ATTACHED.test(lineText(endOf(left).line)) && !ATTACHED.test(lineText(startOf(right).line));
}

function headingEdits(text: string, node: AnyNode, parent: AnyNode | undefined): Edit[] {
  const start = startOf(node).offset;
  const atx = /^(#{1,6})([ \t]+)(?=\S)/.exec(text.slice(start, endOf(node).offset));
  if (!atx) return [];
  const edits: Edit[] = [{ start: start + atx[1]!.length, end: start + atx[0].length, text: " " }];
  // Up to three spaces before a heading mean nothing at the top level.
  const column = startOf(node).column - 1;
  if (parent?.type === "root" && column > 0) edits.unshift({ start: start - column, end: start, text: "" });
  return edits;
}

function styleChanges(text: string, tree: AnyNode, options: FormatOptions): Change[] {
  const changes: Change[] = [];
  const walk = (node: AnyNode, parent: AnyNode | undefined): void => {
    if (!node["position"]) return;
    const edits = [...styleEdits(text, node, parent, options), ...headingStyle(text, node, parent, options)].filter((e) => text.slice(e.start, e.end) !== e.text);
    if (edits.length > 0) changes.push({ edits });
    for (const child of node.children ?? []) walk(child, node);
  };
  walk(tree, undefined);
  return changes.sort((a, b) => a.edits[0]!.start - b.edits[0]!.start);
}

/** `#` to underlined or back. As two edits, so that a style inside the title can change as well. */
function headingStyle(text: string, node: AnyNode, parent: AnyNode | undefined, options: FormatOptions): Edit[] {
  if (node.type !== "heading" || !options.headings) return [];
  const start = startOf(node).offset;
  const end = endOf(node).offset;
  const source = text.slice(start, end);
  const depth = Number(node["depth"]);
  const atx = /^#{1,6}[ \t]+(?=\S)/.exec(source)?.[0];
  if (options.headings === "atx") {
    const underline = /[ \t]*(\r?\n)[ \t]*(?:=+|-+)[ \t]*$/.exec(source);
    if (source.startsWith("#") || !underline || source.slice(0, underline.index).includes("\n")) return [];
    return [{ start, end: start, text: `${"#".repeat(depth)} ` }, { start: start + underline.index, end, text: "" }];
  }
  if (atx === undefined || depth > 2 || parent?.type !== "root") return [];
  const closing = /(?:[ \t]+#+)?[ \t]*$/.exec(source)!.index;
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  return [{ start, end: start + atx.length, text: "" }, { start: start + closing, end, text: `${eol}${(depth === 1 ? "=" : "-").repeat(Math.max(3, closing - atx.length))}` }];
}

/** Edits for a style the caller asked for by name. */
function styleEdits(text: string, node: AnyNode, parent: AnyNode | undefined, options: FormatOptions): Edit[] {
  const start = startOf(node).offset;
  const end = endOf(node).offset;
  const swap = (length: number, char: string): Edit[] => [
    { start, end: start + length, text: char.repeat(length) },
    { start: end - length, end, text: char.repeat(length) },
  ];
  if (node.type === "listItem" && options.bullet && parent?.["ordered"] === false) {
    return [{ start, end: start + 1, text: options.bullet }];
  }
  // `_` does not work next to a letter, so `in*ter*word` stays as it is.
  const works = (char: string): boolean => char === "*" || !/[\p{L}\p{N}_]/u.test(`${text[start - 1] ?? ""}${text[end] ?? ""}`);
  if (node.type === "emphasis" && options.emphasis && /[*_]/.test(text[start]!) && works(options.emphasis)) return swap(1, options.emphasis);
  if (node.type === "strong" && options.strong && /[*_]/.test(text[start]!) && works(options.strong)) return swap(2, options.strong);
  if (node.type === "code" && options.fence) {
    const fence = /^(`{3,}|~{3,})/.exec(text.slice(start, end))?.[0];
    if (fence && text.slice(end - fence.length, end) === fence) return swap(fence.length, options.fence);
  }
  return [];
}

/** One edit per row. `undefined` for a table left as it is: too wide, or written without outer pipes. */
function tableEdits(text: string, node: AnyNode, lines: { start: number; end: number }[]): Edit[] | undefined {
  const rows = (node.children ?? []).map((row) => ({ start: startOf(row).offset, end: endOf(row).offset }));
  const head = lines[startOf(node).line]!;
  const prefix = rows[0]!.start - lines[startOf(node).line - 1]!.start;
  const ruleText = text.slice(head.start, head.end);
  const ruleStart = head.start + (/[|:-]/.exec(ruleText.slice(Math.min(prefix, ruleText.length)))?.index ?? 0) + Math.min(prefix, ruleText.length);
  const rule = { start: ruleStart, end: head.end };
  const spans = [rows[0]!, rule, ...rows.slice(1)];
  const sources = spans.map((s) => text.slice(s.start, s.end).trimEnd());
  if (!sources.every((s) => s.startsWith("|") && s.length > 1 && /(?<!\\)\|$/.test(s))) return undefined;

  const cells = (node.children ?? []).map((row) => (row.children ?? []).map((cell) =>
    text.slice(startOf(cell).offset, endOf(cell).offset).trim().replace(/^\|/, "").replace(/(?<!\\)\|$/, "").trim()));
  // A table too wide to line up may have been lined up by hand. There is nothing better to offer.
  if (!canLineUp(cells)) return undefined;
  const laidOut = layoutTable(cells, (node["align"] as Align[]) ?? []);
  return spans.map((s, i) => ({ ...s, text: laidOut[i]! }));
}
