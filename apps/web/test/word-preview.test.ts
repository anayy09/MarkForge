/** How a Word file is prepared for the preview: tables, numbers, equations, colours, and files that mean harm. */
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { PAPER, contrast, luminance, painter } from "@/lib/word-preview-colour";
import { Look } from "@/lib/word-preview-css";
import { mathml, styledLetter } from "@/lib/word-preview-math";
import { Lists, formatNumber, plainSymbol } from "@/lib/word-preview-numbers";
import { Rules, Source, type Note } from "@/lib/word-preview-source";
import { cellLines, readLook, rolesAt, type Shape } from "@/lib/word-preview-table";

// The page has a parser of its own. Here the one that `mammoth` brings stands in for it.
const fromMammoth = createRequire(createRequire(import.meta.url).resolve("mammoth"));
const { DOMParser, XMLSerializer } = fromMammoth("@xmldom/xmldom") as {
  DOMParser: new () => { parseFromString(xml: string, type: string): Document };
  XMLSerializer: new () => { serializeToString(node: Node): string };
};

const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const NAMES = `xmlns:w="${W}" xmlns:m="urn:m" xmlns:r="urn:r" xmlns:w14="urn:w14"`;
const parse = (xml: string): Document => new DOMParser().parseFromString(xml, "text/xml");
const element = (xml: string): Element => parse(xml.replace(/^<([\w:]+)/, `<$1 ${NAMES}`)).documentElement;
const xmlOf = (node: Node): string => new XMLSerializer().serializeToString(node);
const escaped = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function prepare(body: string, parts: { styles?: string; numbering?: string } = {}, paper: "white" | "dark" = "white") {
  const wrapped = (name: string, xml: string | undefined): Document | undefined => (xml === undefined ? undefined : parse(`<w:${name} ${NAMES}>${xml}</w:${name}>`));
  const notes = new Map<string, Note>();
  const rules = new Rules();
  const look = new Look({ styles: wrapped("styles", parts.styles) }, painter(paper));
  const source = new Source({ look, lists: new Lists(wrapped("numbering", parts.numbering)), rules, notes, out: parse("<html/>"), compatibility: 15 });
  const doc = parse(`<w:document ${NAMES}><w:body>${body}</w:body></w:document>`);
  source.body(doc, new Map());
  return { doc, notes, css: rules.text(), text: doc.documentElement.textContent ?? "", classes: [...notes.values()].map((n) => n.className) };
}

const shape = (look: string, rows: number, columns: number): Shape =>
  ({ look: readLook(element(`<w:tblLook w:val="${look}"/>`)), rows, columns, rowBand: 1, columnBand: 1 });

describe("the parts of a table style", () => {
  it("reads both ways of writing the options", () => {
    expect(readLook(element('<w:tblLook w:val="04A0"/>'))).toEqual(
      readLook(element('<w:tblLook w:firstRow="1" w:lastRow="0" w:firstColumn="1" w:lastColumn="0" w:noHBand="0" w:noVBand="1"/>')));
  });
  it("gives the heading, the first column and the bands to the right cells", () => {
    const s = shape("04A0", 4, 3);
    expect(rolesAt(s, 0, 1)).toEqual(["firstRow"]);
    expect(rolesAt(s, 0, 0)).toEqual(["firstCol", "firstRow", "nwCell"]);
    // Bands are counted from below the heading.
    expect(rolesAt(s, 1, 1)).toEqual(["band1Horz"]);
    expect(rolesAt(s, 2, 1)).toEqual(["band2Horz"]);
  });
  it("gives nothing when every option is off", () => {
    expect(rolesAt(shape("0600", 3, 3), 0, 0)).toEqual([]);
  });
  it("draws outer lines round the table and inner lines within it", () => {
    const lines = element('<w:tblBorders><w:top w:val="single" w:sz="24"/><w:insideH w:val="dotted"/><w:insideV w:val="nil"/></w:tblBorders>');
    const found = cellLines(shape("0600", 2, 2), { row: 0, rowEnd: 0, column: 0, columnEnd: 0 }, [{ lines, role: undefined }]);
    expect([found.top?.localName, found.bottom?.localName, found.right?.localName, found.left]).toEqual(["top", "insideH", "insideV", undefined]);
  });
  it("puts the heading's shading and bold on its cells, and on no others", () => {
    const styles = '<w:style w:type="table" w:styleId="T"><w:tblStylePr w:type="firstRow"><w:rPr><w:b/></w:rPr><w:tcPr><w:shd w:val="clear" w:fill="DCE6F1"/></w:tcPr></w:tblStylePr></w:style>';
    const cell = "<w:tc><w:p><w:r><w:t>a</w:t></w:r></w:p></w:tc>";
    const { css, doc, notes } = prepare(`<w:tbl><w:tblPr><w:tblStyle w:val="T"/><w:tblLook w:val="0620"/></w:tblPr><w:tr>${cell}</w:tr><w:tr>${cell}</w:tr></w:tbl><w:p/>`, { styles });
    const classes = Array.from(doc.getElementsByTagName("w:tcPr"), (tcPr) => notes.get(tcPr.getElementsByTagName("w:lang")[0]!.getAttribute("w:val")!)!.className);
    const rule = (name: string): string => new RegExp(`\\.${name}\\{([^}]*)\\}`).exec(css)?.[1] ?? "";
    expect(rule(classes[0]!)).toContain("background-color:#dce6f1");
    expect(rule(classes[0]!)).toContain("font-weight:bold");
    expect(rule(classes[1]!)).not.toMatch(/background-color|bold/);
  });
});

const NUMBERING = `<w:abstractNum w:abstractNumId="1">
  <w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/><w:pPr><w:ind w:left="720" w:hanging="360"/></w:pPr></w:lvl>
  <w:lvl w:ilvl="1"><w:start w:val="1"/><w:numFmt w:val="lowerLetter"/><w:lvlText w:val="%1.%2"/></w:lvl></w:abstractNum>
  <w:abstractNum w:abstractNumId="2"><w:lvl w:ilvl="0"><w:numFmt w:val="none"/><w:lvlText w:val=""/><w:suff w:val="nothing"/></w:lvl></w:abstractNum>
  <w:num w:numId="1"><w:abstractNumId w:val="1"/></w:num><w:num w:numId="2"><w:abstractNumId w:val="2"/></w:num>
  <w:num w:numId="3"><w:abstractNumId w:val="1"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="1"/></w:lvlOverride></w:num>`;
const item = (id: number, level: number, inside: string): string =>
  `<w:p><w:pPr><w:numPr><w:ilvl w:val="${level}"/><w:numId w:val="${id}"/></w:numPr></w:pPr>${inside}</w:p>`;

describe("lists", () => {
  it("counts, starts deeper levels again, and starts over where the file says so", () => {
    const lists = new Lists(parse(`<w:numbering ${NAMES}>${NUMBERING}</w:numbering>`));
    const next = (id: string, level: number): string | undefined => lists.next(id, level)?.text;
    expect([next("1", 0), next("1", 1), next("1", 1), next("1", 0), next("1", 1), next("3", 0)]).toEqual(["1.", "1.a", "1.b", "2.", "2.a", "1."]);
  });
  it("writes numbers as Word does", () => {
    expect([formatNumber(28, "lowerLetter"), formatNumber(1994, "upperRoman"), formatNumber(12, "ordinal"), formatNumber(3, "decimalZero")]).toEqual(["bb", "MCMXCIV", "12th", "03"]);
    expect(plainSymbol(0xf0b7, "Symbol")).toBe("•");
    expect(plainSymbol(0x41, "Calibri")).toBeUndefined();
  });
  it("shows a task's checkbox and no bullet beside it", () => {
    const box = '<w:sdt><w:sdtPr><w14:checkbox/></w:sdtPr><w:sdtContent><w:r><w:t>☑</w:t></w:r></w:sdtContent></w:sdt><w:r><w:t>Read</w:t></w:r>';
    const { text, classes } = prepare(item(2, 0, box), { numbering: NUMBERING });
    expect(text).toBe("☑Read");
    expect(classes.join(" ")).not.toContain("label");
  });
  it("puts the number in the text, with the room the hanging indent gives it", () => {
    const { text, css } = prepare(item(1, 0, "<w:r><w:t>a</w:t></w:r>"), { numbering: NUMBERING });
    expect(text).toBe("1.a");
    expect(css).toMatch(/--il:36pt;--ti:-18pt/);
    expect(css).toMatch(/min-width:18pt/);
  });
});

const run = (text: string, properties = ""): string => `<m:r>${properties}<m:t>${text}</m:t></m:r>`;
const math = (inside: string, name = "oMath"): string => xmlOf(mathml(element(`<m:${name}>${inside}</m:${name}>`), parse("<html/>"))).replace(/ xmlns(:\w+)?="[^"]*"/g, "");

describe("equations", () => {
  it("nests scripts and fractions", () => {
    expect(math(`<m:sSup><m:e>${run("x")}</m:e><m:sup>${run("2")}</m:sup></m:sSup>`)).toContain("<msup><mi>x</mi><mn>2</mn></msup>");
    expect(math(`<m:f><m:num>${run("a")}</m:num><m:den>${run("b")}</m:den></m:f>`)).toContain("<mfrac><mi>a</mi><mi>b</mi></mfrac>");
  });
  it("keeps the letters of a name together", () => {
    expect(math(run("max", '<m:rPr><m:sty m:val="p"/></m:rPr>'))).toContain('<mi mathvariant="normal">max</mi>');
  });
  it("puts limits over and under a sum, and beside an integral", () => {
    const nary = (sign: string): string => math(`<m:nary><m:naryPr><m:chr m:val="${sign}"/></m:naryPr><m:sub>${run("i")}</m:sub><m:sup>${run("n")}</m:sup><m:e>${run("x")}</m:e></m:nary>`);
    expect(nary("∑")).toContain("<munderover>");
    expect(nary("∫")).toContain("<msubsup>");
  });
  it("centres an equation on its own line and moves its number to the side", () => {
    const made = math(`<m:oMath><m:eqArr><m:e>${run("E=m#(1)")}</m:e></m:eqArr></m:oMath>`, "oMathPara");
    expect(made).toMatch(/^<span class="eq"><math display="block"/);
    expect(made).toMatch(/<span class="no"><math.*\(.*1.*\).*<\/math><\/span>/);
    expect(made).not.toContain("#");
  });
  it("writes other alphabets with the letters Unicode has for them", () => {
    expect([styledLetter("R", "double-struck"), styledLetter("A", "script"), styledLetter("B", "bold")]).toEqual(["ℝ", "𝒜", "𝐁"]);
  });
});

describe("dark paper", () => {
  const paint = painter("dark");
  const steps = ["00", "33", "66", "99", "cc", "ff"];
  const colours = steps.flatMap((r) => steps.flatMap((g) => steps.map((b) => `#${r}${g}${b}`)));

  it("lets every text be read on every fill", () => {
    const lightest = colours.map((c) => paint(c, "fill")).sort((a, b) => luminance(b) - luminance(a))[0]!;
    const darkest = colours.map((c) => paint(c, "text")).sort((a, b) => luminance(a) - luminance(b))[0]!;
    expect(contrast(lightest, darkest)).toBeGreaterThanOrEqual(4.5);
  });
  it("keeps the page, its text and a blue heading recognisable", () => {
    expect(paint("#ffffff", "fill")).toBe(PAPER.dark.page);
    expect(contrast(paint("#000000", "text"), PAPER.dark.text)).toBeLessThan(1.05);
    const [r, g, b] = [1, 3, 5].map((i) => Number.parseInt(paint("#1f3864", "text").slice(i, i + 2), 16)) as [number, number, number];
    expect(b).toBeGreaterThan(g);
    expect(g).toBeGreaterThan(r);
  });
  it("keeps lines and pale fills apart from the page", () => {
    expect(contrast(paint("#000000", "line"), PAPER.dark.page)).toBeGreaterThan(2.5);
    expect(contrast(paint("#bfbfbf", "line"), PAPER.dark.page)).toBeGreaterThan(1.5);
    expect(paint("#f2f2f2", "fill")).not.toBe(PAPER.dark.page);
  });
  it("leaves white paper as the file has it", () => {
    expect(painter("white")("#4472C4", "fill")).toBe("#4472c4");
  });
});

describe("a file that means harm", () => {
  const bad = escaped('</style><script>alert(1)</script>";}*{background:url(https://evil.test)}');

  it("gets none of its own words into the CSS", () => {
    const { css, classes } = prepare(
      `<w:p><w:pPr><w:pStyle w:val="${bad}"/><w:shd w:fill="${bad}"/><w:pBdr><w:left w:val="${bad}" w:color="${bad}" w:sz="${bad}"/></w:pBdr><w:ind w:left="${bad}"/></w:pPr>` +
      `<w:r><w:rPr><w:rStyle w:val="${bad}"/><w:rFonts w:ascii="${bad}"/><w:color w:val="${bad}"/><w:sz w:val="${bad}"/><w:lang w:val="${bad}"/></w:rPr><w:t>x</w:t><w:sym w:font="${bad}" w:char="0041"/></w:r></w:p>`,
      { styles: `<w:style w:type="paragraph" w:styleId="${bad}"><w:rPr><w:rFonts w:ascii="${bad}"/></w:rPr></w:style>` });
    expect(css).not.toMatch(/<|url\(/);
    expect(css.split("\n").every((rule) => /^\.[sd]\d+\{[^{}]*\}$/.test(rule))).toBe(true);
    expect(classes.join(" ")).toMatch(/^[\w -]*$/);
  });
  it("cannot turn an equation into markup", () => {
    expect(math(run(bad) + `<m:acc><m:accPr><m:chr m:val="${bad}"/></m:accPr><m:e>${run("x")}</m:e></m:acc>`)).not.toContain("<script");
  });
  it("cannot exhaust the page by nesting or by numbers without end", () => {
    const deep = (open: string, close: string, n: number, inside: string): string => open.repeat(n) + inside + close.repeat(n);
    expect(math(deep("<m:sSup><m:e>", "</m:e></m:sSup>", 500, run("x")))).toContain("x");
    expect(() => prepare(deep("<w:tbl><w:tr><w:tc>", "</w:tc></w:tr></w:tbl>", 200, "<w:p/>"))).not.toThrow();
    expect(xmlOf(prepare('<w:tbl><w:tr><w:tc><w:tcPr><w:gridSpan w:val="999999999"/></w:tcPr><w:p/></w:tc></w:tr></w:tbl>').doc)).not.toContain("999999999");
  });
});
