import { describe, expect, it } from "vitest";
import { parseMarkdown } from "@markforge/adapters-md";
import { OpcPackage } from "@markforge/ooxml";
import { renderDocx } from "../src/index.js";

/** The document's visible text, equations included. */
const written = (md: string): string => {
  const { document } = parseMarkdown(md);
  const xml = OpcPackage.open(renderDocx(document).bytes).text("word/document.xml")!;
  return [...xml.matchAll(/<[wm]:t(?: [^>]*)?>([^<]*)</g)].map((m) => m[1]).join("|");
};

describe("links to headings", () => {
  it("reach a heading whose emoji holds an invisible character the author did not type", () => {
    const { document } = parseMarkdown("[go](#-motion)\n\n## \u26A1\uFE0F Motion\n");
    expect(OpcPackage.open(renderDocx(document).bytes).text("word/document.xml")).toContain("<w:hyperlink w:anchor=");
  });
});

describe("equations that depend on one another", () => {
  it("numbers a labelled equation and uses the number where it is cited", () => {
    const text = written("$$\nE = mc^2 \\label{e}\n$$\n\nBy \\eqref{e}, and $x \\text{ from } \\eqref{e}$.\n");
    expect(text).toContain("By (1), and ");
    expect(text).not.toContain("eqref");
    expect(text).not.toContain("label");
  });

  it("lets a command defined in one equation be used in another, and prints nothing for the definition", () => {
    const text = written("$$\n\\newcommand{\\R}{\\mathbb{R}}\n$$\n\nLet $x \\in \\R$.\n");
    expect(text).toContain("R");
    expect(text).not.toContain("newcommand");
    expect(text).not.toContain("\\R");
  });
});
