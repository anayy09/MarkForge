import { describe, expect, it } from "vitest";
import { inferAll } from "@markforge/infer";
import { validateDocument, type MarkForgeDocument } from "@markforge/ir";
import { parseDocx } from "../src/index.js";
import { buildDocx, DEFAULT_NUMBERING, DEFAULT_STYLES, p, type DocxParts } from "./helpers.js";
import { bodyOf } from "./outline.js";

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

/** Parses, infers, and insists the result is a valid document. */
function read(body: string, parts: Partial<DocxParts> = {}): { shape: string; document: MarkForgeDocument; codes: string[]; messages: string } {
  const { document, diagnostics } = parseDocx(buildDocx({ ...parts, body }), { path: "t.docx" });
  inferAll(document);
  expect(validateDocument(document).errors.slice(0, 3)).toEqual([]);
  const all = diagnostics.all();
  return { shape: bodyOf(document), document, codes: all.map((d) => d.code), messages: all.map((d) => d.message).join("\n") };
}

const r = (text: string, rPr = ""): string => `<w:r>${rPr ? `<w:rPr>${rPr}</w:rPr>` : ""}<w:t xml:space="preserve">${text}</w:t></w:r>`;
const para = (inner: string, pPr = ""): string => `<w:p>${pPr ? `<w:pPr>${pPr}</w:pPr>` : ""}${inner}</w:p>`;
const style = (id: string, name: string, extra = "", type = "paragraph"): string =>
  `<w:style w:type="${type}" w:styleId="${id}"><w:name w:val="${name}"/>${extra}</w:style>`;
const withStyles = (...more: string[]): string => DEFAULT_STYLES.replace("</w:styles>", `${more.join("")}</w:styles>`);
const relationships = (...items: [id: string, type: string, target: string, external?: boolean][]): string =>
  `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${items
    .map(([id, type, target, external]) => `<Relationship Id="${id}" Type="${REL}/${type}" Target="${target}"${external ? ' TargetMode="External"' : ""}/>`)
    .join("")}</Relationships>`;
const field = (instruction: string, result: string): string =>
  `<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> ${instruction} </w:instrText></w:r>` +
  `<w:r><w:fldChar w:fldCharType="separate"/></w:r>${result}<w:r><w:fldChar w:fldCharType="end"/></w:r>`;

describe("text", () => {
  // Shift+Enter: the run's text was read first and its breaks after, which glued the lines.
  it("keeps a line break where it is inside a run", () => {
    expect(read(`<w:p><w:r><w:t>Regards,</w:t><w:br/><w:t>Jane Doe</w:t></w:r></w:p>`).shape).toBe('p("Regards," br "Jane Doe")');
  });

  it("drops a line break that ends a paragraph", () => {
    expect(read(`<w:p><w:r><w:t>Regards,</w:t><w:br/></w:r></w:p>` + p("x")).shape).toBe('p("Regards,") p("x")');
  });

  it("moves spaces out of bold, however Word split the runs", () => {
    expect(read(para(r("bold ", "<w:b/>") + r("te", "<w:b/>") + r("xt ", "<w:b/>") + r("plain"))).shape).toBe('p(b("bold text") " plain")');
  });

  it("nests the shorter mark inside the longer one", () => {
    expect(read(para(r("a ", "<w:i/>") + r("b", "<w:b/><w:i/>") + r(" c", "<w:i/>"))).shape).toBe('p(i("a " b("b") " c"))');
  });

  it("reads bold and italic from the Strong and Emphasis styles", () => {
    const styles = withStyles(style("Strong", "Strong", "<w:rPr><w:b/></w:rPr>", "character"), style("Emphasis", "Emphasis", "<w:rPr><w:i/></w:rPr>", "character"));
    expect(read(para(r("a", '<w:rStyle w:val="Strong"/>') + r(" ") + r("b", '<w:rStyle w:val="Emphasis"/>')), { styles }).shape).toBe('p(b("a") " " i("b"))');
  });

  it("maps symbol fonts to ordinary characters and marks the ones it cannot", () => {
    const sym = (font: string, char: string): string => `<w:r><w:sym w:font="${font}" w:char="${char}"/></w:r>`;
    const out = read(para(sym("Wingdings", "F0FC") + sym("Symbol", "F061") + r("ü", '<w:rFonts w:ascii="Wingdings"/>') + sym("Wingdings 3", "F041")));
    expect(out.shape).toBe('p("✓α✓□")');
    expect(out.codes).toContain("MF-DOCX-0052");
  });

  it("leaves hidden text out and says so", () => {
    const out = read(para(r("seen") + r("secret", "<w:vanish/>")));
    expect(out.shape).toBe('p("seen")');
    expect(out.messages).toContain("hidden text");
  });

  it("joins a drop cap to its word", () => {
    expect(read(para(r("O", '<w:sz w:val="120"/>'), '<w:framePr w:dropCap="drop" w:lines="3"/>') + p("nce upon a time.")).shape).toBe('p("Once upon a time.")');
  });

  it("reads the words in custom XML and direction wrappers, however long", () => {
    const long = "word ".repeat(100).trim();
    expect(read(`<w:customXml w:element="x">${p(long)}</w:customXml>` + para(`<w:dir w:val="rtl">${r("&lt;b&gt;")}</w:dir>`)).shape).toBe(`p(${JSON.stringify(long)}) p("<b>")`);
  });
});

describe("tracked changes", () => {
  it("shows moved text once, at its new place", () => {
    const out = read(para(`<w:moveFrom w:id="1">${r("Moved.")}</w:moveFrom>`, "<w:rPr><w:moveFrom w:id=\"2\"/></w:rPr>") + p("Stay.") + para(`<w:moveTo w:id="3">${r("Moved.")}</w:moveTo>`));
    expect(out.shape).toBe('p("Stay.") p("Moved.")');
  });

  it("leaves no paragraph where one was deleted", () => {
    const out = read(para(`<w:del w:id="1" w:author="A"><w:r><w:delText>Gone.</w:delText></w:r></w:del>`, '<w:rPr><w:del w:id="2" w:author="A"/></w:rPr>') + p("Next."));
    expect(out.shape).toBe('p(deletion("Gone.") "Next.")');
  });

  it("leaves out a deleted table row", () => {
    const row = (t: string, pr = ""): string => `<w:tr>${pr}<w:tc>${p(t)}</w:tc><w:tc>${p("1")}</w:tc></w:tr>`;
    expect(read(`<w:tbl>${row("k")}${row("gone", '<w:trPr><w:del w:id="1"/></w:trPr>')}${row("kept")}</w:tbl>`).shape).not.toContain("gone");
  });
});

describe("code", () => {
  const styles = withStyles(style("SourceCode", "Source Code"));
  const line = (t: string, pre = ""): string => para(pre + (t === "" ? "" : r(t)), '<w:pStyle w:val="SourceCode"/>');

  it("keeps indentation, runs of spaces and blank lines", () => {
    expect(read(line("def f(x):") + line("    if  x:") + line("") + line("        return x"), { styles }).shape).toBe(
      'code("def f(x):\\n    if  x:\\n\\n        return x")',
    );
  });

  it("reads the language from the hidden bookmark, which also starts a new block", () => {
    const mark = (n: number, name: string): string => `<w:bookmarkStart w:id="${n}" w:name="_MF_code_${n}_${name}"/><w:bookmarkEnd w:id="${n}"/>`;
    expect(read(line("a", mark(1, "c_x2b_x2b")) + line("b") + line("c", mark(2, "sh")), { styles }).shape).toBe('code:c++("a\\nb") code:sh("c")');
  });

  it("recognises a typewriter face without any style, in a paragraph and in a sentence", () => {
    const mono = '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas"/>';
    expect(read(para(r("  npm i", mono)) + para(r("Run ") + r("npm_", mono) + r("run_x", mono) + r(" now"))).shape).toBe('code("  npm i") p("Run " `npm_run_x` " now")');
  });

  it("does not call a document typed in Courier code", () => {
    const courier = DEFAULT_STYLES.replace('<w:name w:val="Normal"/>', '<w:name w:val="Normal"/><w:rPr><w:rFonts w:ascii="Courier New"/></w:rPr>').replace('w:styleId="Normal"', 'w:default="1" w:styleId="Normal"');
    expect(read(p("Dear Sir,"), { styles: courier }).shape).toBe('p("Dear Sir,")');
  });
});

describe("lists", () => {
  const item = (t: string, numId = "1", ilvl = 0): string => p(t, { numId, ilvl });

  it("goes on counting after a picture, a table or a paragraph", () => {
    expect(read(item("a") + item("b") + p("between") + item("c")).shape).toBe('ol(li(p("a")) li(p("b"))) p("between") ol3(li(p("c")))');
  });

  it("does not split at a blank line", () => {
    expect(read(item("a") + "<w:p/>" + item("b")).shape).toBe('ol(li(p("a")) li(p("b")))');
  });

  it("nests List Bullet 2 under List Bullet by its indent", () => {
    const numbering = DEFAULT_NUMBERING.replace(
      '<w:num w:numId="1">',
      [18, 36].map((pt, i) => `<w:abstractNum w:abstractNumId="1${i}"><w:lvl w:ilvl="0"><w:numFmt w:val="bullet"/><w:lvlText w:val="o"/><w:pPr><w:ind w:left="${pt * 20}" w:hanging="360"/></w:pPr></w:lvl></w:abstractNum>`).join("") +
        '<w:num w:numId="10"><w:abstractNumId w:val="10"/></w:num><w:num w:numId="11"><w:abstractNumId w:val="11"/></w:num><w:num w:numId="1">',
    );
    const styles = withStyles(
      style("ListBullet", "List Bullet", '<w:pPr><w:numPr><w:numId w:val="10"/></w:numPr></w:pPr>'),
      style("ListBullet2", "List Bullet 2", '<w:pPr><w:numPr><w:numId w:val="11"/></w:numPr></w:pPr>'),
    );
    const b = (t: string, s: string): string => p(t, { style: s });
    expect(read(b("a", "ListBullet") + b("b", "ListBullet2") + b("c", "ListBullet"), { styles, numbering }).shape).toBe('ul(li(p("a") ul(li(p("b")))) li(p("c")))');
  });

  it("puts a paragraph that lines up with an item into the item", () => {
    expect(read(item("a") + para(r("more"), '<w:ind w:left="720"/>') + item("b") + p("out")).shape).toBe('ol(li(p("a") p("more")) li(p("b"))) p("out")');
  });

  it("reads checkboxes as task items", () => {
    const box = (v: number): string => `<w:sdt><w:sdtPr><w14:checkbox xmlns:w14="x"><w14:checked w14:val="${v}"/></w14:checkbox></w:sdtPr><w:sdtContent>${r("?")}</w:sdtContent></w:sdt>`;
    const task = (v: number, t: string): string => para(box(v) + r(` ${t}`), '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="2"/></w:numPr>');
    expect(read(task(0, "todo") + task(1, "done")).shape).toBe('ul([ ](p("todo")) [x](p("done")))');
  });

  it("does not take a check mark for a checkbox", () => {
    expect(read(item("\u2705 shipped", "2")).shape).toBe('ul(li(p("\u2705 shipped")))');
  });

  it("stops nesting at nine levels, whatever the file asks for", () => {
    const deep = Array.from({ length: 40 }, (_, i) => para(r("x"), `<w:numPr><w:ilvl w:val="0"/><w:numId w:val="2"/></w:numPr><w:ind w:left="${(i + 1) * 400}"/>`)).join("");
    const out = read(deep + item("y", "1", 1_000_000_000));
    expect(Math.max(...out.shape.split("li(").map((_, i, all) => (all.slice(0, i + 1).join("li(").match(/ul\(/g) ?? []).length))).toBe(9);
    expect(out.codes.filter((c) => c === "MF-RENDER-0003")).toHaveLength(2);
  });

  it("does not make a table as wide as a cell claims to be", () => {
    const out = read(`<w:tbl><w:tr><w:tc><w:tcPr><w:gridSpan w:val="1000000000"/></w:tcPr>${p("x")}</w:tc></w:tr></w:tbl>`);
    expect(JSON.stringify(out.document.body)).toContain('"colSpan":63');
    expect(out.codes).toContain("MF-RENDER-0011");
  });

  it("reads numbered headings as headings and keeps Word's number beside them", () => {
    const h = (t: string, s: string, ilvl: number): string => p(t, { style: s, numId: "4", ilvl });
    const numbering = DEFAULT_NUMBERING.replace("<w:num w:numId=\"1\">", '<w:abstractNum w:abstractNumId="4"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1"/></w:lvl><w:lvl w:ilvl="1"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1.%2"/></w:lvl></w:abstractNum><w:num w:numId="4"><w:abstractNumId w:val="4"/></w:num><w:num w:numId="1">');
    expect(read(h("Intro", "Heading1", 0) + p("x") + h("Scope", "Heading2", 1) + h("Next", "Heading1", 0), { numbering }).shape).toBe('h1[1]("Intro") p("x") h2[1.1]("Scope") h1[2]("Next")');
  });

  it("says once that lettered and legal numbers became ordinary ones", () => {
    const numbering = DEFAULT_NUMBERING.replace('<w:numFmt w:val="decimal"/>', '<w:numFmt w:val="upperRoman"/>');
    const out = read(item("a") + item("b"), { numbering });
    expect(out.shape).toBe('ol(li(p("a")) li(p("b")))');
    expect(out.codes.filter((c) => c === "MF-DOCX-0084")).toHaveLength(1);
    expect(out.messages).toContain('"I."');
  });
});

describe("quotes and alerts", () => {
  const styles = withStyles(
    style("BlockText", "Block Text", '<w:pPr><w:ind w:left="280"/></w:pPr>'),
    style("IntenseQuote", "Intense Quote"),
    style("CalloutWarning", "Callout Warning", '<w:pPr><w:ind w:left="280"/></w:pPr>'),
    style("TableSeparator", "Table Separator"),
    style("CalloutLabel", "Callout Label", "", "character"),
  );
  const q = (t: string, left?: number): string => para(r(t), `<w:pStyle w:val="BlockText"/>${left ? `<w:ind w:left="${left}"/>` : ""}`);

  it("nests a quote that stands further right", () => {
    expect(read(q("a") + q("b", 560) + q("c"), { styles }).shape).toBe('quote(p("a") quote(p("b")) p("c"))');
  });

  it("keeps two quotes apart when a separator stands between them", () => {
    expect(read(q("a") + para("", '<w:pStyle w:val="TableSeparator"/>') + q("b"), { styles }).shape).toBe('quote(p("a")) quote(p("b"))');
  });

  it("reads Intense Quote as a quote", () => {
    expect(read(p("a", { style: "IntenseQuote" }), { styles }).shape).toBe('quote(p("a"))');
  });

  it("reads a callout with its title and its list", () => {
    const c = (inner: string, more = ""): string => para(inner, `<w:pStyle w:val="CalloutWarning"/>${more}`);
    const label = r("Mind the gap", '<w:rStyle w:val="CalloutLabel"/>');
    const num = '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="2"/></w:numPr>';
    expect(read(c(label) + c(r("text")) + c(r("one"), num) + p("after"), { styles }).shape).toBe('warning<Mind the gap>(p("text") ul(li(p("one")))) p("after")');
  });
});

describe("tables", () => {
  const cell = (t: string, jc = "", bold = false): string => `<w:tc>${para(r(t, bold ? "<w:b/>" : ""), jc ? `<w:jc w:val="${jc}"/>` : "")}</w:tc>`;

  it("takes the first row as the header, without its bold", () => {
    expect(read(`<w:tbl><w:tr>${cell("Name", "", true)}${cell("Qty", "", true)}</w:tr><w:tr>${cell("Pear")}${cell("3")}</w:tr></w:tbl>`).shape).toBe(
      'table(tr(th("Name") th("Qty")) tr(td("Pear") td("3")))',
    );
  });

  it("believes Header Row in the table's design when its style draws one, even for a single row", () => {
    const table = (look: string): string => `<w:tbl><w:tblPr><w:tblStyle w:val="Grid4"/><w:tblLook w:firstRow="${look}"/></w:tblPr><w:tr>${cell("1")}</w:tr></w:tbl>`;
    const styles = withStyles(style("Grid4", "Grid Table 4", '<w:tblStylePr w:type="firstRow"><w:rPr><w:b/></w:rPr></w:tblStylePr>', "table"));
    expect(read(table("1"), { styles }).shape).toBe('table(tr(th("1")))');
    const off = read(table("0"), { styles });
    expect(off.shape).toBe('table(tr(td("1")))');
    expect((off.document.body.children[0] as unknown as { headerRowCount: unknown }).headerRowCount).toBe(0);
  });

  it("reads column alignment from the cells below the header", () => {
    const { document } = read(`<w:tbl><w:tr>${cell("A", "center")}${cell("B")}</w:tr><w:tr>${cell("x")}${cell("1", "right")}</w:tr></w:tbl>`);
    expect((document.body.children[0] as unknown as { align: unknown }).align).toEqual([null, "right"]);
  });
});

describe("text placed side by side", () => {
  const line = (...fields: string[]): string => fields.map((f) => r(f)).join("<w:r><w:tab/></w:r>");
  const stops = (...at: string[]): string => `<w:tabs>${at.map((s) => `<w:tab w:val="${s.split("@")[0]}" w:pos="${s.split("@")[1]}"/>`).join("")}</w:tabs>`;

  it("reads lines that share their tab stops as a table", () => {
    const tabs = stops("right@4000", "right@6000");
    const out = read(p("Budget") + para(line("Staff", "10", "9"), tabs) + para(line("Travel", "2", "3"), tabs) + p("End"));
    expect(out.shape).toBe('p("Budget") table(tr(td("Staff") td("10") td("9")) tr(td("Travel") td("2") td("3"))) p("End")');
    expect(JSON.stringify(out.document.body)).toContain('"align":[null,"right","right"]');
    expect(out.messages).toContain("2 lines set in columns with the Tab key");
  });

  it("counts the other lines with tabs, but not one after a typed marker", () => {
    const right = stops("right@9000");
    const out = read(para(line("Manager", "2019"), right) + para(line("Town", "UK"), right) + para(line("1.", "one")) + p("x"));
    expect(out.shape).toBe('p("Manager 2019") p("Town UK") p("1. one") p("x")');
    expect(out.messages).toContain("2 lines have tabs between words");
  });

  const layout = (border = ""): string =>
    `<w:tbl><w:tblPr>${border}</w:tblPr><w:tr><w:tc>${p("Skills", { style: "Heading2" })}${p("Maps")}</w:tc><w:tc>${p("Annie", { style: "Heading1" })}${p("one", { numId: "2" })}</w:tc></w:tr></w:tbl>`;
  it("takes apart a table without lines that only sets columns side by side", () => {
    const out = read(layout());
    expect(out.shape).toBe('h2("Skills") p("Maps") h1("Annie") ul(li(p("one")))');
    expect(out.messages).toContain("only placed text side by side");
    // "No Border" on a table that keeps the style it was inserted with.
    const styles = withStyles(style("TableGrid", "Table Grid", '<w:tblPr><w:tblBorders><w:top w:val="single"/></w:tblBorders></w:tblPr>', "table"));
    const styled = (edge: string): string => layout(`<w:tblStyle w:val="TableGrid"/><w:tblBorders><w:${edge} w:val="none"/></w:tblBorders>`);
    expect(read(styled("top"), { styles }).shape).toBe(out.shape);
    expect(read(styled("left"), { styles }).shape).toMatch(/^table/);
  });

  it("leaves a table alone when it has lines, more rows, or nothing but words", () => {
    expect(read(layout('<w:tblBorders><w:top w:val="single"/></w:tblBorders>')).shape).toMatch(/^table/);
    expect(read(`<w:tbl><w:tr><w:tc>${p("a")}</w:tc><w:tc>${p("b")}</w:tc></w:tr></w:tbl>`).shape).toMatch(/^table/);
  });
});

describe("links, notes and generated text", () => {
  it("keeps the fragment of a link and the address in a field", () => {
    const rels = relationships(["rId9", "hyperlink", "https://example.com/page", true]);
    const body = para(`<w:hyperlink r:id="rId9" w:anchor="part">${r("a")}</w:hyperlink>` + r(" ") + field('HYPERLINK "https://field.example.com" \\l "x"', r("b", "<w:u w:val=\"single\"/>")));
    expect(read(body, { rels }).shape).toBe('p(a<https://example.com/page#part>("a") " " a<https://field.example.com#x>("b"))');
  });

  it("points a bookmark link at the heading's own anchor and says when there is no heading", () => {
    const mark = (n: string): string => `<w:bookmarkStart w:id="1" w:name="${n}"/><w:bookmarkEnd w:id="1"/>`;
    const out = read(
      para(`<w:hyperlink w:anchor="_Ref1">${r("see")}</w:hyperlink>` + r(" ") + field("REF _Ref2 \\h", r("Figure 1"))) +
        para(mark("_Ref1") + r("Getting Started!"), '<w:pStyle w:val="Heading1"/>') + para(mark("_Ref2") + r("Body")),
    );
    expect(out.shape).toBe('p(a<#getting-started>("see") " Figure 1") h1("Getting Started!") p("Body")');
  });

  it("turns a table of contents into one node, whatever is in it", () => {
    const start = `<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText> TOC \\o "1-2" \\h </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>`;
    const out = read(para(start + r("Alpha\t1")) + p("Beta 2") + para(`<w:r><w:fldChar w:fldCharType="end"/></w:r>`) + p("Alpha", { style: "Heading1" }));
    expect(out.shape).toBe('tableOfContents h1("Alpha")');
    expect(out.document.body.children[0]).toMatchObject({ minLevel: 1, maxLevel: 2 });
  });

  it("numbers footnotes and endnotes together and reads links in them from their own part", () => {
    const ref = (kind: string): string => `<w:r><w:${kind}Reference w:id="1"/></w:r>`;
    const part = (root: string, kind: string, inner: string): string => `<w:${root} ${W} xmlns:r="${REL}"><w:${kind} w:id="1"><w:p>${inner}</w:p></w:${kind}></w:${root}>`;
    const out = read(para(r("a") + ref("endnote") + r(" b") + ref("footnote")), {
      rels: relationships(["rId1", "hyperlink", "https://wrong.example.com", true]),
      extra: {
        "word/footnotes.xml": part("footnotes", "footnote", `<w:hyperlink r:id="rId1">${r("foot")}</w:hyperlink>`),
        "word/_rels/footnotes.xml.rels": relationships(["rId1", "hyperlink", "https://right.example.com", true]),
        "word/endnotes.xml": part("endnotes", "endnote", r("end")),
      },
    });
    expect(out.shape).toBe('p("a" [^1] " b" [^2]) [^1]:(p("end")) [^2]:(p(a<https://right.example.com>("foot")))');
  });

  it("reads a note that only another note refers to", () => {
    const notes = `<w:footnotes ${W}><w:footnote w:id="1"><w:p>${r("See ")}<w:r><w:footnoteReference w:id="2"/></w:r></w:p></w:footnote><w:footnote w:id="2">${p("deep")}</w:footnote></w:footnotes>`;
    expect(read(para(`<w:r><w:footnoteReference w:id="1"/></w:r>`), { extra: { "word/footnotes.xml": notes } }).shape).toBe('p([^1]) [^1]:(p("See " [^2])) [^2]:(p("deep"))');
  });

  it("says page numbers were kept only when they are in the text", () => {
    const footer = { rels: relationships(["rId1", "footer", "footer1.xml"]), extra: { "word/footer1.xml": `<w:ftr ${W}><w:p>${field("PAGE", r("1"))}</w:p></w:ftr>` } };
    const section = `<w:sectPr><w:footerReference w:type="default" r:id="rId1"/></w:sectPr>`;
    expect(read(p("x") + section, footer).codes).not.toContain("MF-DOCX-0082");
    expect(read(para(field("PAGE", r("1"))) + section, footer).codes).toContain("MF-DOCX-0082");
  });

  it("reads a repeated citation back as the same note", () => {
    const body = para(`<w:bookmarkStart w:id="5" w:name="_n"/><w:r><w:footnoteReference w:id="1"/></w:r><w:bookmarkEnd w:id="5"/>` + r(" and ") + field("NOTEREF _n \\f \\h", r("1")));
    expect(read(body, { extra: { "word/footnotes.xml": `<w:footnotes ${W}><w:footnote w:id="1">${p("note")}</w:footnote></w:footnotes>` } }).shape).toBe('p([^1] " and " [^1]) [^1]:(p("note"))');
  });

  it("does not mistake a later note in the paragraph for the one cited again", () => {
    const body = para(`<w:bookmarkStart w:id="5" w:name="_n"/><w:r><w:footnoteReference w:id="1"/></w:r><w:bookmarkEnd w:id="5"/>` +
      `<w:r><w:footnoteReference w:id="2"/></w:r>` + field("NOTEREF _n \\f \\h", r("1")));
    const notes = `<w:footnotes ${W}><w:footnote w:id="1">${p("one")}</w:footnote><w:footnote w:id="2">${p("two")}</w:footnote></w:footnotes>`;
    expect(read(body, { extra: { "word/footnotes.xml": notes } }).shape).toBe('p([^1] [^2] [^1]) [^1]:(p("one")) [^2]:(p("two"))');
  });
});

describe("drawings", () => {
  const NS = 'xmlns:wp="wp" xmlns:a="a" xmlns:pic="pic" xmlns:wps="wps" xmlns:mc="mc" xmlns:v="v"';
  const pic = (kind: string, link = ""): string =>
    `<w:r><w:drawing ${NS}><wp:${kind}><wp:extent cx="952500" cy="476250"/><wp:docPr id="1" name="x" descr="A cat">${link}</wp:docPr>` +
    `<a:graphic><a:graphicData><pic:pic><pic:blipFill><a:blip r:embed="rId5"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:${kind}></w:drawing></w:r>`;
  const parts = (name = "a.png"): Partial<DocxParts> => ({
    rels: relationships(["rId5", "image", `media/${name}`], ["rId6", "hyperlink", "https://e.com", true]),
    extra: { [`word/media/${name}`]: new Uint8Array([1, 2, 3]) },
  });

  it("reads the size a picture is shown at, and the link on it", () => {
    const { shape, document } = read(para(pic("inline", '<a:hlinkClick r:id="rId6"/>')), parts());
    expect(shape).toBe("p(a<https://e.com>(img<A cat>))");
    expect(JSON.stringify(document.body)).toContain('"widthPx":100,"heightPx":50');
  });

  it("gives a floating picture a paragraph of its own", () => {
    expect(read(para(pic("anchor") + r("Text.")), parts()).shape).toBe('p("Text.") p(img<A cat>)');
  });

  it("binds a caption to the picture above it", () => {
    expect(read(para(pic("inline")) + p("Figure 1. A cat", { style: "Caption" }), { ...parts(), styles: withStyles(style("Caption", "caption")) }).shape).toBe('figure(p(img<A cat>) caption("Figure 1. A cat"))');
  });

  it("warns about a picture format nothing but Word can show", () => {
    expect(read(para(pic("inline")), parts("a.emf")).messages).toContain("EMF");
  });

  it("reads a text box once, from the modern half of its two copies", () => {
    const box = `<w:txbxContent>${p("Inside.")}</w:txbxContent>`;
    const body = para(`<w:r><mc:AlternateContent ${NS}><mc:Choice Requires="wps"><w:drawing><wp:anchor><a:graphic><wps:txbx>${box}</wps:txbx></a:graphic></wp:anchor></w:drawing></mc:Choice>` +
      `<mc:Fallback><w:pict><v:textbox>${box}</v:textbox></w:pict></mc:Fallback></mc:AlternateContent></w:r>` + r("Before."));
    expect(read(body).shape).toBe('p("Before.") textBox(p("Inside."))');
  });

  it("names a chart instead of leaving a marker in the text", () => {
    const out = read(p("a") + para(`<w:r><w:drawing ${NS}><wp:inline><a:graphic><c:chart xmlns:c="c" r:id="rId1"/></a:graphic></wp:inline></w:drawing></w:r>`) + p("b"));
    expect(out.shape).toBe('p("a") p("b")');
    expect(out.messages).toContain("A chart could not be converted");
  });
});

describe("breaks, titles and equations", () => {
  const M = 'xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"';
  const eq = `<m:oMath ${M}><m:r><m:t>x</m:t></m:r></m:oMath>`;

  it("splits a paragraph at a page break", () => {
    expect(read(`<w:p>${r("a")}<w:r><w:br w:type="page"/><w:t>b</w:t></w:r></w:p>`).shape).toBe('p("a") pageBreak p("b")');
  });

  it("makes the document title a level 1 heading and leaves the others where they are", () => {
    expect(read(p("My Report", { style: "Title" }) + p("One", { style: "Heading1" }), { styles: withStyles(style("Title", "Title")) }).shape).toBe('h1("My Report") h1("One")');
  });

  it("tells an equation on its own line from one in a sentence, and keeps a heading a heading", () => {
    expect(read(para(`<m:oMathPara ${M}>${eq}</m:oMathPara>`) + para(r("let ") + eq) + para(eq, '<w:pStyle w:val="Heading1"/>')).shape).toBe('$$x$ p("let " $x$) h1($x$)');
  });
});

describe("front matter kept by our writer", () => {
  const styles = withStyles(style("Title", "Title"), style("Author", "Author"));
  const coreProps =
    `<cp:coreProperties xmlns:cp="cp" xmlns:dc="dc"><dc:title>Q3: Results</dc:title><dc:creator>Ada; Grace</dc:creator></cp:coreProperties>`;
  const extra = {
    "docProps/custom.xml":
      `<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/custom-properties" xmlns:vt="vt"><property name="MarkForgeFrontMatter"><vt:lpwstr>title: "Q3: Results"\nauthor: [Ada, Grace]\ntags: [x]</vt:lpwstr></property></Properties>`,
  };

  it("comes back whole while the title block still says the same", () => {
    const { document } = read(p("Q3: Results", { style: "Title" }) + p("Ada, Grace", { style: "Author" }) + p("Body"), { styles, extra, coreProps });
    expect(document.body.children.map((n) => n.type)).toEqual(["yaml", "paragraph"]);
  });

  const title = (text: string): string => p(text, { style: "Title" });
  const author = p("Ada, Grace", { style: "Author" });
  it.each([
    ["edited", title("Q4: Results") + author, 'h1("Q4: Results") p("Ada, Grace") p("Body")'],
    // What is left is still in the front matter somewhere, which once counted as unchanged.
    ["shortened", title("Results") + author, 'h1("Results") p("Ada, Grace") p("Body")'],
    ["cut to its title", title("Q3: Results"), 'h1("Q3: Results") p("Body")'],
    ["deleted", "", 'p("Body")'],
  ])("gives way to the page when the title block was %s", (_, block, shape) => {
    const out = read(block + p("Body"), { styles, extra, coreProps });
    expect(out.shape).toBe(shape);
    expect(out.messages).toContain("The title block was changed or removed in Word");
  });
});

describe("what our own writer marks for the reader", () => {
  const styles = `<w:styles ${W}><w:style w:type="paragraph" w:styleId="BlockText"><w:name w:val="Block Text"/><w:pPr><w:ind w:left="280"/></w:pPr></w:style>` +
    `<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:pPr><w:outlineLvl w:val="1"/></w:pPr></w:style>` +
    `<w:style w:type="character" w:styleId="VerbatimChar"><w:name w:val="Verbatim Char"/><w:rPr><w:rFonts w:ascii="Consolas"/></w:rPr></w:style></w:styles>`;
  const bar = `<w:pBdr><w:left w:val="single" w:sz="24"/></w:pBdr><w:ind w:left="280"/>`;

  it("keeps a quotation that opens with a heading in one piece", () => {
    const body = `<w:p><w:pPr><w:pStyle w:val="Heading2"/>${bar}</w:pPr>${r("H")}</w:p><w:p><w:pPr><w:pStyle w:val="BlockText"/></w:pPr>${r("t")}</w:p>`;
    expect(read(body, { styles }).shape).toMatch(/^quote\(.*H.*t.*\)$/);
  });

  it("reads a paragraph of inline code as a sentence, not a listing", () => {
    const body = `<w:p><w:r><w:rPr><w:rStyle w:val="VerbatimChar"/></w:rPr><w:t>npm start</w:t></w:r></w:p>`;
    expect(read(body, { styles }).shape).toMatch(/^p\(/);
  });
});
