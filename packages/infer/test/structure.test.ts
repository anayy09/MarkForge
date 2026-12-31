import { describe, expect, it } from "vitest";
import { assignIds, emptyDocument, selectType, textContent, validateDocument, type AnyNode, type MarkForgeDocument, type StyleEvidence } from "@markforge/ir";
import { inferAll, resolveAmbiguities } from "../src/index.js";

const text = (value: string): AnyNode => ({ type: "text", value });
const para = (...kids: (AnyNode | string)[]): AnyNode => ({ type: "paragraph", children: kids.map((k) => (typeof k === "string" ? text(k) : k)) });
const cell = (value: string): AnyNode => ({ type: "tableCell", rowSpan: 1, colSpan: 1, isHeader: false, children: value === "" ? [] : [text(value)] });
const table = (...rows: string[][]): AnyNode => ({ type: "table", children: rows.map((r) => ({ type: "tableRow", children: r.map(cell) })) });

/** `evidence: false` is what a Markdown source looks like. */
function docOf(blocks: AnyNode[], evidence: ((n: AnyNode, i: number) => StyleEvidence) | false = () => ({ origin: "styleCascade" })): MarkForgeDocument {
  const doc = emptyDocument();
  const body: AnyNode = { type: "root", children: blocks };
  assignIds(body);
  doc.body = body as unknown as MarkForgeDocument["body"];
  if (evidence !== false) blocks.forEach((b, i) => { doc.sidecar[b.id!] = evidence(b, i); });
  return doc;
}
const kinds = (doc: MarkForgeDocument): string[] => (doc.body.children as unknown as AnyNode[]).map((n) => n.type);
const lists = (doc: MarkForgeDocument): AnyNode[] => selectType(doc.body as unknown as AnyNode, "list");

describe("lists typed by hand", () => {
  it("needs two in a row, and numbers that count up", () => {
    const doc = docOf([para("2. of the four were revised"), para("3) Pack"), para("4) Ship"), para("9) Rest"), para("1998. A year"), para("1999. Another")]);
    const { diagnostics } = inferAll(doc);
    expect(kinds(doc)).toEqual(["paragraph", "list", "paragraph", "paragraph", "paragraph"]);
    expect(lists(doc)[0]).toMatchObject({ ordered: true, start: 3 });
    expect(textContent(doc.body as unknown as AnyNode)).toContain("Pack");
    expect(diagnostics.all().map((d) => d.code)).toContain("MF-INFER-0003");
    expect(validateDocument(doc).errors.slice(0, 2)).toEqual([]);
  });

  it("tells the ninth letter from the first numeral by what follows", () => {
    const doc = docOf([para("i) one"), para("ii) two"), para("x"), para("h) eight"), para("i) nine")]);
    inferAll(doc);
    expect(lists(doc).map((l) => l["start"])).toEqual([1, 8]);
  });

  it("removes a marker that is in bold", () => {
    const doc = docOf([para({ type: "strong", children: [text("1. ")] }, "One"), para({ type: "strong", children: [text("2. Two")] })]);
    inferAll(doc);
    expect(lists(doc)[0]!.children!.map((i) => i.children![0]!.children)).toMatchObject([[{ type: "text", value: "One" }], [{ type: "strong" }]]);
  });

  it("lets an item start with code, a link or an equation", () => {
    const doc = docOf([para("1. Install"), para("2. ", { type: "inlineCode", value: "npm i" }), para("3. ", { type: "link", url: "https://e.com", children: [text("read")] }), para("4. ", { type: "inlineMath", value: "x" })]);
    inferAll(doc);
    expect(kinds(doc)).toEqual(["list"]);
    expect(lists(doc)[0]!.children!.map((i) => i.children![0]!.children![0]!.type)).toEqual(["text", "inlineCode", "link", "inlineMath"]);
  });

  it("warns once when labels the text may refer to become plain numbers", () => {
    const codes = (...items: string[]): unknown[] => {
      const { diagnostics } = inferAll(docOf(items.map((i) => para(i))));
      return diagnostics.all().filter((d) => d.lossy).map((d) => [d.code, /\(starting at (.*)\) are/.exec(d.message)?.[1]]);
    };
    expect(codes("(a) one", "(b) two", "x", "(1) three", "(2) four")).toEqual([["MF-DOCX-0084", '"(a)", "(1)"']]);
    expect(codes("1. one", "2. two", "x", "1) three", "2) four")).toEqual([]);
  });

  it("does not take a check mark for a checkbox", () => {
    const doc = docOf([para("\u2705 shipped"), para("\u2705 tested")]);
    inferAll(doc);
    expect(kinds(doc)).toEqual(["paragraph", "paragraph"]);
  });

  it("leaves escaped markers in a Markdown source alone", () => {
    const doc = docOf([para("- a"), para("- b")], false);
    inferAll(doc);
    expect(kinds(doc)).toEqual(["paragraph", "paragraph"]);
  });
});

describe("table headers", () => {
  const headed = (...rows: string[][]): unknown => {
    const doc = docOf([table(...rows)]);
    inferAll(doc);
    return (doc.body.children[0] as unknown as AnyNode)["headerRowCount"];
  };
  it("takes a first row of short words", () => expect(headed(["", "Qty"], ["Pear", "3"])).toBe(1));
  it("does not take a first row of numbers, or one with a gap", () => {
    expect(headed(["1", "2"], ["3", "4"])).toBeUndefined();
    expect(headed(["Name", ""], ["Pear", "3"])).toBeUndefined();
  });
});

describe("captions", () => {
  it("binds a table caption to the table below it", () => {
    const doc = docOf([para("Table 1. Sales"), table(["a", "b"], ["1", "2"])], (_, i) => ({ origin: "styleCascade", ...(i === 0 ? { sourceStyleName: "caption" } : {}) }));
    inferAll(doc);
    expect(kinds(doc)).toEqual(["figure"]);
    expect(validateDocument(doc).errors.slice(0, 2)).toEqual([]);
  });
});

describe("guessed headings", () => {
  const sized = (items: [string, number, boolean?][]): MarkForgeDocument =>
    docOf(items.map(([t]) => para(t)), (_, i) => ({ origin: "directFormatting", font: { sizePt: items[i]![1], weight: items[i]![2] ? 700 : 400 } }));
  const levels = (doc: MarkForgeDocument): unknown[] => selectType(doc.body as unknown as AnyNode, "heading").map((h) => [textContent(h), h["resolvedLevel"]]);
  const prose = "An ordinary paragraph that is long enough to be the body text of this document.";

  it("numbers them by order of size, not by how much larger they are", () => {
    const doc = sized([["Report", 18, true], [prose, 11], ["Scope", 12, true], [prose, 11], ["Method", 12, true], [prose, 11]]);
    inferAll(doc);
    expect(levels(doc)).toEqual([["Report", 1], ["Scope", 2], ["Method", 2]]);
  });

  it("explains the level a heading ends up at", () => {
    const doc = sized([["Report", 18, true], [prose, 11], ["Scope", 12, true], [prose, 11]]);
    const { decisions, ambiguous } = inferAll(doc);
    expect(decisions.map((d) => d.chosen)).toEqual(["heading1", "heading2"]);
    expect(decisions.every((d) => d.candidates.some((c) => c.interpretation === d.chosen))).toBe(true);
    // A tie-breaker is still asked the question the scorer had.
    expect(ambiguous[0]!.candidates.map((c) => c.interpretation)).toContain(ambiguous[0]!.chosenByRule);
  });

  it("keeps links on the heading they were made for when another appears above it", async () => {
    const heading: AnyNode = { type: "heading", depth: 1, resolvedLevel: 1, children: [text("Overview")] };
    const link: AnyNode = { type: "link", url: "#overview", children: [text("go")] };
    const doc = docOf([para("Overview"), para(prose), heading, para(link)], (_, i) => ({ origin: "directFormatting", font: { sizePt: i === 0 ? 13 : 11, weight: i === 0 ? 700 : 400 } }));
    const { ambiguous } = inferAll(doc, { ambiguityMargin: 1 });
    expect(levels(doc)).toHaveLength(2);
    expect(link["url"]).toBe("#overview-1");
    await resolveAmbiguities(doc, ambiguous, async () => ({ chosen: "paragraph", decidedBy: "test.", producedBy: { kind: "model", model: "m", promptVersion: "1" } }));
    expect(link["url"]).toBe("#overview");
  });

  it("does not take a price or a long lead-in for a heading", () => {
    const doc = sized([[prose, 11], ["$4,200", 24, true], ["A larger opening sentence that is quite long and is only big text for the eye", 14]]);
    inferAll(doc);
    expect(levels(doc)).toEqual([]);
  });
});
