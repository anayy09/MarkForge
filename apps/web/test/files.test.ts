import { describe, expect, it } from "vitest";
import {
  INPUT_FORMATS, OUTPUT_FORMATS, WORD_DEFAULTS, defaultTarget, formatFromName, pageSizeForRegion,
  withExtension, wordOptions,
} from "@/lib/formats";
import { adviceFor, decodeText, problemWith, sortFiles } from "@/lib/intake";
import { findPicture, freeFolder } from "@/lib/pictures";
import { mergeKnown } from "@/lib/storage";
import { hashedName } from "../scripts/hashed-name.mjs";

const OLE = [0xd0, 0xcf, 0x11, 0xe0];
const utf16 = (s: string) => Array.from(s).flatMap((c) => [c.charCodeAt(0), 0]);

describe("opening a file", () => {
  it("offers Word for Markdown and Markdown for Word", () => {
    expect(defaultTarget("md")).toBe("docx");
    expect(defaultTarget("docx")).toBe("md");
    expect(INPUT_FORMATS).toContain("docx");
    expect(OUTPUT_FORMATS[0]).toBe("docx");
  });

  it("reads .txt as Markdown and is not fooled by odd names", () => {
    expect(formatFromName("a.TXT")).toBe("md");
    expect(formatFromName("v1.2/readme")).toBeUndefined();
    expect(formatFromName("x.constructor")).toBeUndefined();
    expect(withExtension("a.b/notes.v2.md", "docx")).toBe("a.b/notes.v2.docx");
  });

  it("separates documents from their pictures and leaves out archive noise", () => {
    const sorted = sortFiles(
      ["d/a.md", "d/i/p.PNG", "__MACOSX/d/._a.md", "d/.DS_Store", "d/~$a.docx", "x.zip", "y.bin"].map((path) => ({ path })),
    );
    expect(sorted.documents.map((f) => f.path)).toEqual(["d/a.md"]);
    expect(sorted.pictures.map((f) => f.path)).toEqual(["d/i/p.PNG"]);
    expect(sorted.zips.map((f) => f.path)).toEqual(["x.zip"]);
    expect(sorted.other.map((f) => f.path)).toEqual(["y.bin"]);
  });

  it("tells an old .doc, a password and a damaged file apart", () => {
    expect(adviceFor("cv.doc")).toMatch(/older Word format/);
    expect(problemWith("a.docx", "docx", Uint8Array.from([...OLE, ...utf16("EncryptedPackage")]))).toMatch(/password/);
    expect(problemWith("a.docx", "docx", Uint8Array.from(OLE))).toMatch(/older Word format/);
    expect(problemWith("a.docx", "docx", Uint8Array.from([1, 2, 3, 4]))).toMatch(/damaged/);
    expect(problemWith("a.docx", "docx", new Uint8Array())).toMatch(/empty/);
    expect(problemWith("a.docx", "docx", Uint8Array.from([0x50, 0x4b, 3, 4]))).toBeUndefined();
  });

  it("reads text saved by older Windows programs", () => {
    expect(decodeText(Uint8Array.from([0xff, 0xfe, ...utf16("hé")])).text).toBe("hé");
    const old = decodeText(Uint8Array.from([0x63, 0x61, 0x66, 0xe9]));
    expect(old.text).toBe("café");
    expect(old.notice).toBeDefined();
    expect(decodeText(new TextEncoder().encode("café")).notice).toBeUndefined();
  });
});

describe("finding a picture", () => {
  const pictures = ["doc/img/a b.png", "doc/other/c.png", "doc/more/c.png"].map((path) => ({ path }));

  it("reads the address relative to the document", () => {
    expect(findPicture(pictures, "doc/n.md", "img/a%20b.png")?.path).toBe("doc/img/a b.png");
    expect(findPicture(pictures, "doc/sub/n.md", "../img/A B.png?raw=1")?.path).toBe("doc/img/a b.png");
  });
  it("falls back to the file name only when one picture has it", () => {
    expect(findPicture(pictures, "n.md", "elsewhere/a b.png")?.path).toBe("doc/img/a b.png");
    expect(findPicture(pictures, "n.md", "elsewhere/c.png")).toBeUndefined();
  });
  it("gives each document of a batch a picture folder of its own", () => {
    expect(freeFolder("My-report_media", [])).toBe("My-report_media");
    expect(freeFolder("My-report_media", ["my-report_media", "my-report_media-2"])).toBe("My-report_media-3");
  });
  it("never answers for an address on the web", () => {
    expect(findPicture(pictures, "n.md", "https://x.example/a b.png")).toBeUndefined();
  });
});

describe("settings", () => {
  it("picks the paper of the region", () => {
    expect(pageSizeForRegion(["en-US"])).toBe("letter");
    expect(pageSizeForRegion(["en-GB"])).toBe("a4");
    expect(pageSizeForRegion(["not a tag", "de"])).toBe("a4");
  });
  it("leaves the user's own Word file in charge of what they did not change", () => {
    expect(wordOptions(WORD_DEFAULTS, "a4", true)).toEqual({});
    expect(wordOptions(WORD_DEFAULTS, "a4", false)).toEqual({ look: "report", page: { size: "a4" } });
  });
  it("ignores saved fields it does not know or that have the wrong type", () => {
    expect(mergeKnown({ a: 1, b: { c: "x" } }, { a: "2", b: { c: "y", d: 1 }, e: 5 })).toEqual({ a: 1, b: { c: "y" } });
  });
});

it("gives changed content a new address", () => {
  expect(hashedName("engine.js", "one")).toMatch(/^engine\.[0-9a-f]{12}\.js$/);
  expect(hashedName("engine.js", "one")).not.toBe(hashedName("engine.js", "two"));
});
