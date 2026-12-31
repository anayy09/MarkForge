/** Rebuilds lists, quotes, alerts and code blocks from a flat row of paragraphs. */
import { textContent, type AnyNode } from "@markforge/ir";
import { DEEPEST_LEVEL, type ListItemInfo, type ListNumber } from "@markforge/ooxml";
import type { TabRow } from "./tabs.js";

export interface Block {
  /**
   * `empty` is a blank line and `break` a page or column break. Neither says anything about
   * where the list or quote around it ends, so both wait for the next block to decide.
   * A `separator` is a blank line our writer puts between two quotes, tables or code blocks
   * that Word would otherwise show as one.
   */
  kind: "paragraph" | "code" | "table" | "other" | "empty" | "break" | "separator";
  nodes: AnyNode[];
  /** Left edge of the text, in points. */
  indent: number;
  /** The paragraph sets its own indent, which is how it lines itself up with a list item. */
  indentIsDirect: boolean;
  /** Left edge of the bullet or number, for a paragraph that has one. */
  markerIndent?: number;
  /** Belongs with the block before it, wherever that went: the rest of a split paragraph. */
  follows?: true;
  list?: { info: ListItemInfo; number: ListNumber; checked?: boolean };
  /** Present when the paragraph is in a quote style, with that style's own indent. */
  quote?: { style: string; indent: number };
  callout?: { kind: string; isLabel: boolean };
  /** A bookmark marks this line as the first of a new code block. */
  startsCode?: true;
  /** A tab stands between words of this line. */
  tabbed?: true;
  tabRow?: TabRow;
}

/** Lists or quotes inside one another. Word has nine levels, and a deeper tree is not a document. */
const DEEPEST = DEEPEST_LEVEL + 1;

/** Two edges this close, in points, are the same edge to a reader. */
const CLOSE = 3;
/** An edge this much further right is a deeper level. Word's own list styles step by 14. */
const DEEPER = 6;

interface Container {
  type: "item" | "quote" | "callout";
  children: AnyNode[];
  /** Left edge of the text inside. */
  indent: number;
  list?: { node: AnyNode; info: ListItemInfo; last: number };
  callout?: string;
  quote?: string;
}

/** Where a block goes: how much of the open stack survives, and what opens inside it. */
interface Placement {
  keep: number;
  /** The next item of the list whose open item is at `keep`. */
  sibling?: Container;
  open: (parent: AnyNode[]) => Container[];
}

const nothing = (): Container[] => [];

/** `onTooDeep` hears of each block put at the deepest level although it asked for a deeper one. */
export function assemble(blocks: Block[], onTooDeep: () => void = () => undefined): AnyNode[] {
  const root: AnyNode[] = [];
  const stack: Container[] = [];
  let waiting: Block[] = [];
  /** The code block the last line went into, while the next line may still join it. */
  let code: { node: AnyNode; indent: number } | undefined;
  let separated = false;

  for (const block of blocks) {
    if (block.kind === "separator") {
      separated = true;
      code = undefined;
      continue;
    }
    if (block.kind === "empty" || block.kind === "break") {
      waiting.push(block);
      code = undefined;
      continue;
    }

    const place = placeBlock(block, stack, separated, onTooDeep);
    separated = false;
    // In a list or a quote that goes on, a blank line is only spacing. Anywhere else it stays
    // for normalisation, which records it as spacing on the next block.
    const home = place.sibling?.children ?? stack[place.keep - 1]?.children;
    for (const w of waiting) {
      if (home === undefined) root.push(...w.nodes);
      else if (w.kind === "break") home.push(...w.nodes);
    }
    waiting = [];
    stack.length = place.keep;
    stack.push(...place.open(stack.at(-1)?.children ?? root));

    if (block.callout?.isLabel === true) {
      code = undefined;
      continue;
    }
    const target = stack.at(-1)?.children ?? root;
    if (block.kind !== "code") {
      code = undefined;
      target.push(...block.nodes);
      continue;
    }
    const node = block.nodes[0]!;
    if (code && target.at(-1) === code.node && block.startsCode !== true && Math.abs(code.indent - block.indent) <= CLOSE) {
      code.node["value"] = `${String(code.node["value"])}\n${String(node["value"])}`;
    } else {
      target.push(node);
      code = { node, indent: block.indent };
    }
  }
  root.push(...waiting.flatMap((w) => w.nodes));
  return root;
}

function placeBlock(block: Block, stack: Container[], separated: boolean, onTooDeep: () => void): Placement {
  if (block.follows) return { keep: stack.length, open: nothing };
  if (block.list) return placeItem(block, block.list, stack, onTooDeep);
  if (block.callout) return placeCallout(block, block.callout, stack, separated);
  if (block.quote) return placeQuote(block, block.quote, stack, separated, onTooDeep);

  // A plain paragraph may take its indent from a style such as List Continue. A heading, a
  // table or a code style that happens to be indented says nothing about a list above it.
  const plain = block.kind === "paragraph" && block.nodes[0]?.type === "paragraph";
  const edge = block.indentIsDirect || plain ? block.indent : 0;
  let keep = 0;
  while (keep < stack.length) {
    const c = stack[keep]!;
    if (c.indent <= 0 || edge < c.indent - CLOSE) break;
    if (c.type !== "item" && !block.indentIsDirect) break;
    keep += 1;
  }
  return { keep, open: nothing };
}

function placeItem(block: Block, item: NonNullable<Block["list"]>, stack: Container[], onTooDeep: () => void): Placement {
  const { info, number } = item;
  // Quotes and alerts around the list first: they hold it by style, or by a marker that stands
  // no further left than their own text.
  const edge = block.indentIsDirect ? (block.markerIndent ?? block.indent) : 0;
  let floor = 0;
  let limit = stack.length;
  for (let i = 0; i < stack.length; i += 1) {
    const c = stack[i]!;
    if (c.type === "item") continue;
    const holds = c.type === "callout" ? c.callout === block.callout?.kind : c.quote === block.quote?.style || (c.indent > 0 && edge >= c.indent - CLOSE);
    if (!holds) {
      limit = i;
      break;
    }
    floor = i + 1;
  }

  const newItem = (list: AnyNode): Container[] => {
    const node: AnyNode = { type: "listItem", spread: false, children: [] };
    if (item.checked !== undefined) node["checked"] = item.checked;
    (list.children as AnyNode[]).push(node);
    return [{ type: "item", children: node.children as AnyNode[], indent: block.indent, list: { node: list, info, last: number.value } }];
  };
  const newList = (parent: AnyNode[]): Container[] => {
    const list: AnyNode = { type: "list", ordered: info.isOrdered, spread: false, children: [] };
    if (info.isOrdered) list["start"] = number.value;
    parent.push(list);
    return newItem(list);
  };

  for (let i = limit - 1; i >= floor; i -= 1) {
    const open = stack[i]!;
    const { info: other, last, node } = open.list!;
    const related = other.numberingId === info.numberingId || (info.abstractId !== undefined && other.abstractId === info.abstractId);
    // Bullets show their level only by where they stand, so where they stand decides. Numbers
    // of one list count on whatever the indent, so for those the level does.
    const bullets = !info.isOrdered && !other.isOrdered;
    const indented = block.indent > open.indent + DEEPER;
    if (other.level === info.level) {
      const counts = related && info.isOrdered && number.value === last + 1;
      const level = bullets && !indented && (block.indent >= open.indent - DEEPER || (related && i === floor));
      if (counts || level) return { keep: i, sibling: open, open: () => newItem(node) };
    }
    const deeper = info.level > other.level || (indented && (!related || bullets));
    if (!deeper) continue;
    if (stack.length < DEEPEST) return { keep: i + 1, open: newList };
    onTooDeep();
    return { keep: i, sibling: open, open: () => newItem(node) };
  }

  if (block.quote && !stack.slice(0, floor).some((c) => c.type === "quote")) {
    const quote = block.quote;
    return { keep: floor, open: (parent) => { const q = openQuotes(parent, 1, quote, 0); return [...q, ...newList(q.at(-1)!.children)]; } };
  }
  if (block.callout && !stack.slice(0, floor).some((c) => c.type === "callout")) {
    return { keep: floor, open: (parent) => { const c = openCallout(parent, block, block.callout!); return [c, ...newList(c.children)]; } };
  }
  return { keep: floor, open: newList };
}

/** Innermost list item whose text this block lines up with, as a count of containers to keep. */
function insideItems(block: Block, stack: Container[]): number {
  if (!block.indentIsDirect) return 0;
  let keep = 0;
  for (let i = 0; i < stack.length && stack[i]!.type === "item"; i += 1) {
    if (stack[i]!.indent > 0 && block.indent >= stack[i]!.indent - CLOSE) keep = i + 1;
  }
  return keep;
}

function placeQuote(block: Block, quote: NonNullable<Block["quote"]>, stack: Container[], separated: boolean, onTooDeep: () => void): Placement {
  const own = quote.indent;
  // The second paragraph of a list item in a quote is in the quote's style, at the item's edge.
  for (let i = stack.length - 1; i > 0 && block.indentIsDirect; i -= 1) {
    if (stack[i]!.type !== "item" || Math.abs(stack[i]!.indent - block.indent) > CLOSE) continue;
    if (stack.slice(0, i).some((c) => c.quote === quote.style)) return { keep: i + 1, open: nothing };
  }
  const outer = insideItems(block, stack);
  const edge = stack[outer - 1]?.indent ?? 0;
  // The same style further right is a quote within a quote.
  const asked = own >= 10 ? Math.max(1, Math.round((block.indent - edge) / own)) : 1;
  const depth = Math.min(DEEPEST, asked);
  if (asked > depth) onTooDeep();
  let keep = outer;
  while (!separated && keep < stack.length && stack[keep]!.quote === quote.style && keep - outer < depth) keep += 1;
  const missing = depth - (keep - outer);
  return { keep, open: (parent) => openQuotes(parent, missing, quote, edge + own * (depth - missing)) };
}

function openQuotes(parent: AnyNode[], count: number, quote: NonNullable<Block["quote"]>, from: number): Container[] {
  const out: Container[] = [];
  let into = parent;
  for (let i = 1; i <= count; i += 1) {
    const node: AnyNode = { type: "blockquote", children: [] };
    into.push(node);
    into = node.children as AnyNode[];
    out.push({ type: "quote", children: into, indent: from + quote.indent * i, quote: quote.style });
  }
  return out;
}

function placeCallout(block: Block, callout: NonNullable<Block["callout"]>, stack: Container[], separated: boolean): Placement {
  const at = callout.isLabel || separated ? -1 : stack.findIndex((c) => c.type === "callout" && c.callout === callout.kind);
  if (at === -1) return { keep: insideItems(block, stack), open: (parent) => [openCallout(parent, block, callout)] };
  let keep = at + 1;
  while (keep < stack.length && stack[keep]!.type === "item" && block.indentIsDirect && block.indent >= stack[keep]!.indent - CLOSE) keep += 1;
  return { keep, open: nothing };
}

function openCallout(parent: AnyNode[], block: Block, callout: NonNullable<Block["callout"]>): Container {
  const node: AnyNode = { type: "admonition", kind: callout.kind };
  const label = callout.isLabel ? textContent(block.nodes[0]!).trim() : "";
  if (callout.kind === "custom" && /^\S+$/.test(label)) node["customKind"] = label.toLowerCase();
  else if (label !== "" && label.toLowerCase() !== callout.kind) node["title"] = label;
  node.children = [];
  parent.push(node);
  return { type: "callout", children: node.children, indent: block.indent, callout: callout.kind };
}
