/**
 * What the writer writes is what a parser reads back: same characters, same marks.
 *
 * Generated, because the failures are combinations nobody writes down: bold that ends in a quote
 * before a letter, a caret next to an equation, a dollar at the end of a table cell.
 */
import { describe, it, expect } from "vitest";
import fc from "fast-check";
import { parseMarkdown } from "@markforge/adapters-md";
import { emptyDocument, type AnyNode, type MarkForgeDocument } from "@markforge/ir";
import { renderMarkdown } from "../src/index.js";

const SEED = 20261231;

const documentOf = (children: AnyNode[]): MarkForgeDocument => {
  const doc = emptyDocument();
  doc.body = { type: "root", children } as never;
  return doc;
};

/** Every visible character with the marks on it. Spaces at the edge of a mark may move out of it. */
function runs(nodes: AnyNode[], marks: string[] = []): [string, string][] {
  return nodes.flatMap((n): [string, string][] => {
    if (n.type === "text") return [...String(n["value"])].map((c) => [c, /\s/.test(c) ? "" : [...new Set(marks)].sort().join("+")]);
    if (n.type === "inlineCode") return [...String(n["value"])].map((c) => [`code:${c}`, [...new Set(marks)].sort().join("+")]);
    if (n.type === "inlineMath") return String(n["value"]).split(" ").map((v) => [`math:${v}`, [...new Set(marks)].sort().join("+")]);
    if (n.type === "break") return [["\n", ""]];
    // An address in the text may come back as a link to itself, which is how it reads anyway.
    const own = n.type === "link" ? (String(n["url"]).startsWith("https://example.com/") ? ["link"] : []) : [n.type];
    return runs(n.children ?? [], [...marks, ...own]);
  });
}
const tidy = (r: [string, string][]): string =>
  JSON.stringify(r).replace(/(?:\[" ",""\],?)+/g, '[" ",""],').replace(/\[" ",""\],\["\\n",""\]/g, '["\\n",""]').replace(/\["\\n",""\],\[" ",""\],/g, '["\\n",""],');

const word = fc.constantFrom(
  "a", "word", "x_y", "_", "*", "**", "2*3", "~", "~~", "^", "x^2", "==", "a==b", "$5", "$", "$x$", "`", "[", "]", "[a](b)", "[^1]", "![", "<b>", "List<String>",
  "<", ">", "&", "&amp;", "AT&T", "\\", "\\(x\\)", "\\*", "#", "#1", "-", "+", "1.", "2)", "|", "a|b", "!", "\"q\"", "\u201cq\u201d", "(x)", ":", "https://site.org/a_b x", "me@site.org x",
  "\u4e2d\u6587", "\ud83d\ude00", "[ ]", "[x]", "---", "===", "```", "~~~", "://", ".", ",", "'",
);
const phrase = fc.array(fc.tuple(word, fc.constantFrom(" ", "", " ")), { minLength: 1, maxLength: 4 }).map((ps) => ps.map(([w, s]) => w + s).join(""));
const { inline } = fc.letrec<{ inline: AnyNode[]; node: AnyNode }>((tie) => ({
  inline: fc.array(tie("node"), { minLength: 1, maxLength: 4 }),
  node: fc.oneof(
    { depthSize: "small", withCrossShrink: true },
    phrase.map((value): AnyNode => ({ type: "text", value })),
    fc.constantFrom("x", "a b", "a|b", "`").map((value): AnyNode => ({ type: "inlineCode", value })),
    fc.constantFrom("x^2", "\\alpha", "|x|", "a_1").map((value): AnyNode => ({ type: "inlineMath", value })),
    fc.constant<AnyNode>({ type: "break" }),
    fc.tuple(fc.constantFrom("strong", "emphasis", "delete", "underline", "subscript", "highlight"), tie("inline"))
      .map(([type, children]): AnyNode => ({ type, children: structuredClone(children) })),
    phrase.map((value): AnyNode => ({ type: "link", url: "https://example.com/a_(b)", children: [{ type: "text", value: `l${value}` }] })),
  ),
}));

/** The reference is the writer's own input, put through the same tidying of spaces. */
function expectSame(build: (children: AnyNode[]) => AnyNode, find: (doc: MarkForgeDocument) => AnyNode[], flavor: string): void {
  fc.assert(
    fc.property(inline, (children) => {
      const { markdown } = renderMarkdown(documentOf([build(structuredClone(children))]), { flavor });
      expect(markdown).not.toMatch(/&#x|\ufdd0/);
      const back = parseMarkdown(markdown).document;
      const got = tidy(trimEnds(runs(find(back))));
      expect(got, markdown).toBe(tidy(trimEnds(runs(children))));
    }),
    { numRuns: 250, seed: SEED },
  );
}

function trimEnds(r: [string, string][]): [string, string][] {
  const blank = (e: [string, string] | undefined): boolean => e !== undefined && /^\s$/.test(e[0]);
  let [from, to] = [0, r.length];
  while (from < to && blank(r[from])) from++;
  while (to > from && blank(r[to - 1])) to--;
  return r.slice(from, to);
}

const first = (doc: MarkForgeDocument): AnyNode | undefined => (doc.body as unknown as AnyNode).children?.[0];

describe("inline content survives being written and read", () => {
  it.each(["gfm", "obsidian"])("in a paragraph (%s)", (flavor) => {
    expectSame((children) => ({ type: "paragraph", children }), (doc) => first(doc)?.children ?? [], flavor);
  });

  it("in a list item", () => {
    expectSame(
      (children) => ({ type: "list", ordered: false, spread: false, children: [{ type: "listItem", spread: false, children: [{ type: "paragraph", children }] }] }),
      (doc) => first(doc)?.children?.[0]?.children?.[0]?.children ?? [],
      "gfm",
    );
  });

  it("in a table cell", () => {
    const cell = (children: AnyNode[]): AnyNode => ({ type: "tableCell", rowSpan: 1, colSpan: 1, isHeader: false, children });
    expectSame(
      (children) => ({
        type: "table",
        headerRowCount: 1,
        children: [
          { type: "tableRow", children: [cell([{ type: "text", value: "h" }]), cell([{ type: "text", value: "h" }])] },
          { type: "tableRow", children: [cell([{ type: "text", value: "x" }]), cell(children)] },
        ],
      }),
      (doc) => first(doc)?.children?.[1]?.children?.[1]?.children ?? [],
      "gfm",
    );
  });

  it("in a heading", () => {
    expectSame((children) => ({ type: "heading", depth: 2, resolvedLevel: 2, children }), (doc) => first(doc)?.children ?? [], "gfm");
  });
});
