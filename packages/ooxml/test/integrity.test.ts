import { describe, expect, it } from "vitest";
import { OpcPackage, checkDocxIntegrity, relationshipsPartFor } from "../src/index.js";

const TYPES = (extra = ""): string =>
  `<Types xmlns="t"><Default Extension="rels" ContentType="r"/><Default Extension="xml" ContentType="x"/>` +
  `<Override PartName="/word/document.xml" ContentType="document.main+xml"/>${extra}</Types>`;
const RELS = (inner = ""): string => `<Relationships xmlns="r">${inner}</Relationships>`;
const DOC = (body: string, ns = ""): string =>
  `<w:document xmlns:w="w" xmlns:r="r" xmlns:wp="wp"${ns}><w:body>${body}</w:body></w:document>`;

function docx(body: string, extra: Record<string, string> = {}, types = TYPES()): Uint8Array {
  return OpcPackage.create({
    "[Content_Types].xml": types,
    "_rels/.rels": RELS('<Relationship Id="rId1" Type="d" Target="word/document.xml"/>'),
    "word/document.xml": DOC(body),
    "word/_rels/document.xml.rels": RELS(),
    ...extra,
  }).toBytes();
}

describe("checkDocxIntegrity", () => {
  it("accepts a sound package", () => {
    expect(checkDocxIntegrity(docx("<w:p/>"))).toEqual([]);
  });

  // Each of these is a file MarkForge once wrote and Word refused to open.
  it.each<[string, Uint8Array, RegExp]>([
    ["a link whose id the part does not declare", docx('<w:p><w:hyperlink r:id="rId9"/></w:p>'), /rId9/],
    ["a footnote cited twice", docx('<w:p><w:r><w:footnoteReference w:id="1"/><w:footnoteReference w:id="1"/></w:r></w:p>'), /referenced twice/],
    ["a cell that ends in a table", docx("<w:tbl><w:tr><w:tc><w:tbl><w:tr><w:tc><w:p/></w:tc></w:tr></w:tbl></w:tc></w:tr></w:tbl>"), /does not end in a paragraph/],
    ["a control character", docx("<w:p><w:r><w:t>\u001b[31m</w:t></w:r></w:p>"), /cannot hold/],
    ["an undeclared prefix", docx("<w:p><m:oMath/></w:p>"), /prefix m:/],
    ["one relationship id used twice", docx("<w:p/>", { "word/_rels/document.xml.rels": RELS('<Relationship Id="a" Type="t" Target="http://x" TargetMode="External"/><Relationship Id="a" Type="t" Target="http://y" TargetMode="External"/>') }), /twice/],
    ["a part with no content type of its own", docx("<w:p/>", { "word/numbering.xml": "<w:numbering xmlns:w='w'/>" }), /typed only by its extension/],
    ["a relationship to a part that is not there", docx("<w:p/>", { "word/_rels/document.xml.rels": RELS('<Relationship Id="a" Type="t" Target="styles.xml"/>') }), /not in the package/],
    ["a template content type", docx("<w:p/>", {}, TYPES().replace("document.main", "template.main")), /template content type/],
  ])("reports %s", (_name, bytes, message) => {
    expect(checkDocxIntegrity(bytes).join("\n")).toMatch(message);
  });

  it("names the relationship part beside any part", () => {
    expect(relationshipsPartFor("word/footnotes.xml")).toBe("word/_rels/footnotes.xml.rels");
    expect(relationshipsPartFor("a.xml")).toBe("_rels/a.xml.rels");
  });
});
