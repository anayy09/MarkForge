/** The compiler gets fonts and nothing else. */
import { describe, expect, it } from "vitest";
import { createNodeCompiler, createNodePdfRenderer, loadShippedFonts, SHIPPED_FONTS } from "../src/index.js";

describe("the Node compiler", () => {
  it("can read no file, even one that exists", async () => {
    const compile = await createNodeCompiler();
    expect(compile('#par("fine")').length).toBeGreaterThan(1000);
    for (const path of ["package.json", "/package.json", "LibertinusSerif-Regular.otf", "/LibertinusSerif-Regular.otf", "../LibertinusSerif-Regular.otf", "C:/Windows/win.ini", "/etc/hosts"]) {
      expect(() => compile(`#read(${JSON.stringify(path)}, encoding: none).len()`), path).toThrow();
    }
  });

  it("puts only shipped fonts in a file that uses all of them", async () => {
    const children = [
      { type: "paragraph", children: [{ type: "text", value: "text ☑ " }, { type: "inlineMath", value: "\\sum x" }, { type: "inlineCode", value: "code" }] },
    ];
    const document = { body: { type: "root", children }, metadata: {}, resources: {} };
    const { bytes, diagnostics } = await createNodePdfRenderer()(document as never);
    const names = [...Buffer.from(bytes).toString("latin1").matchAll(/\/BaseFont\s*\/[A-Z]{6}\+([A-Za-z]+)/g)].map((m) => m[1]);
    expect([...new Set(names)].sort()).toEqual(["DejaVuSansMono", "LibertinusMath", "LibertinusSerif"]);
    expect(diagnostics.lossy()).toEqual([]);
    expect(loadShippedFonts()).toHaveLength(SHIPPED_FONTS.length);
  });
});
