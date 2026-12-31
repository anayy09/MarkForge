/**
 * Lines laid out with the Tab key.
 *
 * Markdown and HTML have no tab stops, so a tab between two words becomes one space. When
 * several lines in a row share the same stops, the author was drawing a table, and it is read
 * as one.
 */
import { tableCell, type AnyNode } from "@markforge/ir";
import { attr, childNamed, childrenNamed, type XmlElement } from "@markforge/ooxml";
import type { Block } from "./assemble.js";

export interface TabRow {
  /** The stops, in a form two lines can be compared by. */
  stops: string;
  align: ("center" | "right" | null)[];
  cells: AnyNode[][];
}

/** A typed bullet or number, whose tab only sets off the text of the item. */
const MARKER = /^\s*(?:[\u2022\u25e6\u25aa\u2023\u00b7\u2013*-]|\(?[\da-z]{1,4}[.)]|\d+(?:\.\d+)*)\s*$/i;
const MARKS = new Set(["strong", "emphasis", "underline", "highlight", "delete", "smallCaps", "subscript", "superscript"]);

/** True when a tab stands between two pieces of text, and is not the one after a list marker. */
export function hasInnerTab(text: string): boolean {
  const fields = text.trim().split("\t");
  return fields.length > (MARKER.test(fields[0]!) ? 2 : 1);
}

/**
 * The line as a table row, if it has exactly one stop per tab. Without stops of its own a line
 * falls on Word's default ones, and two lines then line up by accident.
 */
export function tabRow(children: AnyNode[], pPrs: (XmlElement | undefined)[]): TabRow | undefined {
  const stops = pPrs.flatMap((pPr) => {
    const tabs = pPr ? childNamed(pPr, "tabs") : undefined;
    return tabs ? childrenNamed(tabs, "tab").filter((t) => attr(t, "val") !== "clear") : [];
  });
  // Dots up to a page number are a table of contents, not a table.
  if (stops.length === 0 || stops.some((t) => !/^(none)?$/.test(attr(t, "leader") ?? ""))) return undefined;
  const cells = splitAtTabs(children);
  if (!cells || cells.length !== stops.length + 1) return undefined;
  return {
    stops: stops.map((t) => `${attr(t, "val") ?? ""}@${attr(t, "pos") ?? ""}`).join(" "),
    align: [null, ...stops.map((t) => {
      const kind = attr(t, "val");
      return kind === "center" ? "center" as const : kind === "right" || kind === "end" || kind === "decimal" ? "right" as const : null;
    })],
    cells,
  };
}

/** Undefined when a tab is inside a link or a tracked change, which cannot be cut in two. */
function splitAtTabs(nodes: AnyNode[]): AnyNode[][] | undefined {
  const cells: AnyNode[][] = [[]];
  for (const node of nodes) {
    const inner = node.type === "text" ? String(node["value"]).split("\t").map((value): AnyNode[] => (value === "" ? [] : [{ ...node, value }])) : undefined;
    if (inner) {
      cells.at(-1)!.push(...inner[0]!);
      cells.push(...inner.slice(1));
    } else if (JSON.stringify(node).includes("\\t")) {
      const parts = MARKS.has(node.type) ? splitAtTabs(node.children ?? []) : undefined;
      if (!parts) return undefined;
      const marked = parts.map((children): AnyNode[] => (children.length === 0 ? [] : [{ ...node, children }]));
      cells.at(-1)!.push(...marked[0]!);
      cells.push(...marked.slice(1));
    } else cells.at(-1)!.push(node);
  }
  return cells;
}

/**
 * Turns runs of lines with the same stops into tables. Two lines of two fields are as likely a
 * job title over a town, so a run needs three fields or three lines.
 */
export function joinTabRows(blocks: Block[], finish: (table: AnyNode, first: AnyNode) => void): { blocks: Block[]; lines: number } {
  const out: Block[] = [];
  let lines = 0;
  for (let i = 0; i < blocks.length; ) {
    const first = blocks[i]!;
    let end = i + 1;
    while (first.tabRow && blocks[end]?.tabRow?.stops === first.tabRow.stops) end += 1;
    if (!first.tabRow || end - i < 2 || (first.tabRow.cells.length < 3 && end - i < 3)) {
      out.push(first);
      i += 1;
      continue;
    }
    const rows = blocks.slice(i, end).map((b): AnyNode => ({ type: "tableRow", children: b.tabRow!.cells.map((c) => tableCell(c)) }));
    const table: AnyNode = { type: "table", children: rows };
    if (first.tabRow.align.some((a) => a !== null)) table["align"] = first.tabRow.align;
    finish(table, first.nodes[0]!);
    out.push({ kind: "table", nodes: [table], indent: first.indent, indentIsDirect: first.indentIsDirect });
    lines += end - i;
    i = end;
  }
  return { blocks: out, lines };
}
