/** How the parts of a document look, and stand to each other, in Word. */
import { describe, it, expect } from "vitest";
import { attr, childElements, childNamed, childrenNamed, descendantsNamed, parseXml, serializeElement, textOf, val } from "@markforge/ooxml";
import { ALL_PANDOC_STYLE_NAMES, lookStylesheet } from "../src/index.js";
import { docOf, p, render, styleElement, text } from "./helpers.js";

const cell = (value: string, extra: object = {}): object => ({ type: "tableCell", rowSpan: 1, colSpan: 1, isHeader: false, children: [text(value)], ...extra });
const table = (rows: object[][], extra: object = {}): { type: string } => ({ type: "table", children: rows.map((children) => ({ type: "tableRow", children })), ...extra });

describe("the built-in looks", () => {
  it.each(["report", "academic", "minimal"] as const)("%s states the spacing of every paragraph style", (look) => {
    const root = parseXml(lookStylesheet(look));
    const styles = childrenNamed(root, "style");
    // Word adds 8 pt after a paragraph whose style says nothing. This is where the extra space came from.
    const inherits = new Set(["FirstParagraph", "ImageCaption"]);
    for (const s of styles.filter((x) => attr(x, "type") === "paragraph" && !inherits.has(attr(x, "styleId")!))) {
      const spacing = childNamed(childNamed(s, "pPr")!, "spacing");
      expect(spacing && attr(spacing, "after"), attr(s, "styleId")).toBeDefined();
      expect(spacing && attr(spacing, "line"), attr(s, "styleId")).toBeDefined();
    }
    const names = styles.map((s) => val(childNamed(s, "name")));
    expect(names).toEqual(expect.arrayContaining([...ALL_PANDOC_STYLE_NAMES]));
    // Every style another one refers to exists.
    const ids = new Set(styles.map((s) => attr(s, "styleId")));
    for (const s of styles) for (const ref of ["basedOn", "next"]) if (childNamed(s, ref)) expect(ids).toContain(val(childNamed(s, ref)));
  });

  it("sets academic text left aligned, as the others", () => {
    expect(lookStylesheet("academic")).not.toContain("<w:jc");
  });

  it("gives body text after a heading, and opens outside Compatibility Mode", () => {
    const r = render("# One\n\ntext\n");
    expect(val(childNamed(styleElement(r, "Heading1"), "next"))).toBe("BodyText");
    expect(r.pkg.text("word/settings.xml")).toMatch(/compatibilityMode"[^>]*w:val="15"/);
  });

  it("proofs in the document's language", () => {
    const doc = docOf(p(text("Bonjour")));
    doc.metadata = { language: "fr" };
    expect(render(doc).pkg.text("word/styles.xml")).toContain('<w:lang w:val="fr-FR"/>');
  });
});

describe("lists", () => {
  it("numbers only the first paragraph of an item and lines the rest up with it", () => {
    const r = render("1. one\n\n   more\n\n   ```\n   code\n   ```\n\n   > quote\n\n2. two\n");
    const by = (t: string) => r.paragraphs.find((x) => x.text === t)!;
    expect(by("one").number).toBeDefined();
    expect(by("two").number).toBe(by("one").number);
    for (const t of ["more", "code", "quote"]) expect(by(t).number, t).toBeUndefined();
    expect([by("more").left, by("code").left, by("quote").left]).toEqual([720, 720 + 140, 720 + 260]);
  });

  it("indents a table in an item", () => {
    const r = render("- item\n\n  | a |\n  |---|\n  | 1 |\n");
    expect(attr(descendantsNamed(r.body, "tblInd")[0]!, "w")).toBe("720");
  });

  it("keeps the number of an item that starts with code, a table or nothing", () => {
    const r = render("1. ```\n   code\n   ```\n2.\n3. | a |\n   |---|\n   | 1 |\n4. # Head\n5. last\n");
    expect(r.paragraphs.filter((x) => x.number !== undefined)).toHaveLength(5);
    expect(r.paragraphs.find((x) => x.text === "Head")).toMatchObject({ style: "Heading1", number: expect.any(String) as string });
  });

  it("writes tasks as checkboxes with no bullet", () => {
    const r = render("- [ ] todo\n- [x] done\n");
    expect(descendantsNamed(r.body, "checked").map((e) => attr(e, "val"))).toEqual(["0", "1"]);
    expect(r.paragraphs.map((x) => x.text)).toEqual(["\u2610 todo", "\u2611 done"]);
    const level = descendantsNamed(r.pkg.xml("word/numbering.xml")!, "lvl")[0]!;
    expect(val(childNamed(level, "lvlText"))).toBe("");
  });

  /** The format, text and start of the level a paragraph is numbered at. */
  const levelOf = (r: ReturnType<typeof render>, t: string): string[] => {
    const [numId, level] = r.paragraphs.find((x) => x.text === t)!.number!.split(":");
    const numbering = r.pkg.xml("word/numbering.xml")!;
    const num = childrenNamed(numbering, "num").find((n) => attr(n, "numId") === numId)!;
    const abstract = childrenNamed(numbering, "abstractNum").find((a) => attr(a, "abstractNumId") === val(childNamed(num, "abstractNumId")))!;
    const lvl = childrenNamed(abstract, "lvl").find((l) => attr(l, "ilvl") === level)!;
    return ["numFmt", "start", "lvlText"].map((n) => val(childNamed(lvl, n))!);
  };

  it("starts a numbered list inside bullets at 1, or where the source says", () => {
    const r = render("- a\n  1. one\n- b\n\n  5. five\n");
    expect(levelOf(r, "one").slice(0, 2)).toEqual(["decimal", "1"]);
    expect(levelOf(r, "five").slice(0, 2)).toEqual(["decimal", "5"]);
  });

  it("does not count on from the first of two lists in one item", () => {
    const list = (t: string): object => ({ type: "list", ordered: true, children: [{ type: "listItem", children: [p(text(t))] }] });
    const r = render(docOf({ type: "list", ordered: true, children: [{ type: "listItem", children: [p(text("x")), list("a"), p(text("y")), list("b")] }] as never }));
    const number = (t: string) => r.paragraphs.find((x) => x.text === t)!.number;
    expect(number("a")).not.toBe(number("b"));
  });

  it("changes the bullet with the depth", () => {
    const r = render("- a\n  - b\n    - c\n");
    expect(new Set(["a", "b", "c"].map((t) => levelOf(r, t)[2])).size).toBe(3);
  });

  it("stops at Word's ninth level and says so", () => {
    const r = render(Array.from({ length: 12 }, (_, i) => `${"  ".repeat(i)}- l${i}`).join("\n"));
    expect(r.paragraphs.at(-1)!.number).toMatch(/:8$/);
    expect(r.diagnostics.filter((d) => d.code === "MF-RENDER-0003")).toHaveLength(1);
  });

  it("closes up tight items and not loose ones", () => {
    const spacing = (r: ReturnType<typeof render>) => descendantsNamed(r.body, "contextualSpacing").map((e) => attr(e, "val"));
    expect(spacing(render("- a\n- b\n"))).toEqual([]);
    expect(spacing(render("- a\n\n- b\n"))).toEqual(["0", "0"]);
  });
});

describe("quotations and callouts", () => {
  it("indents a nested quotation further, and what is in it as well", () => {
    const r = render("> outer\n>\n> > inner\n>\n> - item\n>\n> ```\n> code\n> ```\n");
    const by = (t: string) => r.paragraphs.find((x) => x.text === t)!;
    expect([by("outer").style, by("inner").style]).toEqual(["BlockText", "BlockText"]);
    expect([by("outer").left, by("inner").left]).toEqual([undefined, 520]);
    expect(by("item")).toMatchObject({ style: "ListParagraph", left: 260 + 360 });
    expect(by("code")).toMatchObject({ style: "SourceCode", left: 260 + 140 });
    // The line beside the quotation goes on beside the list.
    expect(descendantsNamed(by("item").el, "pBdr")).toHaveLength(1);
  });

  it("draws the line beside an equation in the same place", () => {
    const line = (r: ReturnType<typeof render>) => r.paragraphs.filter((x) => descendantsNamed(x.el, "oMath").length > 0).map((x) => descendantsNamed(x.el, "pBdr").flatMap(childElements).map((e) => [val(e), attr(e, "space")]));
    // Word measures it from the page's edge here, where the quotation's own line stands too.
    expect(line(render("> a\n>\n> $$\n> x\n> $$\n"))).toEqual([[["single", "0"]]]);
    // It cannot be drawn further in, so an inner quotation has none rather than one out of place.
    expect(line(render("> > a\n> >\n> > $$\n> > x\n> > $$\n"))).toEqual([[["nil", undefined]]]);
  });

  it("writes an alert with its label and keeps its lists in it", () => {
    const r = render("> [!WARNING]\n> Careful.\n>\n> - item\n");
    expect(r.paragraphs.map((x) => [x.style, x.text])).toEqual([["CalloutWarning", "Warning"], ["CalloutWarning", "Careful."], ["CalloutWarning", "item"]]);
    expect(val(descendantsNamed(r.paragraphs[0]!.el, "rStyle")[0])).toBe("CalloutLabel");
    expect(r.paragraphs[2]!.number).toBeDefined();
  });

  it("titles a callout of the reader's own kind", () => {
    const r = render(docOf({ type: "admonition", kind: "custom", customKind: "example", children: [p(text("x"))] }, { type: "admonition", kind: "tip", title: "Try this", children: [p(text("y"))] }));
    expect(r.paragraphs.filter((x) => x.style !== "TableSeparator").map((x) => [x.style, x.text])).toEqual([["Callout", "Example"], ["Callout", "x"], ["CalloutTip", "Try this"], ["CalloutTip", "y"]]);
  });
});

describe("code", () => {
  it("is one paragraph per line, whatever the line endings, with tabs and indents kept", () => {
    const r = render(docOf({ type: "code", lang: "c++", value: "a\r\n\tb\r\n\r\n  c" }));
    expect(r.paragraphs.map((x) => x.text)).toEqual(["a", "b", "", "  c"]);
    expect(descendantsNamed(r.paragraphs[1]!.el, "tab").length).toBeGreaterThan(0);
    expect(attr(descendantsNamed(r.body, "bookmarkStart")[0]!, "name")).toBe("_MF_code_1_c_x2b_x2b");
    const style = serializeElement(styleElement(r, "SourceCode"));
    for (const part of ["<w:noProof/>", "<w:shd ", "<w:pBdr>"]) expect(style).toContain(part);
  });

  it("moves to the next page whole when it is short", () => {
    const kept = (lines: number): number => descendantsNamed(render(docOf({ type: "code", value: "x\n".repeat(lines - 1) + "x" })).body, "keepNext").length;
    expect([kept(1), kept(6), kept(80)]).toEqual([0, 5, 0]);
  });

  it("keeps two blocks in a row apart", () => {
    const r = render("```\na\n```\n\n```\nb\n```\n");
    expect(r.paragraphs.map((x) => x.style)).toEqual(["SourceCode", "TableSeparator", "SourceCode"]);
  });
});

describe("tables", () => {
  it("keeps column alignment and marks the heading row", () => {
    const r = render("| l | c | r |\n|:--|:-:|--:|\n| 1 | 2 | 3 |\n");
    const sides = r.paragraphs.slice(0, 6).map((x) => val(descendantsNamed(x.el, "jc")[0]));
    expect(sides).toEqual([undefined, "center", "right", undefined, "center", "right"]);
    expect(descendantsNamed(r.body, "tblHeader")).toHaveLength(1);
    expect(attr(descendantsNamed(r.body, "tblLook")[0]!, "firstRow")).toBe("1");
  });

  const widths = (r: ReturnType<typeof render>): number[] => descendantsNamed(r.body, "gridCol").map((e) => Number(attr(e, "w")));

  it("fills the page and gives a column room for its longest word", () => {
    const r = render(docOf(table([[cell("id"), cell("internationalization")], [cell("1"), cell("a long sentence ".repeat(30))]])));
    const w = widths(r);
    expect(w.reduce((a, b) => a + b, 0)).toBe(9360);
    expect(w[1]!).toBeGreaterThan(w[0]! * 3);
    const cells = descendantsNamed(r.body, "tcW").map((e) => Number(attr(e, "w")));
    expect(cells).toEqual([...w, ...w]);
  });

  it("uses smaller text for a table that would not fit", () => {
    const words = Array.from({ length: 11 }, () => "responsibility");
    const r = render(docOf(table([words.map((w) => cell(w)), words.map((w) => cell(w))])));
    expect(r.paragraphs[0]!.style).toBe("TableTextTiny");
    expect(widths(r).reduce((a, b) => a + b, 0)).toBe(9360);
  });

  it("reads a huge colspan as the whole row, and says it did", () => {
    const r = render(docOf(table([[cell("all", { colSpan: 999 })], [cell("a"), cell("b", { rowSpan: 500 })]])));
    expect(widths(r)).toHaveLength(2);
    expect(val(descendantsNamed(r.body, "gridSpan")[0])).toBe("2");
    expect(r.diagnostics.map((d) => d.code)).toContain("MF-RENDER-0011");
  });

  it("keeps the text of columns beyond the 63 Word allows", () => {
    const r = render(docOf(table([Array.from({ length: 70 }, (_, i) => cell(`c${i}`))])));
    expect(widths(r)).toHaveLength(63);
    expect(textOf(r.body)).toContain("c69");
  });

  it("holds a table with an address no column could fit to its widths", () => {
    const url = `https://example.com/${"segment/".repeat(20)}`;
    const r = render(docOf(table([[cell("a"), cell(url), cell("last")]])));
    expect(val(descendantsNamed(r.body, "tblLayout")[0]) ?? attr(descendantsNamed(r.body, "tblLayout")[0]!, "type")).toBe("fixed");
    expect(widths(r).reduce((a, b) => a + b, 0)).toBe(9360);
    expect(descendantsNamed(render(docOf(table([[cell("a"), cell("b")]]))).body, "tblLayout")).toEqual([]);
  });

  it("takes time in proportion to the size of a table wider than Word's limit", () => {
    const row = (): object[] => Array.from({ length: 100 }, () => cell("1"));
    const started = performance.now();
    render(docOf(table(Array.from({ length: 600 }, row))));
    // 0.7 s when written, and over a minute while every cell past the limit searched all the others.
    expect(performance.now() - started).toBeLessThan(15000);
  });

  it("leaves out a heading row with nothing in it", () => {
    const r = render("| | |\n|---|---|\n| Signature | Date |\n| Name | Title |\n");
    expect(descendantsNamed(r.body, "tr")).toHaveLength(2);
    expect(attr(descendantsNamed(r.body, "tblLook")[0]!, "firstRow")).toBe("0");
    // One that is all there is stays, and so does one with a picture and no words.
    expect(descendantsNamed(render("| | |\n|---|---|\n").body, "tr")).toHaveLength(1);
    expect(descendantsNamed(render("| ![](x.png) |\n|---|\n| a |\n").body, "tr")).toHaveLength(2);
  });

  it("does not let the line beside a quotation touch it", () => {
    expect(render("| a |\n|---|\n| 1 |\n\n> quote\n").paragraphs.map((x) => x.style)).toEqual(["TableText", "TableText", "TableSeparator", "BlockText"]);
  });

  it("leaves space before the paragraph after it", () => {
    const r = render("| a |\n|---|\n| 1 |\n\nafter\n");
    expect(attr(descendantsNamed(r.paragraphs.at(-1)!.el, "spacing")[0]!, "before")).toBe("200");
  });
});

describe("breaks", () => {
  it("starts a page with the next paragraph, not with an empty one", () => {
    const r = render(docOf(p(text("a")), { type: "pageBreak" }, p(text("b"))));
    expect(r.paragraphs.map((x) => x.text)).toEqual(["a", "b"]);
    expect(descendantsNamed(r.paragraphs[1]!.el, "pageBreakBefore")).toHaveLength(1);
  });

  it("draws a rule from its style", () => {
    const r = render("a\n\n---\n\nb\n");
    expect(r.paragraphs[1]).toMatchObject({ style: "HorizontalRule", text: "" });
  });
});

describe("right to left", () => {
  it("marks paragraphs, runs and tables", () => {
    const r = render("نص عربي with English 12.\n\n| اسم | رقم |\n|:--|--:|\n| محمد | 12 |\n");
    const first = r.paragraphs[0]!;
    expect(descendantsNamed(first.el, "bidi")).toHaveLength(1);
    const runs = descendantsNamed(first.el, "r").map((x) => [textOf(x), descendantsNamed(x, "rtl").length]);
    expect(runs).toEqual([["نص عربي ", 1], ["with English", 0], [" 12.", 1]]);
    expect(descendantsNamed(r.body, "bidiVisual")).toHaveLength(1);
  });

  it("leaves a left-to-right paragraph alone apart from the words in it", () => {
    const r = render("Say שלום to them.\n");
    expect(descendantsNamed(r.body, "bidi")).toEqual([]);
    expect(descendantsNamed(r.body, "r").map((x) => descendantsNamed(x, "rtl").length)).toEqual([0, 1, 0]);
  });

  it("joins Chinese lines without a space", () => {
    const r = render(docOf(p(text("中文\n继续\nand\nEnglish"))));
    expect(r.paragraphs[0]!.text).toBe("中文继续 and English");
  });
});

it("gives the first block no space above it when it is a heading, and later ones theirs", () => {
  const r = render("# One\n\n# Two\n");
  expect(childElements(childNamed(r.paragraphs[0]!.el, "pPr")!).find((e) => e.local === "spacing")).toBeDefined();
  expect(childElements(childNamed(r.paragraphs[1]!.el, "pPr")!).find((e) => e.local === "spacing")).toBeUndefined();
});
