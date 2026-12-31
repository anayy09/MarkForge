/** The three looks and the page: what is asked for reaches the paper, and no more than that. */
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { describe, expect, it } from "vitest";
import { renderPdf, type PdfDesign } from "../src/index.js";
import { compile, doc, fonts, node, para, readPdf, text } from "./helpers.js";

const sample = () =>
  doc([
    node("heading", { depth: 1, resolvedLevel: 1 }, [text("Harbour")]),
    para("Pier two needs paint."),
    node("heading", { depth: 2, resolvedLevel: 2 }, [text("Costs")]),
    node("blockquote", {}, [para("Quoted.")]),
    node("table", { headerRowCount: 1 }, ["Pier", "One"].map((t) => node("tableRow", {}, [node("tableCell", {}, [text(t)])]))),
  ]);
const make = async (design?: PdfDesign, d = sample()) => {
  const { bytes } = await renderPdf(d, { compile, fonts, ...(design ? { design } : {}) });
  const pdf = await getDocument({ data: bytes.slice(), verbosity: 0 }).promise;
  const { width, height } = (await pdf.getPage(1)).getViewport({ scale: 1 });
  await pdf.destroy();
  const [page] = await readPdf(bytes);
  return { bytes, size: [Math.round(width), Math.round(height)], lines: page!.items.map((i) => i.text).filter((t) => t.trim()), page: page! };
};

describe("the design of a PDF", () => {
  it("changes nothing when it says nothing", async () => {
    const plain = await make();
    expect((await make({})).bytes).toEqual(plain.bytes);
    expect((await make({ look: "report", page: { size: "a4" }, pageNumbers: true })).bytes).toEqual(plain.bytes);
  });

  it("sets the paper, its direction and the margins", async () => {
    expect((await make()).size).toEqual([595, 842]);
    expect((await make({ page: { size: "letter" } })).size).toEqual([612, 792]);
    const wide = await make({ page: { size: "letter", orientation: "landscape", marginMm: 12.7 } });
    expect(wide.size).toEqual([792, 612]);
    expect(Math.min(...wide.page.items.filter((i) => i.text.trim()).map((i) => i.x))).toBeCloseTo(36, 0);
  });

  it("keeps room for text whatever margin is asked for", async () => {
    for (const marginMm of [-5, 0, 500, Number.NaN]) expect((await make({ page: { marginMm } })).lines.join(" ")).toContain("Pier two");
  });

  it("prints a header and a footer as they were typed, and page numbers only when wanted", async () => {
    const odd = 'A "b" \\ #let x = $1$ [c]';
    const { lines } = await make({ header: odd, footer: "Draft" });
    expect(lines.join("")).toContain(odd);
    expect(lines.slice(-2)).toEqual(["Draft", "1"]);
    expect((await make({ pageNumbers: false })).lines).not.toContain("1");
    expect((await make({ footer: "Draft", pageNumbers: false })).lines.at(-1)).toBe("Draft");
  });

  it("puts the contents after the title and before the text", async () => {
    const { lines } = await make({ tableOfContents: true });
    expect(lines.slice(0, 2)).toEqual(["Harbour", "Contents"]);
    expect(lines.indexOf("Pier two needs paint.")).toBeGreaterThan(2);
    const titled = doc([node("yaml", { value: "title: Survey" }), ...(sample().body as unknown as { children: never[] }).children], { metadata: { title: "Survey" } } as never);
    expect((await make({ tableOfContents: true }, titled)).lines.slice(0, 2)).toEqual(["Survey", "Contents"]);
    expect((await make({ titleBlock: false }, titled)).lines[0]).toBe("Harbour");
  });

  it("draws every look, each its own way", async () => {
    const all = await Promise.all((["report", "academic", "minimal"] as const).map((look) => make({ look })));
    expect(new Set(all.map((a) => Buffer.from(a.bytes).toString("latin1"))).size).toBe(3);
    for (const { lines } of all) expect(lines.join(" ")).toMatch(/Harbour.*Pier two needs paint.*Costs.*Quoted.*Pier.*One/);
  });
});
