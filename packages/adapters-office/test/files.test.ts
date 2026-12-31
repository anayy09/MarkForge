/** Files made by Excel and PowerPoint themselves, and files made to break the reader. */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { selectType, textContent, validateDocument, type AnyNode, type MarkForgeDocument } from "@markforge/ir";
import { OpcPackage } from "@markforge/ooxml";
import { renderMarkdown } from "@markforge/render-md";
import { parsePptx, parseXlsx } from "../src/index.js";

const file = (name: string): Uint8Array => new Uint8Array(readFileSync(new URL(`../../../fixtures/office/${name}`, import.meta.url)));
const expected = (name: string): string => readFileSync(new URL(`../../../fixtures/office/${name}`, import.meta.url), "utf8");

/** Escapes, padding and bullet characters are the Markdown writer's business, not this reader's. */
const loose = (md: string): string =>
  md.replace(/\r\n/g, "\n").replace(/\\(?=[^\sA-Za-z0-9])/g, "").replace(/^(\s*)[*+-] /gm, "$1- ").replace(/-{2,}/g, "-").replace(/ {2,}/g, " ")
    .split("\n").map((l) => l.trimEnd()).filter((l) => l !== "").join("\n");

const messages = (doc: MarkForgeDocument): string => doc.diagnostics.map((d) => `${d.code} ${d.message}`).join("\n");
const sheet = (doc: MarkForgeDocument, name: string): AnyNode => selectType(doc.body as unknown as AnyNode, "sheet").find((s) => s["name"] === name)!;
const grid = (table: AnyNode): string[][] => table.children!.map((r) => r.children!.map((c) => textContent(c).replace(/\n+/g, " / ")));

describe("a workbook saved by Excel", () => {
  const { document } = parseXlsx(file("workbook.xlsx"));

  it("is valid and shows what Excel shows", () => {
    expect(validateDocument(document).errors.slice(0, 3)).toEqual([]);
    const { markdown } = renderMarkdown(document);
    // Merged cells have their own test below: how Markdown writes them is not decided here.
    expect(loose(markdown.replace(/## Layout[\s\S]*?(?=## Empty)/, ""))).toBe(loose(expected("workbook.expected.md")));
    expect(document.metadata.title).toBe("Sales workbook");
  });

  it("leaves hidden sheets, rows and columns out and says how many", () => {
    expect(textContent(document.body as unknown as AnyNode)).not.toMatch(/secret|hidden (?:row|column)/);
    expect(messages(document)).toMatch(/hidden in Excel: 1 sheet \(Secret plans\), 1 row, 1 column\./);
  });

  it("fits merged ranges to what is visible and closes the gap before a stray cell", () => {
    const [table] = selectType(sheet(document, "Layout"), "table");
    expect(grid(table!)).toEqual([["Quarterly", "", ""], ["a", "c", "", ""], ["tall", "1", "", ""], ["2", "", ""], ["", "", "", ""], ["", "", "", "far"]]);
    expect(table!.children![0]!.children![0]!["colSpan"]).toBe(2);
    expect(table!.children![2]!.children![0]!["rowSpan"]).toBe(2);
  });

  it("knows a heading row from an Excel table and from bold, and aligns numbers", () => {
    for (const name of ["List", "Sales"]) expect(selectType(sheet(document, name), "table")[0]!["headerRowCount"]).toBe(1);
    expect(selectType(sheet(document, "Sales"), "table")[0]!["align"]).toEqual([null, "right", "right", "right", "right", "right", null]);
  });

  it("writes no table for an empty sheet", () => {
    expect(selectType(sheet(document, "Empty"), "table")).toHaveLength(0);
  });

  it("counts dates from 1904 when the workbook does", () => {
    expect(textContent(parseXlsx(file("dates-1904.xlsx")).document.body as unknown as AnyNode)).toContain("2026-12-25");
  });
});

describe("a deck saved by PowerPoint", () => {
  const { document } = parsePptx(file("deck.pptx"));

  it("is valid and reads as its author wrote it", () => {
    expect(validateDocument(document).errors.slice(0, 3)).toEqual([]);
    const outline = selectType(document.body as unknown as AnyNode, "slide").map((s) => s.children!.map((c) => `${c.type}: ${textContent(c).replace(/\n+/g, " / ")}`));
    expect(outline).toEqual([
      ["heading: Roadmap 2027", "paragraph: Product team"],
      ["heading: Written last, shown second", "list: H2O and x2"],
      ["heading: Goals", "list: Ship the app / Fix lists / Nested point / Deeper point / Test in Word"],
      ["heading: Numbers", "table: Quarter / Plan / Actual / Q1 / Q2 / 10 / 12 / 20 / 19 / Total / 30", "admonition: Explain the second quarter. / Then take questions."],
      ["thematicBreak: ", "paragraph: A loose text box", "paragraph: Box in a shape", "paragraph: ", "list: Step three / Step four", "paragraph: Grouped left", "paragraph: Grouped right"],
      ["heading: Two columns", "list: Left A / Left B", "list: Right A / Right B"],
    ]);
  });

  it("nests bullets, numbers from where the slide does, and keeps links", () => {
    const goals = selectType(document.body as unknown as AnyNode, "slide")[2]!;
    const depth = (list: AnyNode): number => 1 + Math.max(0, ...list.children!.flatMap((i) => i.children!.filter((c) => c.type === "list").map(depth)));
    expect(goals.children!.filter((c) => c.type === "list").map(depth)).toEqual([3]);
    const numbered = selectType(document.body as unknown as AnyNode, "list").find((l) => l["ordered"] === true)!;
    expect(numbered["start"]).toBe(3);
    expect(selectType(numbered, "link")[0]!["url"]).toBe("https://example.com/four");
  });

  it("reads a table as text, with its merges and alignment", () => {
    const [table] = selectType(document.body as unknown as AnyNode, "table");
    expect(selectType(table!, "list")).toHaveLength(0);
    expect(table!["headerRowCount"]).toBe(1);
    expect(table!["align"]).toEqual([null, "right", "right"]);
    expect(table!.children!.map((r) => r.children!.map((c) => [c["rowSpan"], c["colSpan"]]))).toEqual([[[1, 1], [1, 1], [1, 1]], [[2, 1], [1, 1], [1, 1]], [[1, 1], [1, 1]], [[1, 1], [1, 2]]]);
  });

  it("carries pictures with their bytes, size and description", () => {
    const [image] = selectType(document.body as unknown as AnyNode, "image");
    expect(image).toMatchObject({ alt: "Two coloured halves" });
    expect(image!["widthPx"]).toBeGreaterThan(10);
    const resource = document.resources[image!["resourceId"] as string]!;
    expect(resource.mediaType).toBe("image/png");
    expect(resource.data).toMatch(/^iVBOR/);
  });

  it("says that a hidden slide was left out", () => {
    expect(textContent(document.body as unknown as AnyNode)).not.toContain("Not shown");
    expect(messages(document)).toContain("Left out 1 slide hidden in PowerPoint (7)");
  });
});

// --- Files written by hand ---------------------------------------------------------------------------

const MAIN = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
function book(sheetXml: string, extra: Record<string, string> = {}): Uint8Array {
  return OpcPackage.create({
    "[Content_Types].xml": '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>',
    "xl/workbook.xml": `<workbook ${MAIN}><sheets><sheet name="constructor" sheetId="1"/></sheets></workbook>`,
    "xl/worksheets/sheet1.xml": `<worksheet ${MAIN}>${sheetXml}</worksheet>`,
    ...extra,
  }).toBytes();
}

describe("a workbook made to do harm, or made badly", () => {
  it("does not grow with the distance between cells or the size of a merge", () => {
    const started = performance.now();
    const { document } = parseXlsx(book(
      '<sheetData><row r="1"><c r="A1"><v>1</v></c><c r="XFD1"><v>2</v></c></row><row r="1048576"><c r="A1048576"><v>3</v></c></row></sheetData>' +
      '<mergeCells><mergeCell ref="A1:XFC1048575"/><mergeCell ref="B2:XFD1048576"/></mergeCells>',
    ));
    expect(performance.now() - started).toBeLessThan(5000);
    expect(selectType(document.body as unknown as AnyNode, "tableCell").length).toBeLessThan(12);
    expect(validateDocument(document).valid).toBe(true);
  });

  it("caps the cells of one sheet and says so", () => {
    const wide = "<c><v>1</v></c>".repeat(1000);
    const { document } = parseXlsx(book(`<sheetData><row>${wide}</row>${"<row><c><v>1</v></c></row>".repeat(700)}</sheetData>`));
    expect(selectType(document.body as unknown as AnyNode, "tableRow")).toHaveLength(100);
    expect(messages(document)).toContain("MF-OFFICE-0002");
  });

  it("shows a formula that was never calculated instead of an empty cell", () => {
    const { document } = parseXlsx(book('<sheetData><row r="1"><c r="A1"><f>SUM(B1:B2)</f></c><c r="B1"><v>1</v></c></row></sheetData>'));
    expect(textContent(document.body as unknown as AnyNode)).toContain("=SUM(B1:B2)");
    expect(messages(document)).toContain("no saved result");
  });

  it("ignores references that are damaged", () => {
    const { document } = parseXlsx(book('<cols><col min="x" max="99999999" hidden="1"/></cols><sheetData><row r="-4"><c r="ZZZZ9" s="77" t="s"><v>99</v></c><c r="__proto__" t="n"><v>5</v></c></row></sheetData><mergeCells><mergeCell ref="??"/></mergeCells>'));
    expect(grid(selectType(document.body as unknown as AnyNode, "table")[0]!)).toEqual([["5"]]);
  });
});

describe("SmartArt on a slide", () => {
  it("becomes the nested list its author typed", () => {
    const rel = (id: string, kind: string, target: string): string => `<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${kind}" Target="${target}"/>`;
    const point = (id: string, text: string, type = ""): string => `<dgm:pt modelId="${id}"${type}><dgm:t><a:p>${text ? `<a:r><a:t>${text}</a:t></a:r>` : ""}</a:p></dgm:t></dgm:pt>`;
    const link = (from: string, to: string, order: number): string => `<dgm:cxn modelId="${from}${to}" srcId="${from}" destId="${to}" srcOrd="${order}"/>`;
    const { document } = parsePptx(OpcPackage.create({
      "ppt/slides/slide1.xml": '<p:sld xmlns:p="p" xmlns:a="a" xmlns:r="r" xmlns:dgm="d"><p:cSld><p:spTree><p:graphicFrame><a:graphic><a:graphicData><dgm:relIds r:dm="rId1"/></a:graphicData></a:graphic></p:graphicFrame></p:spTree></p:cSld></p:sld>',
      "ppt/slides/_rels/slide1.xml.rels": `<Relationships>${rel("rId1", "diagramData", "../diagrams/data1.xml")}</Relationships>`,
      // The build step points back at the root: a loop no program writes and none should follow.
      "ppt/diagrams/data1.xml": `<dgm:dataModel xmlns:dgm="d" xmlns:a="a"><dgm:ptLst>${point("0", "", ' type="doc"')}${point("1", "Plan")}${point("2", "Build")}${point("3", "Test it")}${point("4", "", ' type="parTrans"')}</dgm:ptLst><dgm:cxnLst>${link("0", "2", 1)}${link("0", "1", 0)}${link("2", "3", 0)}${link("3", "2", 0)}</dgm:cxnLst></dgm:dataModel>`,
    }).toBytes());
    const [list] = selectType(document.body as unknown as AnyNode, "list");
    expect(list!.children!.map((i) => i.children!.map((c) => c.type))).toEqual([["paragraph"], ["paragraph", "list"]]);
    expect(textContent(list!)).toBe("Plan\n\nBuild\n\nTest it");
    expect(messages(document)).toContain("SmartArt on slide 1 became a plain list");
  });
});
