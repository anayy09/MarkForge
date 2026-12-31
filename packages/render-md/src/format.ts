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

  const { tree } = parseMdast(text);
  const edits = findEdits(text, tree, options);
  const meant = fingerprint(tree);
  const kept = largestSafeSet(edits.length, (chosen) => sameDocument(parseMdast(apply(text, edits, chosen)).tree, meant));
  const markdown = bom + apply(text, edits, kept);
  return { markdown, changed: markdown !== source };
}

const sameDocument = (tree: AnyNode, meant: string): boolean => fingerprint(tree) === meant;

function apply(text: string, edits: Edit[], chosen: ReadonlySet<number>): string {
  let out = "";
  let at = 0;
  edits.forEach((edit, i) => {
    if (!chosen.has(i)) return;
    out += text.slice(at, edit.start) + edit.text;
    at = edit.end;
  });
  return out + text.slice(at);
}

/** Nodes whose every character is content. */
const VERBATIM = new Set(["code", "inlineCode", "html", "math", "inlineMath", "yaml", "toml"]);

/**
 * Lines other tools read together with the block beside them: `{: .class}`, `{% tag %}`,
 * `:::note`, `!!! note`, a `: definition`, an Obsidian `%%` comment. No blank line goes there.
 */
const ATTACHED = /^[ \t]*(?:\{|:|!!!|\?\?\?|%%|<|\^)/;

function findEdits(text: string, tree: AnyNode, options: FormatOptions): Edit[] {
  const edits: Edit[] = [];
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
        edits.push(...rows);
      }
    }
    if (node.type === "heading") edits.push(...headingEdits(text, node, parent, options, eol));
    edits.push(...styleEdits(text, node, parent, options));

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
          edits.push({ start, end: start, text: eol });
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
      edits.push({ start, end: next, text: "" });
    } else if (n > content) {
      if (n === content + 1 && next > start) edits.push({ start, end: text.length, text: "" });
      break;
    } else if (blankRemoved.has(n) && /^[ \t>]*$/.test(lineText(n))) {
      edits.push({ start, end: next, text: "" });
    } else if (!taken.has(n)) {
      const space = /[ \t]+$/.exec(lineText(n));
      if (space && !breaks.has(start + space.index)) edits.push({ start: start + space.index, end, text: "" });
    }
  }
  if (lines[content - 1]!.next === lines[content - 1]!.end) edits.push({ start: text.length, end: text.length, text: eol });

  // Two edits in one place would undo each other's offsets; the first to claim it stands.
  edits.sort((a, b) => a.start - b.start || a.end - b.end);
  let reach = -1;
  return edits.filter((edit) => {
    if (text.slice(edit.start, edit.end) === edit.text || edit.start < reach) return false;
    reach = Math.max(reach, edit.end);
    return true;
  });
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

function headingEdits(text: string, node: AnyNode, parent: AnyNode | undefined, options: FormatOptions, eol: string): Edit[] {
  const start = startOf(node).offset;
  const end = endOf(node).offset;
  const source = text.slice(start, end);
  const depth = Number(node["depth"]);
  const atx = /^(#{1,6})([ \t]+)(?=\S)/.exec(source);
  if (!atx) {
    const lines = source.split(/\r?\n/);
    if (options.headings !== "atx" || source.startsWith("#") || lines.length !== 2) return [];
    return [{ start, end, text: `${"#".repeat(depth)} ${lines[0]!.trim()}` }];
  }
  if (options.headings === "setext" && depth <= 2 && parent?.type === "root") {
    const title = source.slice(atx[0].length).replace(/[ \t]+#+[ \t]*$/, "").trim();
    return [{ start, end, text: `${title}${eol}${(depth === 1 ? "=" : "-").repeat(Math.max(3, title.length))}` }];
  }
  const edits: Edit[] = [{ start: start + atx[1]!.length, end: start + atx[0].length, text: " " }];
  // Up to three spaces before a heading mean nothing at the top level.
  const column = startOf(node).column - 1;
  if (parent?.type === "root" && column > 0) edits.unshift({ start: start - column, end: start, text: "" });
  return edits;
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
  if (node.type === "emphasis" && options.emphasis && /[*_]/.test(text[start]!)) return swap(1, options.emphasis);
  if (node.type === "strong" && options.strong && /[*_]/.test(text[start]!)) return swap(2, options.strong);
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
