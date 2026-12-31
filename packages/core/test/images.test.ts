import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { attachImages, convert, inspectImage, parse } from "../src/index.js";
import { OpcPackage } from "@markforge/ooxml";

const enc = new TextEncoder();
const png = (): Uint8Array => new Uint8Array(readFileSync(new URL("../../../fixtures/edge-cases/pic.png", import.meta.url)));
const dataUrl = (): string => `data:image/png;base64,${Buffer.from(png()).toString("base64")}`;

describe("pictures named by an address", () => {
  it("embeds a data: picture in Word output with no help from the host", async () => {
    const r = await convert(enc.encode(`![chart](${dataUrl()})`), { from: "md", to: "docx", path: "a.md" });
    expect(OpcPackage.open(r.bytes).pathsUnder("word/media/")).toHaveLength(1);
    expect(r.diagnostics.filter((d) => d.lossy)).toEqual([]);
  });

  it("reads other addresses only through the host's resolver, once per address", async () => {
    const asked: string[] = [];
    const resolve = async (url: string) => { asked.push(url); return png(); };
    const r = await convert(enc.encode("![a](x.png) and ![b](x.png)"), { from: "md", to: "docx", path: "a.md", images: { resolve } });
    expect(asked).toEqual(["x.png"]);
    expect(OpcPackage.open(r.bytes).pathsUnder("word/media/")).toHaveLength(1);
  });

  it("says which picture is missing, and does not call a web picture a broken file", async () => {
    const r = await convert(enc.encode("![a](gone.png) ![b](https://example.com/x.png)"), { from: "md", to: "docx", path: "a.md" });
    const byCode = Object.fromEntries(r.diagnostics.map((d) => [d.code, d.message]));
    expect(byCode["MF-IMAGE-0001"]).toContain("gone.png");
    expect(byCode["MF-IMAGE-0002"]).toContain("was not downloaded");
  });

  it("does not let a resolver that throws stop the conversion", async () => {
    const { document } = await parse(enc.encode("![a](x.png)"), "md", "a.md");
    const bag = await attachImages(document, { resolve: async () => { throw new Error("disk is offline"); } });
    expect(bag.all().map((d) => d.message).join()).toContain("disk is offline");
  });

  it("gives the reason when a permitted download fails", async () => {
    const { document } = await parse(enc.encode("![a](https://example.com/x.png)"), "md", "a.md");
    const bag = await attachImages(document, { resolve: async () => { throw new Error("the server answered 404"); } });
    expect(bag.all().map((d) => d.message).join()).toContain("the server answered 404");
  });

  it("refuses bytes that are not a picture, whatever the address claims", async () => {
    const { document } = await parse(enc.encode("![a](x.png)"), "md", "a.md");
    const bag = await attachImages(document, { resolve: async () => enc.encode("MZ not a picture") });
    expect(bag.all().map((d) => d.code)).toEqual(["MF-IMAGE-0003"]);
  });

  it("leaves the address alone when the target can hold one", async () => {
    const r = await convert(enc.encode("![a](x.png)\n"), { from: "md", to: "md", path: "a.md" });
    expect(new TextDecoder().decode(r.bytes)).toBe("![a](x.png)\n");
    expect(r.diagnostics.filter((d) => d.code.startsWith("MF-IMAGE"))).toEqual([]);
  });
});

describe("inspectImage", () => {
  it("reads size from the header", () => {
    expect(inspectImage(png())).toEqual({ mediaType: "image/png", widthPx: 300, heightPx: 150 });
  });

  it("turns print resolution into a displayed size", () => {
    const b = png();
    const chunk = new Uint8Array(21);
    const v = new DataView(chunk.buffer);
    v.setUint32(0, 9);
    chunk.set(enc.encode("pHYs"), 4);
    v.setUint32(8, 11811); // 300 dots per inch, in dots per metre
    v.setUint32(12, 11811);
    chunk[16] = 1;
    const withDpi = new Uint8Array([...b.subarray(0, 33), ...chunk, ...b.subarray(33)]);
    expect(inspectImage(withDpi)).toEqual({ mediaType: "image/png", widthPx: 96, heightPx: 48 });
  });

  it("reads SVG units and falls back to the view box", () => {
    expect(inspectImage(enc.encode('<svg width="1in" height="48">'))).toMatchObject({ widthPx: 96, heightPx: 48 });
    expect(inspectImage(enc.encode('<?xml version="1.0"?><svg viewBox="0 0 20 10">'))).toMatchObject({ widthPx: 20, heightPx: 10 });
  });

  it("survives truncated files", () => {
    const b = png();
    for (let n = 0; n < 64; n += 1) expect(() => inspectImage(b.subarray(0, n))).not.toThrow();
    for (const head of [[0xff, 0xd8, 0xff, 0xe0], [0x47, 0x49, 0x46, 0x38], [0x52, 0x49, 0x46, 0x46]]) {
      for (let n = 0; n < 40; n += 1) expect(() => inspectImage(new Uint8Array([...head, ...new Array(n).fill(0xff)]))).not.toThrow();
    }
  });
});

describe("pictures read from Word", () => {
  it("states a width in Markdown only when it is not the picture's own", async () => {
    const trip = async (md: string) => {
      const word = await convert(enc.encode(md), { from: "md", to: "docx", path: "a.md", images: { resolve: async () => png() } });
      return new TextDecoder().decode((await convert(word.bytes, { from: "docx", to: "md", path: "a.docx" })).bytes).trim();
    };
    expect(await trip("![chart](x.png)")).toBe("![chart](a_media/image-1.png)");
    expect(await trip('<img src="x.png" alt="chart" width="100">')).toContain('width="100"');
  });
});

describe("what a page carries at its edges", () => {
  it("is left out with one notice, and only when there was something", async () => {
    const notice = async (header: string) => {
      const word = await convert(enc.encode("# A\n\ntext"), { from: "md", to: "docx", path: "a.md", docx: header === "" ? {} : { header } });
      const back = await convert(word.bytes, { from: "docx", to: "md", path: "a.docx" });
      return back.diagnostics.filter((d) => d.code === "MF-DOCX-0086").length;
    };
    expect(await notice("Quarterly report")).toBe(1);
    expect(await notice("")).toBe(0);
  });
});
