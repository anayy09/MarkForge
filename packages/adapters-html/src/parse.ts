/**
 * HTML text to a small tree.
 *
 * The parsing itself is parse5, which implements the algorithm browsers use, so a page
 * reads here the way it reads on screen: entities, unclosed tags, misplaced tags. It needs
 * no DOM, so it runs unchanged in Node and in a browser (ADR-0015).
 *
 * The tree is copied out rather than used directly so that the converter sees one simple
 * shape, and so that nesting deep enough to overflow the stack is cut here, once.
 */
import { parse, parseFragment, type DefaultTreeAdapterTypes as Tree } from "parse5";

export interface HtmlElement {
  tag: string;
  /** No prototype, so an attribute called `constructor` is only ever what the file says. */
  attrs: Record<string, string>;
  children: HtmlNode[];
}

export type HtmlNode = HtmlElement | { text: string };

export const isElement = (n: HtmlNode): n is HtmlElement => (n as HtmlElement).tag !== undefined;
export const isText = (n: HtmlNode): n is { text: string } => (n as { text: string }).text !== undefined;

/**
 * Word hides equations, and marks what they replace, in conditional comments. Those are kept
 * as an element with this tag and the comment in `attrs.data`; every other comment is dropped.
 */
export const CONDITIONAL = "#conditional";

/** Browsers stop nesting at 512. Real pages stay well under 100. */
export const MAX_DEPTH = 256;

/** True for a whole page, false for a piece of one such as a block inside Markdown. */
export const isWholePage = (source: string): boolean => /<(?:!doctype|html|head|body)[\s>]/i.test(source.slice(0, 20_000));

export function parseHtml(source: string, onDepthLimit?: () => void): HtmlElement {
  const tree = isWholePage(source) ? parse(source) : parseFragment(source);
  const root: HtmlElement = { tag: "#root", attrs: Object.create(null) as Record<string, string>, children: [] };
  const pending: { from: Tree.ParentNode; to: HtmlElement; depth: number }[] = [{ from: tree, to: root, depth: 0 }];
  let limited = false;

  for (let work = pending.pop(); work; work = pending.pop()) {
    if (work.depth >= MAX_DEPTH) {
      limited = true;
      work.to.children.push({ text: flatText(work.from) });
      continue;
    }
    for (const child of work.from.childNodes) {
      if (child.nodeName === "#text") {
        work.to.children.push({ text: (child as Tree.TextNode).value });
        continue;
      }
      if (child.nodeName === "#comment") {
        const data = (child as Tree.CommentNode).data;
        if (!/^\[(?:if|endif)/.test(data)) continue;
        const attrs = Object.create(null) as Record<string, string>;
        attrs["data"] = data;
        work.to.children.push({ tag: CONDITIONAL, attrs, children: [] });
        continue;
      }
      if (!("tagName" in child)) continue;
      const attrs = Object.create(null) as Record<string, string>;
      for (const a of child.attrs) attrs[a.name] = a.value;
      const el: HtmlElement = { tag: child.tagName.toLowerCase(), attrs, children: [] };
      work.to.children.push(el);
      const from = child.tagName === "template" ? (child as Tree.Template).content : child;
      pending.push({ from, to: el, depth: work.depth + 1 });
    }
  }
  if (limited) onDepthLimit?.();
  return root;
}

/** Text below the depth limit, with a space where a tag was so words do not join. */
function flatText(node: Tree.ParentNode): string {
  const parts: string[] = [];
  const pending: Tree.ChildNode[] = [...node.childNodes].reverse();
  for (let n = pending.pop(); n; n = pending.pop()) {
    if (n.nodeName === "#text") parts.push((n as Tree.TextNode).value);
    else if ("childNodes" in n && n.nodeName !== "script" && n.nodeName !== "style") {
      for (let i = n.childNodes.length - 1; i >= 0; i--) pending.push(n.childNodes[i]!);
    }
  }
  return parts.join(" ");
}

// --- Query helpers ---------------------------------------------------------

export function descendants(el: HtmlElement, test: (e: HtmlElement) => boolean): HtmlElement[] {
  const out: HtmlElement[] = [];
  const walk = (e: HtmlElement): void => {
    for (const c of e.children) {
      if (!isElement(c)) continue;
      if (test(c)) out.push(c);
      walk(c);
    }
  };
  walk(el);
  return out;
}

export function textOf(node: HtmlNode): string {
  if (isText(node)) return node.text;
  const parts: string[] = [];
  const walk = (el: HtmlElement): void => {
    for (const c of el.children) {
      if (isText(c)) parts.push(c.text);
      else walk(c);
    }
  };
  walk(node);
  return parts.join("");
}

export const classesOf = (el: HtmlElement): string[] => (el.attrs["class"] ?? "").split(/\s+/).filter(Boolean);
