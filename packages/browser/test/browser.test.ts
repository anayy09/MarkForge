import { readFileSync } from "node:fs";
import type { Diagnostic } from "@markforge/ir";
import { describe, expect, it } from "vitest";
import { convertInBrowser, finishInBrowser, parse } from "../src/index.js";

const PNG = Uint8Array.from(
  atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="),
  (c) => c.charCodeAt(0),
);
const bytes = (s: string) => new TextEncoder().encode(s);

it("finishes a document read elsewhere exactly as if it had read it here", async () => {
  for (const name of ["messy-combined", "messy-direct-formatting", "messy-manual-numbering"]) {
    const bytes = new Uint8Array(readFileSync(new URL(`../../../fixtures/docx/${name}.docx`, import.meta.url)));
    for (const to of ["md", "docx", "html"] as const) {
      const whole = await convertInBrowser(bytes, { path: `${name}.docx`, to });
      const read = await parse(bytes, "docx", `${name}.docx`);
      // What crosses the network is JSON.
      const sent = JSON.parse(JSON.stringify({ document: read.document, diagnostics: read.diagnostics.all() })) as { document: typeof read.document; diagnostics: Diagnostic[] };
      const half = await finishInBrowser(sent.document, sent.diagnostics, { path: `${name}.docx`, to });
      expect(Buffer.from(half.bytes).equals(Buffer.from(whole.bytes)), `${name} to ${to}`).toBe(true);
      expect(half.diagnostics).toEqual(whole.diagnostics);
    }
  }
});

describe("convertInBrowser", () => {
  it("asks the page for a picture and puts it in the Word file", async () => {
    const asked: string[] = [];
    const result = await convertInBrowser(bytes("![dot](img/dot.png)\n"), {
      from: "md",
      to: "docx",
      images: {
        resolve: async (url) => {
          asked.push(url);
          return PNG;
        },
      },
    });
    expect(asked).toEqual(["img/dot.png"]);
    expect(Object.values(result.document.resources ?? {})[0]?.mediaType).toBe("image/png");
  });

  it("says a picture is missing when the page has none", async () => {
    const result = await convertInBrowser(bytes("![dot](img/dot.png)\n"), { from: "md", to: "docx" });
    expect(result.diagnostics.map((d) => d.code)).toContain("MF-IMAGE-0001");
  });

  it("always has a list of files the output points at", async () => {
    const result = await convertInBrowser(bytes("# Hi\n"), { from: "md", to: "docx" });
    expect(result.assets).toEqual([]);
  });

  it("refuses a format it cannot read in words a user can follow", async () => {
    const refusal = await convertInBrowser(PNG, { from: "pdf" as "md" }).catch((e: Error) => e.message);
    expect(refusal).toMatch(/cannot be read inside a browser/);
    expect(refusal).not.toMatch(/ADR|node:/);
  });
});
