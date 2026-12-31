/** `fmt` tidies a file and changes nothing it says. */
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseMdast } from "@markforge/adapters-md";
import { formatMarkdown, type FormatOptions } from "../src/index.js";
import { fingerprint } from "../src/stringify.js";

const fmt = (source: string, options?: FormatOptions): string => formatMarkdown(source, options).markdown;
const REPO = fileURLToPath(new URL("../../..", import.meta.url));

describe("what fmt leaves alone", () => {
  // Each of these was rewritten or broken when fmt printed the parsed tree back out.
  it.each([
    ["wrapped lines", "One line\nand the next\nand a third.\n"],
    ["a Docusaurus block", ":::note\nText in\nthe note.\n:::\n"],
    ["a MkDocs block", "!!! note \"Title\"\n    Indented body\n    on two lines.\n"],
    ["a definition list", "Term\n: First\n: Second\n"],
    ["template tags", "{% raw %}\n{{ page.title }} and {{< ref \"a\" >}}\n{% endraw %}\n"],
    ["a kramdown attribute", "# Title\n{: .no_toc }\n"],
    ["wikilinks and embeds", "See [[Page|alias]] and ![[image.png]].\n"],
    ["a table of contents marker", "[TOC]\n"],
    ["an HTML table", '<table width="100%">\n<tr><td align="center"><img src="a.png" width="40"><br>x</td></tr>\n</table>\n'],
    ["assistant maths", "The loss \\(L\\) is\n\n\\[\nx  =  1\n\\]\n"],
    ["prices", "It costs $5 and $10, or $x_1$ and $y_1$.\n"],
    ["a link with a dollar in it", "[a](https://x.org/$b$c) and $d\n"],
    ["bullets, rules and numbering", "* a\n* b\n\n+ c\n\n***\n\n1. x\n1. y\n\n___\n"],
    ["Setext headings and closing hashes", "Title\n=====\n\n## Sub ##\n"],
    ["hard breaks", "one  \ntwo\\\nthree\n"],
    ["entities and escapes", "&copy; &#x20; \\_x\\_ snake_case\n"],
    ["code, to the last space", "```js  \na  \n\n\n  b\t\n```\n\n    c  \n\n\n    d\n"],
    ["a comment touching its line", "<!-- prettier-ignore -->\n| a | b |\n|---|---|\n".replace(/\|.*\n\|.*\n/, "text\n")],
    ["reference definitions", "[a]\n\n[a]: https://a.org\n[b]: https://b.org\n"],
    ["emphasis style", "*a* _b_ **c** __d__\n"],
    ["a wide hand-laid table", `| a | b |\n| --- | --- |\n| ${"x".repeat(130)} | y |\n`],
  ])("%s", (_name, source) => {
    expect(fmt(source)).toBe(source);
  });

  it("keeps Windows line endings and a byte order mark", () => {
    expect(fmt("\ufeff# T\r\ntext \r\n\r\n\r\nmore")).toBe("\ufeff# T\r\n\r\ntext\r\n\r\nmore\r\n");
  });
});

describe("what fmt tidies", () => {
  it.each([
    ["spaces at line ends", "a \nb\t\n\nc   \n", "a\nb\n\nc\n"],
    ["runs of blank lines", "a\n\n\n\nb\n  \n\n- x\n\n\n- y\n\n\n", "a\n\nb\n\n- x\n\n- y\n"],
    ["blank lines in a quote", "> a\n>\n> \n>\n> b\n", "> a\n>\n> b\n"],
    ["missing blank lines between blocks", "# T\ntext\n- a\n- b\n## U\n```\nx\n```\nend\n", "# T\n\ntext\n\n- a\n- b\n\n## U\n\n```\nx\n```\n\nend\n"],
    ["spaces after the hashes", "#   T\n\n  ## U\n", "# T\n\n## U\n"],
    ["the odd space of a centred cell, before it as always", "| Centre |\n| :----: |\n|    b   |\n", "| Centre |\n| :----: |\n|    b   |\n"],
    ["table padding", "|a|b|\n|-|:-:|\n|long cell|x|\n|`a\\|b`|\n", "| a         |  b  |\n| --------- | :-: |\n| long cell |  x  |\n| `a\\|b`    |\n"],
    ["a table with spaces after its last bar", "| a | b |  \n| - | - |  \n| c | d |  \n", "| a   | b   |\n| --- | --- |\n| c   | d   |\n"],
    ["a table of wide characters", "| 名前 | b |\n|---|---|\n| x | y |\n", "| 名前 | b   |\n| ---- | --- |\n| x    | y   |\n"],
    ["a missing final newline", "a", "a\n"],
    ["blank lines at the top", "\n\n# T\n", "# T\n"],
  ])("%s", (_name, source, expected) => {
    expect(fmt(source)).toBe(expected);
    expect(fmt(expected)).toBe(expected);
  });

  it("does not add a blank line inside a tight list", () => {
    const source = "1. a\n   ```\n   x\n   ```\n2. b\n   > q\n";
    expect(fmt(source)).toBe(source);
  });

  it("leaves out an edit that would change the document", () => {
    // Without its blank first line this file would open with front matter.
    expect(fmt("\n---\n\ntitle: x\n\n---\n\ntext\n")).toBe("\n---\n\ntitle: x\n\n---\n\ntext\n");
  });
});

describe("styles asked for by name", () => {
  it("changes that style and nothing else", () => {
    const source = "*a* and __b__\nwrapped\n\n* x\n* y\n\n~~~\ncode\n~~~\n\nTitle\n=====\n";
    expect(fmt(source, { bullet: "-" })).toBe(source.replace("* x\n* y", "- x\n- y"));
    expect(fmt(source, { emphasis: "_", strong: "*" })).toBe(source.replace("*a*", "_a_").replace("__b__", "**b**"));
    expect(fmt(source, { fence: "`" })).toBe(source.replace(/~~~/g, "```"));
    expect(fmt(source, { headings: "atx" })).toBe(source.replace("Title\n=====", "# Title"));
    expect(fmt("# T\n\n### U\n", { headings: "setext" })).toBe("T\n===\n\n### U\n");
  });

  it("keeps two lists apart and emphasis inside words", () => {
    expect(fmt("- a\n\n* b\n", { bullet: "-" })).toBe("- a\n\n* b\n");
    expect(fmt("in*ter*word\n", { emphasis: "_" })).toBe("in*ter*word\n");
  });
});

describe("limits", () => {
  it("does not slow down where every edit has to be refused", () => {
    const source = `${Array.from({ length: 300 }, (_, i) => `a*b*c${i} *foo* text`).join("\n\n")}\n`;
    const started = performance.now();
    expect(fmt(source, { emphasis: "_" })).toBe(source.replace(/\*foo\*/g, "_foo_"));
    expect(performance.now() - started).toBeLessThan(5000);
  });

  it("changes a style inside a table it also lays out, in one pass", () => {
    const once = fmt("|a|b|\n|-|-|\n|*x*|y|\n", { emphasis: "_" });
    expect(once).toBe("| a   | b   |\n| --- | --- |\n| _x_ | y   |\n");
    expect(fmt(once, { emphasis: "_" })).toBe(once);
  });

  it("says what is wrong with nesting nobody could follow", () => {
    expect(() => fmt(`${">".repeat(300)} x\n`)).toThrow(/more than 200 levels deep/);
    expect(() => fmt(`${">".repeat(10_000)} x\n`)).toThrow(/more than 200 levels deep/);
  });
});

describe("on the repository's own files", () => {
  const files = ["fixtures/edge-cases", "fixtures/md", "docs", "docs/adr"].flatMap((dir) =>
    readdirSync(join(REPO, dir)).filter((f) => f.endsWith(".md")).map((f) => `${dir}/${f}`));

  it.each(files)("%s keeps its meaning and settles in one pass", (file) => {
    const source = readFileSync(join(REPO, file), "utf8");
    const once = fmt(source);
    expect(fingerprint(parseMdast(once).tree)).toBe(fingerprint(parseMdast(source).tree));
    expect(fmt(once)).toBe(once);
  });
});
