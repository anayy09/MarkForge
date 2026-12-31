import { describe, expect, it } from "vitest";
import { convertInBrowser } from "../src/index.js";

const PNG = Uint8Array.from(
  atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="),
  (c) => c.charCodeAt(0),
);
const bytes = (s: string) => new TextEncoder().encode(s);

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
