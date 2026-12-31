/** Markdown written for a document that came from Word or HTML: clean, complete, and explained. */
import { describe, it, expect } from "vitest";
import { base64, emptyDocument, table, tableCell, tableRow, type AnyNode, type MarkForgeDocument } from "@markforge/ir";
import { parseMarkdown } from "@markforge/adapters-md";
import { renderMarkdown, type MarkdownRenderOptions } from "../src/index.js";

const t = (value: string): AnyNode => ({ type: "text", value });
const p = (...children: AnyNode[]): AnyNode => ({ type: "paragraph", children });
const h = (depth: number, value: string, id?: string): AnyNode => ({ type: "heading", depth, resolvedLevel: depth, children: [t(value)], ...(id ? { id } : {}) });
const documentOf = (...children: AnyNode[]): MarkForgeDocument => {
  const doc = emptyDocument();
  doc.body = { type: "root", children } as never;
  return doc;
};
const write = (children: AnyNode[], options?: MarkdownRenderOptions): string => renderMarkdown(documentOf(...children), options).markdown;
const codes = (children: AnyNode[], options?: MarkdownRenderOptions): string[] => renderMarkdown(documentOf(...children), options).diagnostics.all().map((d) => d.code);

describe("escaping", () => {
  it.each([
    "snake_case and AT&T, 5 * 3, a ~ b, x^2, [brackets] (and) #1!",
    "A list like - this, 1. that, and C:\\Users\\me.",
    "See [[Page]] and ![[picture.png]] and {braces} | pipes.",
    "It costs $5 and $10; $HOME.",
    "At https://example.com/a_b_c?x=1 or me@example.com.",
  ])("adds no backslash to %j", (value) => {
    expect(write([p(t(value))])).toBe(`${value}\n`);
  });

  it.each([
    ["*not bold*", "*not bold\\*"],
    ["1. not a list", "1\\. not a list"],
    ["# not a heading", "\\# not a heading"],
    ["List<String>", "List\\<String>"],
    ["$x$", "\\$x\\$"],
    ["[a](b)", "[a]\\(b)"],
    ["&copy;", "\\&copy;"],
  ])("keeps the one that matters in %j", (value, expected) => {
    expect(write([p(t(value))])).toBe(`${expected}\n`);
  });

  it("escapes a footnote mark only when the document has that footnote", () => {
    const note: AnyNode = { type: "footnoteDefinition", identifier: "1", label: "1", children: [p(t("Note"))] };
    expect(write([p(t("[^1]"))])).toBe("[^1]\n");
    expect(write([p(t("[^1] "), { type: "footnoteReference", identifier: "1", label: "1" }), note])).toMatch(/^\[\\\^1\] \[\^1\]\n/);
  });
});

describe("marks", () => {
  it("moves spaces out of bold rather than writing codes", () => {
    expect(write([p({ type: "strong", children: [t("bold ")] }, t("and"), { type: "emphasis", children: [t(" it")] })])).toBe("**bold** and _it_\n");
  });

  it("uses a tag where asterisks would not close", () => {
    expect(write([p({ type: "strong", children: [t("“quoted”")] }, t("word"))])).toBe("<strong>“quoted”</strong>word\n");
  });

  it("joins runs Word split", () => {
    const b = (v: string): AnyNode => ({ type: "strong", children: [t(v)] });
    expect(write([p(b("one"), b(" two"), { type: "inlineCode", value: "a" }, { type: "inlineCode", value: "b" })])).toBe("**one two**`ab`\n");
  });

  it("puts nothing before or after a line break", () => {
    expect(write([p(t("Regards, "), { type: "break" }, t(" Jane"), { type: "break" })])).toBe("Regards,\\\nJane\n");
  });
});

describe("tables", () => {
  const cell = (...children: AnyNode[]): AnyNode => tableCell(children);
  const grid = (...cells: AnyNode[]): AnyNode => table([tableRow([cell(t("a")), cell(t("b"))]), tableRow(cells)], { headerRowCount: 1 });

  it("puts a cell's paragraphs on one line", () => {
    expect(write([grid(cell(p(t("one")), p(t("two"))), cell(t("x"), { type: "break" }, t("y")))])).toBe(
      "| a          | b      |\n| ---------- | ------ |\n| one<br>two | x<br>y |\n",
    );
  });

  it("puts a blank heading above a table that says it has none, and only then", () => {
    const row = tableRow([cell(t("x")), cell(t("y"))]);
    const bare = table([row]);
    expect(write([bare])).toBe("| x   | y   |\n| --- | --- |\n");
    expect(write([{ ...bare, headerRowCount: 0 }])).toBe("|     |     |\n| --- | --- |\n| x   | y   |\n");
  });

  it("escapes a bar in text, code and maths", () => {
    const out = write([grid(cell(t("a|b")), cell({ type: "inlineCode", value: "c|d" }, t(" "), { type: "inlineMath", value: "|x|" }))]);
    expect(out).toContain("| a\\|b | `c\\|d` $\\|x\\|$ |");
    expect(JSON.stringify(parseMarkdown(out).document.body)).toContain('"value":"|x|"');
  });

  it("writes a cell holding a list or code as an HTML table that stays one block", () => {
    const out = write([grid(cell({ type: "code", value: "x\n\ny" }), cell(t("b")))]);
    expect(out).not.toMatch(/\n\n./);
    expect(JSON.stringify(parseMarkdown(out).document.body)).toMatch(/"value":"x\\n\\n *y"/);
  });
});

describe("blocks", () => {
  it("writes rules as ---, except where that means something else", () => {
    const rule: AnyNode = { type: "thematicBreak" };
    expect(write([p(t("a")), rule, p(t("b"))])).toBe("a\n\n---\n\nb\n");
    expect(write([rule, p(t("b"))])).toBe("***\n\nb\n");
  });

  it("writes an alert the way GitHub reads one", () => {
    const alert = (extra: Record<string, unknown>, ...children: AnyNode[]): AnyNode => ({ type: "admonition", kind: "note", children, ...extra });
    expect(write([alert({}, p(t("Text")))])).toBe("> [!NOTE]\n> Text\n");
    expect(write([alert({ kind: "custom", customKind: "danger", title: "Hot" }, p(t("Text")))])).toBe("> [!CAUTION]\n> **Hot**\n>\n> Text\n");
    expect(write([alert({ kind: "custom", customKind: "danger", title: "Hot" }, p(t("Text")))], { flavor: "obsidian" })).toBe("> [!danger] Hot\n> Text\n");
    const list: AnyNode = { type: "list", ordered: false, spread: false, children: [{ type: "listItem", spread: false, children: [p(t("a"))] }] };
    expect(write([alert({}, list)])).toBe("> [!NOTE]\n> - a\n");
  });

  it("separates a picture from its caption", () => {
    const figure: AnyNode = { type: "figure", children: [p({ type: "image", url: "a.png", alt: "A" }), { type: "caption", for: "figure", numberLabel: "Figure 1", children: [t("A cat")] }] };
    expect(write([figure])).toBe("![A](a.png)\n\nFigure 1: A cat\n");
    const described = "![Figure 1: A cat](a.png)\n";
    expect(renderMarkdown(parseMarkdown(described).document).markdown).toBe(described);
  });

  it("keeps blocks apart in a tight item when they would run together", () => {
    const item = (...children: AnyNode[]): AnyNode => ({ type: "list", ordered: true, start: 1, spread: false, children: [{ type: "listItem", spread: false, children }] });
    expect(write([item(p(t("Run:")), { type: "code", lang: "sh", value: "ls" })])).toBe("1. Run:\n   ```sh\n   ls\n   ```\n");
    const quoted = write([item({ type: "blockquote", children: [p(t("q"))] }, p(t("after")))]);
    expect(quoted).toBe("1. > q\n\n   after\n");
  });

  it("never lets one inline node turn the document into a line", () => {
    expect(write([h(1, "T"), t("loose"), { type: "inlineMath", value: "x" }, p(t("after"))])).toBe("# T\n\nloose$`x`$\n\nafter\n");
  });

  it("writes equations between dollars, and in the unambiguous form beside a letter", () => {
    expect(write([{ type: "math", value: "x\n\ny" }])).toBe("$$\nx\ny\n$$\n");
    const out = write([p(t("10"), { type: "inlineMath", value: "\\times" }, t("5"))]);
    expect(out).toBe("10$`\\times`$5\n");
    expect(JSON.stringify(parseMarkdown(out).document.body)).toContain('"inlineMath"');
  });

  it("writes the letters of an equation that has no TeX, not its XML", () => {
    const omml = "<m:oMath><m:r><m:t>a&lt;b</m:t></m:r></m:oMath>";
    expect(write([{ type: "equationBlock", notation: "omml", source: omml }])).toBe("a\\<b\n".replace("\\", ""));
    expect(codes([{ type: "equationBlock", notation: "omml", source: omml }])).toEqual(["MF-RENDER-0008"]);
  });
});

describe("what Word has and Markdown does not", () => {
  it("leaves comments out unless asked, and keeps the text they are on", () => {
    const comment: AnyNode = { type: "comment", commentId: "1", author: "Jane", resolved: false, body: { type: "root", children: [p(t("why --> this?"))] }, children: [t("words")] };
    expect(write([p(comment, t(" here"))])).toBe("words here\n");
    expect(codes([p(comment)])).toEqual(["MF-DOCX-0083"]);
    const kept = write([p(comment, t(" here"))], { comments: true });
    expect(kept.match(/-->/g)).toHaveLength(1);
    expect(kept).toContain("Jane: why");
  });

  it("drops page breaks without a rule or an empty line, and says so once", () => {
    const nodes = [p(t("a")), { type: "pageBreak" }, p({ type: "pageBreak" }), { type: "columnBreak" }, p(t("b"))];
    expect(write(nodes)).toBe("a\n\nb\n");
    expect(codes(nodes)).toHaveLength(1);
    expect(write(nodes.slice(0, 2), { pageBreaks: "rule" })).toBe("a\n\n---\n");
  });

  it("writes nothing internal for a drawing it cannot express", () => {
    const nodes = [p(t("a")), { type: "unknown", construct: "SmartArt", raw: "<w:drawing/>" }];
    expect(write(nodes)).toBe("a\n");
    const [said] = renderMarkdown(documentOf(...nodes)).diagnostics.all();
    expect(said).toMatchObject({ lossy: true });
    expect(said!.message).toContain("SmartArt");
  });

  it("rebuilds a table of contents from the headings", () => {
    const nodes = [h(1, "Report"), { type: "tableOfContents", maxLevel: 2 }, h(1, "One"), h(2, "Part A"), h(3, "Deep"), h(2, "Part A"), h(1, "Two & more")];
    expect(write(nodes)).toContain("- [One](#one)\n  - [Part A](#part-a)\n  - [Part A](#part-a-1)\n- [Two & more](#two--more)\n");
    expect(write([{ type: "tableOfContents", marker: "[TOC]" }, h(1, "One")])).toBe("[TOC]\n\n# One\n");
  });

  it("links a cross-reference to its heading, or keeps its words", () => {
    const to = (targetKey: string, targetId?: string): AnyNode => ({ type: "crossReference", kind: "heading", targetKey, ...(targetId ? { targetId } : {}), children: [t("see")] });
    expect(write([p(to("_Ref1", "n1"), t(" "), to("setup"), t(" "), to("_Ref9")), h(1, "My Setup", "n1"), h(1, "Setup")])).toMatch(/^\[see\]\(#my-setup\) \[see\]\(#setup\) see\n/);
  });
});

describe("tables written as HTML", () => {
  const spanning = (...children: AnyNode[]): AnyNode => table([tableRow([tableCell([t("head")], { colSpan: 2, isHeader: true })]), tableRow([tableCell(children), tableCell([t("b")])])], { headerRowCount: 1 });
  const note: AnyNode = { type: "footnoteDefinition", identifier: "1", label: "1", children: [p(t("The note"))] };
  const content = [t("see"), { type: "footnoteReference", identifier: "1", label: "1" }, t(" and "), { type: "inlineMath", value: "x^2" }];

  it("keep their footnotes and equations", () => {
    const { markdown, diagnostics } = renderMarkdown(documentOf(spanning(...content), note));
    expect(markdown).toContain("<td>\n\nsee[^1] and $x^2$\n\n</td>");
    expect(diagnostics.lossy()).toEqual([]);
    const back = parseMarkdown(markdown);
    expect(back.diagnostics.lossy()).toEqual([]);
    const cell = ((back.document.body as unknown as AnyNode).children![0]!.children![1]!.children![0]!.children ?? []).map((c) => c.type);
    expect(cell).toEqual(["text", "footnoteReference", "text", "inlineMath"]);
    expect(renderMarkdown(back.document).markdown).toBe(markdown);
  });

  it("do so inside a list item and in a list of definitions", () => {
    const list: AnyNode = { type: "list", ordered: false, spread: false, children: [{ type: "listItem", spread: false, children: [p(t("a")), spanning(...content)] }] };
    const terms: AnyNode = { type: "descriptionList", children: [{ type: "descriptionTerm", children: [t("T")] }, { type: "descriptionDetails", children: [p(...content)] }] };
    const back = JSON.stringify(parseMarkdown(write([list, terms, note])).document.body);
    expect(back.match(/"type":"footnoteReference"/g)).toHaveLength(2);
    expect(back.match(/"type":"inlineMath"/g)).toHaveLength(2);
  });
});

describe("links", () => {
  const link = (url: string, label = "go"): AnyNode => ({ type: "link", url, children: [t(label)] });

  it("keep their address as it is", () => {
    expect(write([p(link("https://x.org/?a=1&b=2_c&copy=3"), t(" "), link("/wiki/Ada_(name)"))])).toBe("[go](https://x.org/?a=1&b=2_c&copy=3) [go](/wiki/Ada_(name))\n");
    expect(write([p(link("a b.md"))])).toBe("[go](<a b.md>)\n");
  });

  it("are not made of a word that only starts like an address", () => {
    expect(write([p(t("WWW. The WWW.COM era"))])).toBe("WWW. The WWW.COM era\n");
  });

  it("become their words when the address could run something, with a notice", () => {
    const nodes = [p(link("file:///c:/x.exe"), t(" "), link("\\\\host\\share"), t(" "), link("#a"))];
    expect(write(nodes)).toBe("go go [go](#a)\n");
    expect(codes(nodes)).toEqual(["MF-RENDER-0010"]);
  });

  it("are not marked as inserted when a reference has no target", () => {
    const reference: AnyNode = { type: "crossReference", kind: "heading", targetKey: "_Ref1", children: [t("Figure 1")] };
    expect(write([p(t("See "), reference)], { revisionMode: "showAll" })).toBe("See Figure 1\n");
  });
});

describe("hostile text", () => {
  // Each took from seventeen seconds to a minute.
  it.each([
    ["stars and links", Array.from({ length: 200 }, (_, i) => `*w${i}* and [x](y)`).join(" ")],
    ["backslashes", "\\".repeat(8000)],
    ["type names", Array.from({ length: 300 }, (_, i) => `List<String> ${i}`).join(" ")],
  ])("%s are written in reasonable time, and correctly", (_name, value) => {
    const started = performance.now();
    const markdown = write([p(t(value))]);
    expect(performance.now() - started).toBeLessThan(5000);
    expect(((parseMarkdown(markdown).document.body as unknown as AnyNode).children![0]!.children ?? []).map((c) => c["value"]).join("")).toBe(value);
  });
});

describe("pictures", () => {
  const picture = (extra: Record<string, unknown> = {}): MarkForgeDocument => {
    const image = { type: "image", resourceId: "r1", alt: "A cat", ...extra };
    const doc = documentOf(p(image), p({ ...image }), p({ ...image, resourceId: "r2" }));
    const resource = (id: string, mediaType: string, bytes: number[]) =>
      ({ resourceId: id, mediaType, contentHash: "0".repeat(64), byteLength: bytes.length, data: base64(new Uint8Array(bytes)), widthPx: 1000, heightPx: 500 });
    doc.resources = { r1: resource("r1", "image/png", [1, 2]), r2: resource("r2", "image/jpeg", [3]) } as never;
    return doc;
  };

  it("become files beside the Markdown, one per picture", () => {
    const { markdown, assets } = renderMarkdown(picture());
    expect(markdown).toBe("![A cat](media/image-1.png)\n\n![A cat](media/image-1.png)\n\n![A cat](media/image-2.jpg)\n");
    expect(assets.map((a) => [a.path, a.mediaType, [...a.bytes]])).toEqual([["media/image-1.png", "image/png", [1, 2]], ["media/image-2.jpg", "image/jpeg", [3]]]);
    expect(renderMarkdown(picture(), { imageDir: "my pics/" }).markdown).toContain("![A cat](<my pics/image-1.png>)");
  });

  it("can be embedded or left out", () => {
    expect(renderMarkdown(picture(), { images: "embed" })).toMatchObject({ assets: [], markdown: expect.stringContaining("![A cat](data:image/png;base64,AQI=)") });
    const omitted = renderMarkdown(picture(), { images: "omit" });
    expect(omitted.markdown).toBe("A cat\n\nA cat\n\nA cat\n");
    expect(omitted.diagnostics.lossy()).toHaveLength(1);
  });

  it("keep a small size, which Markdown can only say in HTML", () => {
    expect(renderMarkdown(picture({ widthPx: 120 })).markdown).toContain('<img src="media/image-1.png" alt="A cat" width="120">');
    expect(renderMarkdown(picture({ widthPx: 600 })).markdown).toContain("![A cat](media/image-1.png)");
  });

  it("say so when their bytes are missing", () => {
    const doc = picture();
    doc.resources = {};
    expect(renderMarkdown(doc).markdown).toContain("A cat");
    expect(renderMarkdown(doc).diagnostics.all().map((d) => d.code)).toContain("MF-IMAGE-0001");
  });
});
