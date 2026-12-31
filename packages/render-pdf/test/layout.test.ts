/**
 * What each part of a document looks like in the PDF, read back from the PDF itself.
 */
import { readFileSync } from "node:fs";
import { base64, type AnyNode, type MarkForgeDocument, type Resource } from "@markforge/ir";
import { describe, expect, it } from "vitest";
import { renderPdf, toTypst } from "../src/index.js";
import { compile, doc, fonts, node, para, printed, readPdf, render, text } from "./helpers.js";

const PICTURE = new Uint8Array(readFileSync(new URL("../../../fixtures/edge-cases/pic.png", import.meta.url)));
const resource = (bytes: Uint8Array, mediaType = "image/png", widthPx = 400, heightPx = 200): Resource =>
  ({ resourceId: "r0", mediaType, contentHash: "0", byteLength: bytes.length, data: base64(bytes), widthPx, heightPx }) as Resource;
const withPicture = (children: AnyNode[], r: Resource = resource(PICTURE)): MarkForgeDocument => doc(children, { resources: { r0: r } });
const picture = (fields: Record<string, unknown> = {}): AnyNode => node("image", { resourceId: "r0", alt: "a chart", ...fields });
const heading = (depth: number, value: string, id?: string): AnyNode => node("heading", { depth, ...(id ? { id } : {}) }, [text(value)]);
const math = (value: string): AnyNode => node("math", { value });
const row = (...cells: AnyNode[]): AnyNode => node("tableRow", {}, cells);
const cell = (value: string, fields: Record<string, unknown> = {}): AnyNode => node("tableCell", { rowSpan: 1, colSpan: 1, isHeader: false, ...fields }, [para(value)]);

const messages = async (d: MarkForgeDocument): Promise<string[]> => (await render(d)).diagnostics.all().map((x) => `${x.code} ${x.message}`);
const at = async (d: MarkForgeDocument, wanted: string): Promise<{ x: number; y: number; font: string; page: number }> => {
  const pages = await readPdf((await render(d)).bytes);
  for (const [page, p] of pages.entries()) for (const i of p.items) if (i.text.includes(wanted)) return { ...i, page };
  throw new Error(`"${wanted}" is not in the PDF`);
};

describe("pictures", () => {
  it("are embedded, and scaled down to the space there is", async () => {
    const huge = resource(PICTURE, "image/png", 4000, 2000);
    const table = node("table", {}, [row(cell("a"), cell("b")), row(cell("long text ".repeat(20)), node("tableCell", { rowSpan: 1, colSpan: 1 }, [para(picture())]))]);
    const result = await render(withPicture([para(picture()), para("text ", picture()), table], huge));
    const pages = await readPdf(result.bytes);
    expect(pages.reduce((n, p) => n + p.imageCount, 0)).toBe(3);
    expect(result.source).toContain("width: 451pt, height: 225.5pt");
    expect(result.diagnostics.lossy()).toEqual([]);
  });

  it("use the size the document asks for", () => {
    expect(toTypst(withPicture([para(picture({ widthPx: 100 }))])).source).toContain("width: 75pt, height: 37.5pt");
  });

  it("are replaced by their description, with a warning, when they cannot be drawn", async () => {
    for (const broken of [resource(PICTURE.slice(0, 60)), resource(PICTURE, "image/tiff"), resource(new TextEncoder().encode("<svg><"), "image/svg+xml"), resource(damaged(PICTURE))]) {
      const d = withPicture([para("before"), para(picture()), para(picture()), para("after")], broken);
      expect(await printed(d)).toBe("before[achart][achart]after");
      expect(await messages(d)).toEqual([expect.stringContaining("MF-IMAGE-0003")]);
    }
  });

  it("follow the way up a photo records", () => {
    const exif = [0xff, 0xe1, 0, 34, 0x45, 0x78, 0x69, 0x66, 0, 0, 0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 1, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 0, 0, 0, 0];
    const jpeg = new Uint8Array([0xff, 0xd8, ...exif, 0xff, 0xda, 0, 2, 0xff, 0xd9]);
    const { source } = toTypst(withPicture([para(picture())], resource(jpeg, "image/jpeg")));
    expect(source).toContain("rotate(90)");
    expect(source).toContain("width: 150pt, height: 300pt");
  });
});

/** The same file with one byte of picture data changed, which only decoding can notice. */
function damaged(png: Uint8Array): Uint8Array {
  const copy = png.slice();
  const data = [...copy.keys()].find((i) => String.fromCharCode(...copy.subarray(i, i + 4)) === "IDAT")!;
  copy[data + 12]! ^= 0xff;
  return copy;
}

describe("equations", () => {
  it("are typeset, and number and refer to each other", async () => {
    const d = doc([math("\\newcommand{\\R}{\\mathbb{R}}"), math("x \\in \\R \\label{eq:a}"), para("see \\eqref{eq:a} and ", node("inlineMath", { value: "\\frac{a}{b}" }))]);
    const out = await printed(d);
    expect(out).toContain("(1)");
    expect(out).toContain("see(1)and");
    expect(out).not.toContain("\\");
    expect(await messages(d)).toEqual(["MF-RENDER-0009 2 equations were typeset."]);
    expect((await at(d, "(1)")).x).toBeGreaterThan(480);
  });

  it("show their source and the reason when they cannot be read", async () => {
    const d = doc([math("\\nope{x}"), para("a ", node("inlineMath", { value: "x^2^3" }), " b")]);
    expect(await printed(d)).toBe("$$\\nope{x}$$a$x^2^3$b");
    expect(await messages(d)).toEqual([expect.stringContaining("the command \\nope is not known"), expect.stringContaining("two superscripts")]);
  });

  it("cost only themselves when the compiler refuses one", async () => {
    let compiles = 0;
    const equations = Array.from({ length: 40 }, (_, i) => math(`x_{${i}}`));
    const result = await renderPdf(doc([para("before"), ...equations, para("after")]), {
      fonts,
      // Stands in for an expression Typst dislikes. None is known, which is why it is injected.
      compile: async (source) => {
        compiles++;
        if (source.includes("b: 17)")) throw Object.assign(new Error(""), { code: "0: refused" });
        return compile(source);
      },
    });
    expect(result.diagnostics.all().map((d) => d.message)).toEqual([
      'The equation "x_{17}" is shown as its source, because the PDF writer could not lay it out.',
      "39 equations were typeset.",
    ]);
    expect(compiles).toBeLessThan(16);
    const all = (await readPdf(result.bytes)).flatMap((p) => p.items.map((i) => i.text)).join("");
    expect(all).toContain("before");
    expect(all).toContain("x_{17}");
    expect(all).toContain("after");
  });

  it("from Word are read as TeX", async () => {
    const source = '<m:oMath><m:f><m:num><m:r><m:t>1</m:t></m:r></m:num><m:den><m:r><m:t>7</m:t></m:r></m:den></m:f></m:oMath>';
    expect(await printed(doc([node("equationBlock", { notation: "omml", source })]))).toBe("17");
  });
});

it("passes on what the compiler said when nothing in the document is to blame", async () => {
  const fail = (e: unknown) => renderPdf(doc([para("a")]), { fonts, compile: () => { throw e; } });
  await expect(fail(Object.assign(new Error(""), { code: "0: first\n1: second" }))).rejects.toThrow("The PDF could not be made. The typesetting program reported: first; second");
  await expect(fail('[SourceDiagnostic { severity: Error, message: "no \\"x\\" here", trace: [] }]')).rejects.toThrow('reported: no "x" here');
});

describe("text", () => {
  it("puts a footnote mark in the sentence and the note at the bottom, once", async () => {
    const mark = node("footnoteReference", { identifier: "n" });
    const d = doc([para("one", mark, " two", mark, " three"), node("footnoteDefinition", { identifier: "n" }, [para("the note")]), para("end")]);
    expect(await printed(d)).toBe("one1two1threeend1thenote");
  });

  it("says so when a note is missing, unused or refers to itself", async () => {
    const mark = (identifier: string): AnyNode => node("footnoteReference", { identifier });
    const d = doc([para("a", mark("gone"), mark("loop")), node("footnoteDefinition", { identifier: "loop" }, [para("l", mark("loop"))]), node("footnoteDefinition", { identifier: "idle" }, [para("idle note")])]);
    const out = await printed(d);
    expect(out).toContain("a[^gone]");
    expect(out).toContain("idlenote");
    expect(await messages(d)).toHaveLength(3);
  });

  it("makes links to headings work, and disarms unsafe ones", async () => {
    const link = (url: string): AnyNode => node("link", { url }, [text("go")]);
    const d = doc([heading(1, "Same"), heading(1, "Same"), para(link("#same-1"), link("#nowhere"), link("https://a.b/"), link("javascript:alert(1)"), link(""), link(`https://a.b/${"x".repeat(9000)}`))]);
    const { bytes, diagnostics } = await render(d);
    const [page] = await readPdf(bytes);
    expect(page!.links.map((l) => l.url ?? "inside")).toEqual(["inside", "https://a.b/"]);
    expect(diagnostics.lossy().map((x) => x.code)).toEqual(["MF-RENDER-0010"]);
  });

  it("wraps long lines of code and long words inside the page", async () => {
    const long = "x".repeat(400);
    const table = node("table", {}, [row(cell("a"), cell("b")), row(cell(long), cell("c"))]);
    const d = doc([node("code", { value: `${"word ".repeat(60)}\n${long}` }), para(node("inlineCode", { value: long })), para(long), table]);
    const pages = await readPdf((await render(d)).bytes);
    // No run is wider than the line, and every character is still there.
    const runs = pages.flatMap((p) => p.items).filter((i) => i.text.includes("xxx"));
    expect(Math.max(...runs.map((i) => i.text.length))).toBeLessThan(110);
    expect((await printed(d)).replace(/[^x]/g, "")).toHaveLength(1600);
  });

  it("keeps the spaces and blank lines of code", async () => {
    const first = await at(doc([node("code", { value: "if a:\n\n        deep\nend" })]), "deep");
    const last = await at(doc([node("code", { value: "if a:\n\n        deep\nend" })]), "end");
    expect(first.x - last.x).toBeGreaterThan(30);
  });

  it("sets right-to-left paragraphs from the right", async () => {
    expect((await at(doc([para("שלום")]), "ם")).x).toBeGreaterThan(400);
  });

  it("warns about characters no font has", async () => {
    expect(await messages(doc([para("ok ☐ → α العربية")]))).toEqual([]);
    expect(await messages(doc([para("中文")]))).toEqual([expect.stringContaining("2 characters, such as 中 文")]);
  });
});

describe("structure", () => {
  it("shows task boxes, checked and not", async () => {
    const item = (checked: boolean | null, value: string): AnyNode => node("listItem", { checked }, [para(value)]);
    expect(await printed(doc([node("list", { ordered: false }, [item(true, "done"), item(false, "open"), item(null, "plain")])]))).toBe("☑done☐open•plain");
  });

  it("numbers lists from where they start", async () => {
    const list = node("list", { ordered: true, start: 7 }, [node("listItem", {}, [para("a")]), node("listItem", {}, [para("b")])]);
    expect(await printed(doc([list]))).toBe("7.a8.b");
  });

  it("aligns columns and makes the header bold", async () => {
    const table = node("table", { align: ["left", "right"], headerRowCount: 1 }, [row(cell("Name"), cell("Sum")), row(cell("a"), cell("1")), row(cell("b"), cell("200"))]);
    const items = (await readPdf((await render(doc([table]))).bytes))[0]!.items;
    const find = (t: string) => items.find((i) => i.text === t)!;
    expect(find("1").x).toBeGreaterThan(find("200").x);
    expect(find("Name").font).not.toBe(find("a").font);
  });

  it("places merged cells, and survives spans that make no sense", async () => {
    const merged = node("table", {}, [row(cell("a", { rowSpan: 2 }), cell("b")), row(cell("c"), cell("d")), row(cell("e", { colSpan: 999, rowSpan: 50 }))]);
    const d = doc([merged]);
    expect((await printed(d)).split("").sort().join("")).toBe("abcde");
    expect(await messages(d)).toEqual([expect.stringContaining("MF-RENDER-0011")]);
    expect((await at(d, "c")).x).toBe((await at(d, "b")).x);
  });

  it("labels an alert", async () => {
    expect(await printed(doc([node("admonition", { kind: "warning" }, [para("hot")])]))).toBe("Warninghot");
    expect(await printed(doc([node("admonition", { kind: "note", title: "Read me" }, [para("hot")])]))).toBe("Readmehot");
  });

  it("lists the headings asked for, without their footnotes", async () => {
    const d = doc([node("tableOfContents", { maxLevel: 2 }), node("heading", { depth: 1 }, [text("One"), node("footnoteReference", { identifier: "n" })]), heading(2, "Two"), heading(3, "Three"), node("footnoteDefinition", { identifier: "n" }, [para("note")])]);
    const out = await printed(d);
    expect(out).toMatch(/^ContentsOne[.\s]*1Two[.\s]*1One1TwoThree1note$/);
    expect((await readPdf((await render(d)).bytes))[0]!.links.length).toBeGreaterThanOrEqual(2);
  });

  it("prints front matter as a title block, once, and only for front matter", async () => {
    const metadata = { title: "Report", authors: ["Ann", "Bo"], created: "2026-03-01T00:00:00Z", custom: { subtitle: "Sub" } };
    const front = node("yaml", { value: "" });
    expect(await printed(doc([front, para("x")], { metadata }))).toBe("ReportSubAnn,Bo2026-03-01x");
    expect(await printed(doc([front, heading(1, "Report")], { metadata }))).toBe("SubAnn,Bo2026-03-01Report");
    expect(await printed(doc([para("x")], { metadata }))).toBe("x");
  });

  it("breaks the page where it can and says so where it cannot", async () => {
    const pageBreak = node("pageBreak");
    expect((await at(doc([para("a"), pageBreak, para("b")]), "b")).page).toBe(1);
    expect(await messages(doc([node("blockquote", {}, [para("a"), pageBreak, para("b")])]))).toEqual([expect.stringContaining("page break inside")]);
  });

  it("goes on past any depth of nesting", async () => {
    let deep: AnyNode = para("core");
    for (let i = 0; i < 60; i++) deep = i % 2 ? node("blockquote", {}, [para(`q${i}`), deep]) : node("list", { ordered: i % 4 === 0 }, [node("listItem", {}, [para(`l${i}`), deep])]);
    let marks: AnyNode = text("inner");
    for (let i = 0; i < 90; i++) marks = node(["emphasis", "strong", "underline"][i % 3]!, {}, [marks]);
    const d = doc([deep, para(marks)]);
    expect(await printed(d)).toMatch(/core.*inner/);
    expect(await messages(d)).toEqual([expect.stringContaining("MF-RENDER-0003")]);
  });
});

describe("what a PDF cannot show", () => {
  it("is reported, and its text and everything after it stay", async () => {
    const d = doc([para("head"), node("novelThing", {}, [para("inside"), node("novelThing", {}, [para("deep")])]), node("novelThing", {}, []), para("tail")]);
    expect(await printed(d)).toBe("headinsidedeeptail");
    expect(toTypst(d).lost.map((l) => l.type)).toEqual(["novelThing", "novelThing", "novelThing"]);
  });

  it("covers HTML no reader understood, but not comments or closing tags", async () => {
    const d = doc([node("html", { value: "<marquee>words</marquee>" }), node("html", { value: "<!-- secret -->" }), para("a", node("html", { value: "</b>" }), node("html", { value: "<br>" }), "b")]);
    expect(await printed(d)).toBe("wordsab");
    expect(await messages(d)).toHaveLength(1);
  });

  it("covers control characters", async () => {
    const d = doc([para("a\u001b[31mb\u0007"), node("code", { value: "\u0000c" })]);
    expect(await printed(d)).toBe("a[31mbc");
    expect(await messages(d)).toEqual([expect.stringContaining("MF-INPUT-0002")]);
  });

  it("stays quiet about an ordinary document", async () => {
    expect(await messages(doc([heading(1, "Title"), para("Text."), node("thematicBreak")]))).toEqual([]);
  });
});

it("gives the same bytes every time, without a date", async () => {
  const d = withPicture([heading(1, "T"), para(picture()), math("x")]);
  const [a, b] = [await render(d), await render(d)];
  expect(Buffer.from(a.bytes).equals(Buffer.from(b.bytes))).toBe(true);
  expect(Buffer.from(a.bytes).toString("latin1")).not.toMatch(/CreationDate|ModDate/);
});
