/** Markdown in and Markdown out through the pipeline entry points. */
import { describe, it, expect } from "vitest";
import { convert, formatMarkdownSync } from "../src/index.js";

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);
const toMarkdown = async (source: string, options: Partial<Parameters<typeof convert>[1]> = {}) => {
  const result = await convert(bytes(source), { from: "md", to: "md", path: "a.md", ...options });
  return { text: new TextDecoder().decode(result.bytes), codes: result.diagnostics.map((d) => d.code) };
};

const SOURCE = "# T\n<!-- kept -->\n\n* wrapped\n  line <kbd>K</kbd>\n\n\n[[Page]] \n";
const TIDIED = "# T\n<!-- kept -->\n\n* wrapped\n  line <kbd>K</kbd>\n\n[[Page]]\n";

describe("Markdown to Markdown", () => {
  it("is what fmt does when nothing else is asked for", async () => {
    expect(formatMarkdownSync(SOURCE)).toEqual({ markdown: TIDIED, changed: true, diagnostics: [] });
    expect(await toMarkdown(SOURCE)).toEqual({ text: TIDIED, codes: [] });
    expect((await toMarkdown(SOURCE, { markdown: { flavor: "gfm" } })).text).toBe(TIDIED);
  });

  it("applies a named style in place, and rewrites for another flavour", async () => {
    expect(formatMarkdownSync(SOURCE, { bullet: "-" }).markdown).toBe(TIDIED.replace("* w", "- w"));
    const commonmark = await toMarkdown("- [x] ~~a~~\n", { markdown: { flavor: "commonmark" } });
    expect(commonmark.text).toBe("- \u2611 <del>a</del>\n");
    expect(commonmark.codes).toContain("MF-RENDER-0004");
  });

  it("never writes the file anew for a setting that would lose part of it, and names the setting", () => {
    const own = "<!-- keep me -->\n\n<div>\n\nSee [a][r] and %%note%%.\n\n</div>\n\n[r]: http://x.org\n";
    for (const options of [{ flavor: "obsidian" }, { flavor: "commonmark" }, { listIndent: "tab" }, { tables: "html" }] as const) {
      const result = formatMarkdownSync(own, options);
      expect(result.markdown).toBe(own);
      expect(result.diagnostics[0]?.message).toContain(Object.keys(options)[0]);
    }
  });

  it("answers a request to explain", async () => {
    const result = await convert(bytes("# T\n"), { from: "md", to: "md", explain: true });
    expect(result.explanation).toBeTypeOf("string");
  });

  it("cleans an assistant's answer only when asked", async () => {
    const answer = "**Note:**text\n";
    expect((await toMarkdown(answer)).text).toBe(answer);
    expect((await toMarkdown(answer, { markdownInput: { cleanAssistantText: true } })).text).toBe("<strong>Note:</strong>text\n");
    const kept = "<!-- kept -->\n\n**A:**b\n";
    expect((await toMarkdown(kept, { markdownInput: { cleanAssistantText: true } })).text).toBe("<!-- kept -->\n\n<strong>A:</strong>b\n");
  });
});
