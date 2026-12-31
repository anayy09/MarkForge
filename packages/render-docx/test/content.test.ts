/** What the document says, and what is said when some of it cannot be written. */
import { describe, it, expect } from "vitest";
import { OpcPackage, attr, childNamed, descendantsNamed, textOf, val } from "@markforge/ooxml";
import { knownNodeTypes, type AnyNode } from "@markforge/ir";
import { docOf, p, render, styleElement, text, wordTemplate } from "./helpers.js";

describe("equations", () => {
  it("are Word equations: in a sentence, on their own, in a heading, a cell and a note", () => {
    const r = render("Let $x^2$ be.\n\n$$\n\\frac{a}{b}\n$$\n\n# On $y$\n\n| $z$ |\n|---|\n| 1 |\n\nNote[^n].\n\n[^n]: $w$\n");
    expect(descendantsNamed(r.body, "oMath")).toHaveLength(4);
    expect(descendantsNamed(r.body, "oMathPara")).toHaveLength(1);
    expect(r.pkg.text("word/footnotes.xml")).toContain("<m:oMath>");
    expect(r.diagnostics.find((d) => d.code === "MF-RENDER-0009")!.message).toMatch(/^5 equations/);
  });

  it("go back as they were read when they came from Word", () => {
    const omml = '<m:oMath><m:r><m:t>q</m:t></m:r></m:oMath>';
    const r = render(docOf(p(text("a "), { type: "inlineMath", value: "wrong", omml }), { type: "math", value: "wrong", omml }));
    expect(r.xml).toContain(omml);
    expect(r.xml).toContain(`<m:oMathPara>${omml}</m:oMathPara>`);
    expect(r.xml).not.toContain("wrong");
  });

  it("fall back to the TeX when the kept markup is not usable", () => {
    const r = render(docOf(p({ type: "inlineMath", value: "x", omml: '<m:oMath><q:odd xmlns:q="urn:q"/></m:oMath>' })));
    expect(r.xml).not.toContain("q:odd");
    expect(descendantsNamed(r.body, "oMath")).toHaveLength(1);
  });

  it.each([
    ["a field", '<m:r><w:fldChar w:fldCharType="begin"/></m:r><m:r><w:instrText>DDEAUTO c:\\x</w:instrText></m:r>'],
    ["a drawing", "<m:r><w:drawing/></m:r>"],
    ["a field among the looks of a run", "<m:r><w:rPr><w:instrText>DDEAUTO x</w:instrText></w:rPr></m:r>"],
    ["a reference to a part", '<m:r r:id="rId1"/>'],
    ["another meaning for a prefix", '<m:r xmlns:m="urn:x"/>'],
  ])("are built again from the TeX when the kept markup hides %s", (_name, hidden) => {
    const r = render(docOf(p({ type: "inlineMath", value: "x", omml: `<m:oMath>${hidden}<m:r><m:t>q</m:t></m:r></m:oMath>` })));
    expect(r.xml).not.toMatch(/DDEAUTO|fldChar|<w:drawing|rId1|urn:x|>q</);
    expect(descendantsNamed(r.body, "oMath")).toHaveLength(1);
  });

  it("have their number below them when there is no room beside", () => {
    const long = Array.from({ length: 40 }, (_, i) => `x_{${i}}`).join(" + ");
    const r = render(`$$\n${long} \\tag{7}\n$$\n\n$$\na = b \\tag{8}\n$$\n`);
    expect(r.paragraphs.map((x) => x.text)).toEqual([expect.not.stringContaining("#") as string, "(7)", expect.stringContaining("#(8)") as string]);
    expect(val(descendantsNamed(r.paragraphs[1]!.el, "jc")[0])).toBe("right");
  });

  it("stay visible, with the reason, when they cannot be converted", () => {
    const r = render(docOf(p(text("See "), { type: "inlineMath", value: "\\frac{a" })));
    expect(r.paragraphs[0]!.text).toBe("See $\\frac{a$");
    expect(r.diagnostics).toContainEqual(expect.objectContaining({ code: "MF-RENDER-0008", lossy: true }));
  });
});

describe("inline text", () => {
  it("keeps bold, italic and strike on code, and the link's colour on what is in it", () => {
    const r = render("**`a`** ~~`b`~~ [**c** `d`](https://example.com)\n");
    const run = (t: string) => descendantsNamed(r.body, "r").find((x) => textOf(x) === t)!;
    expect([val(descendantsNamed(run("a"), "rStyle")[0]), descendantsNamed(run("a"), "b").length]).toEqual(["VerbatimChar", 1]);
    expect(descendantsNamed(run("b"), "strike")).toHaveLength(1);
    expect([val(descendantsNamed(run("c"), "rStyle")[0]), descendantsNamed(run("c"), "b").length]).toEqual(["Hyperlink", 1]);
    expect(val(descendantsNamed(run("d"), "color")[0])).toBe("0563C1");
  });

  it("drops a line break at the edge of a paragraph and keeps one inside", () => {
    const br = { type: "break" };
    const r = render(docOf(p(br, text("a"), br, text("b"), br)));
    expect(descendantsNamed(r.body, "br")).toHaveLength(1);
  });
});

describe("links to headings", () => {
  it("find their heading, by the name GitHub gives it", () => {
    const r = render("# Set-up: a \"guide\"\n\n# Again\n\n# Again\n\n[a](#set-up-a-guide) [b](#again-1) [c](#nowhere)\n");
    const names = descendantsNamed(r.body, "bookmarkStart").map((b) => attr(b, "name"));
    const anchors = descendantsNamed(r.body, "hyperlink").map((h) => attr(h, "anchor"));
    expect(anchors).toEqual([names[0], names[2]]);
    expect(names.every((n) => /^[\p{L}_][\p{L}\p{N}_]{0,39}$/u.test(n!))).toBe(true);
    expect(r.diagnostics.map((d) => d.message).join()).toContain("#nowhere");
  });

  it("give long and equal headings names Word can tell apart", () => {
    const long = `# ${"very long heading ".repeat(6)}`;
    const r = render(`${long}one\n\n${long}two\n\n# 1. Numbered\n`);
    const names = descendantsNamed(r.body, "bookmarkStart").map((b) => attr(b, "name")!);
    expect(new Set(names.map((n) => n.toLowerCase())).size).toBe(3);
    expect(Math.max(...names.map((n) => n.length))).toBeLessThanOrEqual(40);
  });
});

describe("front matter", () => {
  const doc = (body: AnyNode[] = [p(text("Text"))]): ReturnType<typeof docOf> => {
    const d = docOf({ type: "yaml", value: "title: T & T\nauthor: A" }, ...body);
    d.metadata = { title: "T & T", authors: ["A", "B"], created: "2026-01-02T00:00:00Z", custom: { subtitle: "Sub", abstract: "About it." } };
    return d;
  };

  it("becomes a title block and properties, and is kept as written", () => {
    const r = render(doc());
    expect(r.paragraphs.map((x) => [x.style, x.text])).toEqual([
      ["Title", "T & T"], ["Subtitle", "Sub"], ["Author", "A, B"], ["Date", "2026-01-02"], ["Abstract", "About it."], ["BodyText", "Text"],
    ]);
    expect(r.pkg.text("docProps/core.xml")).toContain("<dc:title>T &amp; T</dc:title>");
    expect(r.pkg.text("docProps/custom.xml")).toMatch(/MarkForgeFrontMatter"><vt:lpwstr>title: T &amp; T\nauthor: A</);
    expect(r.pkg.text("docProps/custom.xml")).toMatch(/MarkForgeFrontMatterKind"><vt:lpwstr>yaml</);
  });

  it("can leave the page alone", () => {
    expect(render(doc(), { titleBlock: false }).paragraphs.map((x) => x.text)).toEqual(["Text"]);
  });

  it("does not say the title twice when the text already begins with it", () => {
    const heading = { type: "heading", depth: 1, resolvedLevel: 1, children: [text("T & T")] };
    expect(render(doc([heading, p(text("Text"))])).paragraphs.map((x) => x.style)).toEqual(["Heading1", "Subtitle", "Author", "Date", "Abstract", "BodyText"]);
  });

  it("is the only thing that asks for a title block", () => {
    const d = docOf(p(text("Text")));
    d.metadata = { title: "From a file's properties" };
    expect(render(d).paragraphs.map((x) => x.text)).toEqual(["Text"]);
  });
});

describe("table of contents", () => {
  it("is a field that already lists the headings", () => {
    const r = render(docOf(
      { type: "tableOfContents", maxLevel: 2 },
      ...[1, 2, 3].map((n) => ({ type: "heading", depth: n, resolvedLevel: n, children: [text(`H${n}`)] })),
    ));
    expect(r.xml).toContain('TOC \\o "1-2" \\h');
    expect(r.xml).toContain('<w:docPartGallery w:val="Table of Contents"/>');
    expect(r.paragraphs.slice(0, 3).map((x) => [x.style, x.text])).toEqual([["TOCHeading", "Contents"], ["TOC1", "H1"], ["TOC2", "H2"]]);
    expect(r.diagnostics.filter((d) => d.message.includes("Update Field"))).toMatchObject([{ severity: "info" }]);
    const kinds = descendantsNamed(r.body, "fldChar").map((f) => attr(f, "fldCharType"));
    expect(kinds).toEqual(["begin", "separate", "end"]);
  });

  it("has a title that looks like the template's headings", () => {
    const r = render(docOf({ type: "tableOfContents" }, { type: "heading", depth: 1, resolvedLevel: 1, children: [text("A")] }), { referenceDoc: wordTemplate() });
    const style = styleElement(r, "TOCHeading");
    expect(val(childNamed(style, "basedOn"))).toBe("Heading1");
    expect(descendantsNamed(style, "color")).toEqual([]);
  });

  it("can be asked for, and comes after the title", () => {
    const r = render("# Title\n\n## Part\n", { tableOfContents: true });
    expect(r.paragraphs.map((x) => x.style)).toEqual(["Heading1", "TOCHeading", "TOC1", "TOC2", "Heading2"]);
  });
});

describe("heading numbers from the document a heading came from", () => {
  const numbered = (): ReturnType<typeof docOf> => docOf({ type: "tableOfContents" }, { type: "heading", depth: 1, resolvedLevel: 1, numberLabel: "2.1", children: [text("Scope")] });

  it("are written before it, and in the contents", () => {
    expect(render(numbered()).paragraphs.map((x) => x.text)).toEqual(["Contents", "2.1 Scope", "2.1 Scope"]);
  });

  it("are left to a template that counts its own", () => {
    const pkg = OpcPackage.open(wordTemplate());
    pkg.set("word/styles.xml", pkg.text("word/styles.xml")!.replace(/(w:styleId="Heading1">[\s\S]*?<w:pPr>)/, '$1<w:numPr><w:numId w:val="1"/></w:numPr>'));
    const r = render(numbered(), { referenceDoc: pkg.toBytes() });
    expect(r.paragraphs.at(-1)!.text).toBe("Scope");
    // The title over the list is not one of the headings it lists.
    expect(val(descendantsNamed(styleElement(r, "TOCHeading"), "numId")[0])).toBe("0");
  });
});

describe("page setup", () => {
  it("sets size, orientation and margins, and fits tables to them", () => {
    const r = render("| a |\n|---|\n| 1 |\n", { page: { size: "a4", orientation: "landscape", marginMm: 20 } });
    const size = descendantsNamed(r.body, "pgSz")[0]!;
    expect([attr(size, "w"), attr(size, "h"), attr(size, "orient")]).toEqual(["16838", "11906", "landscape"]);
    expect(attr(descendantsNamed(r.body, "tblW")[0]!, "w")).toBe(String(16838 - 2 * 1134));
  });

  it("changes only what it is told to in a template", () => {
    const r = render("x\n", { referenceDoc: wordTemplate(), page: { orientation: "landscape" } });
    const size = descendantsNamed(r.body, "pgSz")[0]!;
    expect([attr(size, "w"), attr(size, "h")]).toEqual(["15840", "12240"]);
    expect(attr(descendantsNamed(r.body, "pgMar")[0]!, "left")).toBe("1440");
  });

  it("prints a header, a footer and page numbers", () => {
    const r = render("x\n", { header: "Head & shoulders", footer: "Draft", pageNumbers: true });
    expect(r.pkg.text("word/header1.xml")).toContain("Head &amp; shoulders");
    expect(r.pkg.text("word/footer1.xml")).toMatch(/Draft[\s\S]* PAGE /);
  });

  it("does not number a template's pages twice", () => {
    const r = render("x\n", { referenceDoc: wordTemplate(), pageNumbers: true });
    expect(r.pkg.pathsUnder("word/footer")).toHaveLength(3);
    for (const part of r.pkg.pathsUnder("word/footer")) expect((r.pkg.text(part)!.match(/\bPAGE\b/g) ?? []).length).toBeLessThanOrEqual(1);
  });
});

describe("nothing invisible leaves an empty paragraph", () => {
  it.each<[string, AnyNode]>([
    ["a comment", { type: "html", value: "<!-- note -->" }],
    ["an unpaired tag", { type: "html", value: "<div align='center'>" }],
    ["a link definition", { type: "definition", identifier: "a", url: "https://e.com" }],
    ["front matter in the middle", { type: "yaml", value: "a: b" }],
    ["an empty paragraph", p()],
    ["a paragraph of spaces", p(text("  \n "))],
    ["an empty quotation", { type: "blockquote", children: [] }],
    ["a table with no rows", { type: "table", children: [] }],
  ])("%s", (_name, node) => {
    expect(render(docOf(p(text("a")), node, p(text("b")))).paragraphs.map((x) => x.text)).toEqual(["a", "b"]);
  });

  it("keeps the words of HTML nobody could read", () => {
    const r = render(docOf({ type: "html", value: "<section><b>Kept</b> &amp; seen</section>" }));
    expect(r.paragraphs[0]!.text).toBe("Kept & seen");
    expect(r.diagnostics.some((d) => d.lossy)).toBe(true);
  });
});

describe("every kind of node", () => {
  /** Nothing a reader would miss, or, for a tracked deletion, what `clean` was asked to leave out. */
  const SILENT = new Set(["root", "deletion", "definition", "yaml", "toml", "pageBreak", "columnBreak", "thematicBreak", "break", "tableRow", "tableCell", "listItem"]);

  it("is written or reported", () => {
    const types = knownNodeTypes();
    expect(types.length).toBeGreaterThan(40);
    for (const type of types) {
      if (SILENT.has(type)) continue;
      const node: AnyNode = {
        type, value: "MARK", raw: "MARK", source: "MARK", label: "MARK", alt: "MARK", identifier: "MARK", keys: ["MARK"], notation: "tex",
        url: type === "image" ? "" : "https://example.com", depth: 1, resolvedLevel: 1, kind: type === "crossReference" ? "heading" : "note",
      };
      if (type === "table") node.children = [{ type: "tableRow", children: [{ type: "tableCell", rowSpan: 1, colSpan: 1, isHeader: false, children: [text("MARK")] }] }];
      else if (type === "list") node.children = [{ type: "listItem", children: [p(text("MARK"))] }];
      else if (!["text", "inlineCode", "code", "math", "inlineMath", "equationBlock", "html", "unknown", "image", "imageReference", "footnoteReference", "crossReference", "citation", "tableOfContents"].includes(type)) node.children = [text("MARK")];
      const r = render(docOf(node));
      const written = r.pkg.paths().map((x) => r.pkg.text(x)).join("").replace(/<[^>]*>/g, "").includes("MARK");
      expect(written || r.diagnostics.length > 0, `"${type}" vanished without a word`).toBe(true);
    }
  });
});
