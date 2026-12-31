import { zipSync, strToU8 } from "fflate";
import { describe, expect, it } from "vitest";
import { OpcPackage } from "../src/package.js";
import { parseStyles, resolveStyle } from "../src/cascade.js";
import { decodeEntities, parseXml } from "../src/xml.js";

const open = (bytes: Uint8Array) => (): unknown => OpcPackage.open(bytes);
const utf16 = (s: string): number[] => [...s].flatMap((c) => [c.charCodeAt(0), 0]);
const compound = (stream: string): Uint8Array => new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, ...new Array<number>(600).fill(0), ...utf16(stream)]);

describe("files that are not a readable package", () => {
  it.each([
    ["empty", new Uint8Array(), /empty \(0 bytes\)/],
    ["password protected", compound("EncryptedPackage"), /protected with a password/],
    ["an old .doc", compound("WordDocument"), /old Word file \(\.doc\).*Save As/],
    ["RTF under another name", strToU8("{\\rtf1 hello}"), /Rich Text/],
    ["plain text", strToU8("hello"), /not a readable Word, Excel or PowerPoint file/],
    ["cut short", zipSync({ "word/document.xml": strToU8("<w:document/>".repeat(50)) }).slice(0, 80), /damaged or incomplete/],
  ])("says what is wrong with one that is %s", (_, bytes, message) => {
    expect(open(bytes)).toThrow(message);
  });

  it("names the part that is not valid XML", () => {
    const pkg = OpcPackage.open(zipSync({ "word/document.xml": strToU8("<w:p>") }));
    expect(() => pkg.xml("word/document.xml")).toThrow(/damaged: its part word\/document\.xml/);
  });
});

describe("limits", () => {
  it("refuses a part that expands out of proportion", () => {
    expect(open(zipSync({ "word/document.xml": new Uint8Array(40 * 1024 * 1024) }))).toThrow(/expands far more/);
  });

  it("refuses an absurd number of parts", () => {
    const parts: Record<string, Uint8Array> = {};
    for (let i = 0; i <= 10_000; i += 1) parts[`p${i}`] = new Uint8Array();
    expect(open(zipSync(parts, { level: 0 }))).toThrow(/more than 10000 parts/);
  });

  it("refuses markup nested past any real document", () => {
    expect(() => parseXml("<a>".repeat(600))).toThrow(/more than 512 levels/);
    expect(() => parseXml("<a><b/><c></c></a>".replace("<b/>", "<b/>".repeat(2000)))).not.toThrow();
  });
});

describe("a package that is only read in part", () => {
  it("unpacks on demand and writes every part back", () => {
    const parts = { "a.xml": strToU8("<a/>"), "b/c.bin": new Uint8Array([1, 2, 3]) };
    const pkg = OpcPackage.open(zipSync(parts));
    expect(pkg.paths()).toEqual(["a.xml", "b/c.bin"]);
    expect(pkg.bytes("nope")).toBeUndefined();
    const again = OpcPackage.open(pkg.toBytes());
    expect([...again.bytes("b/c.bin")!]).toEqual([1, 2, 3]);
    expect(again.text("a.xml")).toBe("<a/>");
  });

  it("is not fooled by names every object has", () => {
    expect(OpcPackage.create({ x: "1" }).has("constructor")).toBe(false);
    expect(decodeEntities("&constructor;")).toBe("&constructor;");
    const styles = parseStyles(parseXml('<w:styles><w:style w:type="paragraph" w:styleId="__proto__"><w:name w:val="Odd"/></w:style></w:styles>'));
    const cascade = { styles, docDefaults: {}, theme: {}, numbering: {} };
    expect(resolveStyle(cascade, { styleId: "__proto__" }).evidence.sourceStyleName).toBe("Odd");
    expect(resolveStyle(cascade, { styleId: "constructor" }).brokenChain).toBe(true);
  });
});
