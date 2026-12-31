/** Whole pages, and what Word and Google Docs write, read as a browser reads them (ADR-0025). */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { textContent, validateDocument, type AnyNode } from "@markforge/ir";
import { parseHtmlDocument } from "../src/index.js";

const fixture = (name: string): Uint8Array =>
  new Uint8Array(readFileSync(new URL(`../../../fixtures/html/${name}`, import.meta.url)));

const MARKS: Record<string, [string, string]> = {
  strong: ["**", "**"], emphasis: ["_", "_"], delete: ["~~", "~~"], underline: ["<u>", "</u>"], highlight: ["==", "=="],
  subscript: ["~", "~"], superscript: ["^", "^"],
};

/** One line of text, written so a failure is readable. Not Markdown: only for these tests. */
const inline = (nodes: AnyNode[] = []): string =>
  nodes.map((n) => {
    const kids = (): string => inline(n.children);
    if (n.type === "text") return n["value"] as string;
    if (n.type === "break") return " / ";
    if (n.type === "inlineCode") return `\`${n["value"] as string}\``;
    if (n.type === "inlineMath") return `$${n["value"] as string}$`;
    if (n.type === "link") return `[${kids()}](${n["url"] as string})`;
    if (n.type === "image") return `![${(n["alt"] as string | undefined) ?? ""}](${n["url"] as string} ${String(n["widthPx"])}x${String(n["heightPx"])})`;
    if (n.type === "footnoteReference") return `[^${n["identifier"] as string}]`;
    const mark = MARKS[n.type];
    return mark ? mark[0] + kids() + mark[1] : `<${n.type}>`;
  }).join("");

/** The document as an outline: one line per block, two spaces per level. */
function outline(nodes: AnyNode[], pad = ""): string[] {
  return nodes.flatMap((n): string[] => {
    const deeper = (kids: AnyNode[] = []): string[] => outline(kids, `${pad}  `);
    switch (n.type) {
      case "paragraph": return [`${pad}p ${inline(n.children)}`];
      case "heading": return [`${pad}h${String(n["resolvedLevel"])} ${inline(n.children)}`];
      case "list":
        return n.children!.flatMap((item, i) => {
          const marker = n["ordered"] === true ? `${Number(n["start"] ?? 1) + i}.` : "-";
          const box = typeof item["checked"] === "boolean" ? (item["checked"] ? " [x]" : " [ ]") : "";
          const [first, ...rest] = item.children!;
          return [`${pad}${marker}${box} ${first?.type === "paragraph" ? inline(first.children) : ""}`, ...deeper(first?.type === "paragraph" ? rest : item.children)];
        });
      case "table":
        return [
          `${pad}table header=${String(n["headerRowCount"] ?? 0)} align=${((n["align"] as (string | null)[] | undefined) ?? []).map((a) => a?.[0] ?? "-").join("")}`,
          ...n.children!.map((r) => `${pad}  | ${r.children!.map((c) => `${c["colSpan"] === 1 ? "" : `(${String(c["colSpan"])} wide) `}${inline(c.children)}`).join(" | ")}`),
        ];
      case "code": return [`${pad}code ${String(n["lang"] ?? "")} ${JSON.stringify(n["value"])}`];
      case "caption": case "descriptionTerm": return [`${pad}${n.type} ${inline(n.children)}`];
      case "footnoteDefinition": return [`${pad}note ${String(n["identifier"])}`, ...deeper(n.children)];
      case "math": return [`${pad}$$${n["value"] as string}$$`];
      default: return [`${pad}${n.type}`, ...deeper(n.children)];
    }
  });
}

function read(source: string | Uint8Array): { lines: string[]; messages: string[] } {
  const { document } = parseHtmlDocument(source);
  expect(validateDocument(document).errors.slice(0, 3)).toEqual([]);
  return {
    lines: outline((document.body as unknown as AnyNode).children!),
    messages: document.diagnostics.map((d) => `${d.code} ${d.message}`),
  };
}

const lines = (html: string): string[] => read(html).lines;

describe("a page saved from Word", () => {
  const body = (picture: string): string[] => [
    "h1 Site handbook",
    "p For new staff",
    "h1 Welcome",
    "p The café is “open” – see [the hours](https://example.com/hours?a=1&b=2). Some **bold** and _italic_ words.[^1]",
    "h2 Before you start",
    "- Badge",
    "- Laptop",
    "  - Charger",
    "  - Dock",
    "- Phone",
    "h2 Steps",
    "1. Sign in",
    "2. Set a password",
    "3. Open the portal",
    "p Then wait for the mail.",
    "4. Confirm the code",
    "5. Finish",
    "h2 Costs",
    "table header=1 align=--r",
    "  | Item | Qty | Price",
    "  | Badge | 1 | $5.00",
    "  | Laptop | 1 | $900.00",
    "  | (2 wide) Total for one person | $905.00",
    ...(picture.includes("filtered") ? ["p Area is ![](word-export-filtered_files/image001.png 42x30)"] : ["p Area is $a^2+\\frac{b}{c}$"]),
    "blockquote",
    "  p Keep this in mind.",
    `p ![](${picture} 300x150)`,
    "pageBreak",
    "p Last page.",
    "note 1",
    "  p Closed on public holidays.",
  ];

  it("reads lists, notes, equations and Windows-1252 letters", () => {
    const { lines: got, messages } = read(fixture("word-export.html"));
    expect(got).toEqual(body("word-export_files/image003.png"));
    // Styles and Word's hidden settings are not worth a word: every such file has them.
    expect(messages).toEqual([]);
  });

  it("reads the filtered export, which has no list information but its padding", () => {
    expect(read(fixture("word-export-filtered.html")).lines).toEqual(body("word-export-filtered_files/image002.png"));
  });
});

describe("text copied from Google Docs", () => {
  it("reads formatting from styles and nests lists placed beside their item", () => {
    expect(read(fixture("google-docs-clipboard.html"))).toEqual({
      messages: [],
      lines: [
        "h1 Project plan",
        "p This is **bold** and _italic_, ~~old~~ and [a link](https://example.com/plan). Water is H~2~O, ==marked== with `npm test`.",
        "- First",
        "  - Under first",
        "    - Deeper",
        "- Second",
        "h2 Steps",
        "1. Write it",
        "2. Send it",
        "table header=1 align=-r",
        "  | Name | Hours",
        "  | Design | 12",
        "p After the table, / on two lines.",
      ],
    });
  });

  it("reads the downloaded page, where styles are classes and each level is its own list", () => {
    expect(lines(
      `<html><head><style type="text/css">ol.lst-kix_a-0{list-style-type:none}.c1{font-weight:700}.c2{font-style:italic}@media print{.c1{font-weight:400}}</style></head>` +
      `<body class="doc-content"><p class="title"><span>Doc</span></p><ul class="lst-kix_a-0 start"><li><span class="c1">A</span></li></ul>` +
      `<ul class="lst-kix_a-1 start"><li>A1</li></ul><ul class="lst-kix_a-0"><li><span class="c2">B</span><sup><a href="#ftnt1" id="ftnt_ref1">[1]</a></sup></li></ul>` +
      `<hr><div><p><a href="#ftnt_ref1" id="ftnt1">[1]</a><span>&nbsp;Text</span></p></div></body></html>`,
    )).toEqual(["h1 Doc", "- **A**", "  - A1", "- _B_[^1]", "note 1", "  p Text"]);
  });
});

describe("an ordinary web page", () => {
  it("keeps the text and leaves the site around it out, saying so once", () => {
    const { lines: got, messages } = read(fixture("web-page.html"));
    expect(got).toEqual([
      "h1 Widget pricing 2026",
      "p A short lead paragraph in a div, no p tag.",
      "p A second **div** paragraph.",
      "p Prices are in USD — **excluding** tax & shipping.\u00a0See [the terms](https://example.com/terms?a=1&b=2) or [the FAQ](#questions-people-ask). Café … ½",
      "p First line / Second line / Third line",
      "h2 Plans and prices",
      "figure",
      "  caption Monthly plans",
      "  table header=1 align=-r",
      "    | Plan | Price",
      "    | Basic | $5",
      "    | Pro | $10",
      "- One",
      "  - Nested A",
      "  - Nested B",
      "- Two in a p",
      "3. Third",
      "4. Fourth",
      "- [x] Ordered",
      "- [ ] Paid",
      "blockquote",
      "  p Best widgets.",
      "  p A customer",
      `code python ${JSON.stringify("def f(x):\n    if x < 3:\n        return x\n\n    return None")}`,
      "figure",
      "  p ![Chart of prices](https://example.com/chart.png 400x200)",
      "  caption Prices over time",
      "p **More**",
      "p Hidden **bold** text",
      "- x",
      "- y",
      "p Press `Ctrl`+`C`, H~2~O, x^2^, ==hot==, <u>under</u>, `a_b`, “quoted”.",
      "p The cost is $x^2$ per unit.",
      "h2 Questions people ask",
      "descriptionList",
      "  descriptionTerm Refund?",
      "  descriptionDetails",
      "    p Yes.",
      "p Unclosed para",
      "p Another 2026",
    ]);
    expect(messages).toHaveLength(2);
    expect(messages.join()).toMatch(/1 site header, 1 site footer, 1 button or form field, 2 hidden parts, scripts and styles/);
  });

  it("keeps everything in a fragment, where a footer or menu is the author's own", () => {
    expect(lines("<footer>Made by me</footer><nav><a href='a'>A</a></nav>")).toEqual(["p Made by me", "p [A](a)"]);
  });
});

describe("blocks and white space", () => {
  it.each<[string, string, string[]]>([
    ["starts a paragraph at every block", "<div>One</div><div>Two</div>loose<p>Three", ["p One", "p Two", "p loose", "p Three"]],
    ["accepts text with no block at all", "a <b>b</b> c", ["p a **b** c"]],
    ["keeps the space between tags, once", "<p><b>a</b> <i>b</i>\n <u>c</u></p>", ["p **a** _b_ <u>c</u>"]],
    ["moves spaces out of marks", "a<b> b </b>c<i> d</i>", ["p a **b** c _d_"]],
    ["splits an inline tag around the blocks in it", "<b><h2>T</h2><p>x</p></b>", ["h2 T", "p **x**"]],
    ["links each block of a linked card", '<a href="u"><h3>T</h3><p>d</p></a>', ["h3 [T](u)", "p [d](u)"]],
    ["treats two line breaks as a paragraph", "<p>a<br><br>b<br>c<br></p>", ["p a", "p b / c"]],
    ["drops padding made of no-break spaces", "<p>a&nbsp;&nbsp; b&nbsp;</p><p>&nbsp;</p><p>1&nbsp;kg</p>", ["p a b", "p 1\u00a0kg"]],
    ["reads every named character", "<p>&eacute;&rarr;&euro;&#8211;</p>", ["p é→€–"]],
    ["ignores bold that style turns off", '<b style="font-weight:normal">a <span style="font-weight:700">b</span></b>', ["p a **b**"]],
    ["does not call a heading bold", "<h2><b>T</b></h2>", ["h2 T"]],
    ["keeps the wanted form of code", "<pre>\n  a\n\n\tb</pre>", [`code  ${JSON.stringify("  a\n\n\tb")}`]],
    ["reads code copied from an editor", `<div style="font-family:Consolas,monospace;white-space:pre"><div>f:</div><div>  x</div><br><div>y</div></div>`, [`code  ${JSON.stringify("f:\n  x\n\ny")}`]],
    ["drops line numbers beside code", '<table><tr><td class="gutter"><pre>1</pre></td><td><pre class="lang-js">a</pre></td></tr></table>', [`code js ${JSON.stringify("a")}`]],
    ["reads names from Object as names", '<constructor>a</constructor><p class="constructor" __proto__="1">b</p>', ["p a", "p b"]],
    ["breaks the page where the style says so", '<p>a</p><div style="page-break-after:always"></div><p>b</p>', ["p a", "pageBreak", "p b"]],
    ["reads ruby in brackets", "<ruby>漢<rp>(</rp><rt>kan</rt><rp>)</rp></ruby>", ["p 漢(kan)"]],
    ["keeps the label of an alert only when it says more", '<div class="markdown-alert markdown-alert-note"><p class="markdown-alert-title">Note</p><p>x</p></div>', ["admonition", "  p x"]],
  ])("%s", (_name, html, expected) => {
    expect(lines(html)).toEqual(expected);
  });

  it("numbers a list from its first item and keeps a late picture's real address", () => {
    expect(lines('<ol><li value="4">x<li>y</ol><img src="data:image/gif;base64,R0" data-src="real.png" width="10" height="5">')).toEqual(["4. x", "5. y", "p ![](real.png 10x5)"]);
  });
});

describe("maths in a page", () => {
  it.each([
    ["KaTeX", '<span class="katex"><span class="katex-mathml"><math><semantics><mrow><mi>x</mi></mrow><annotation encoding="application/x-tex">x^2</annotation></semantics></math></span><span class="katex-html" aria-hidden="true">x2</span></span>', "p a $x^2$"],
    ["MathJax 2", '<script type="math/tex">x^2</script>', "p a $x^2$"],
    ["Pandoc", '<span class="math inline">\\(x^2\\)</span>', "p a $x^2$"],
    ["Wikipedia", '<span class="mwe-math-element"><span style="display:none"><math alttext="{\\displaystyle x^{2}}"></math></span><img src="x.svg"></span>', "p a $x^{2}$"],
    ["MathML alone", "<math><mfrac><mrow><mi>a</mi><mo>+</mo><mi>sin</mi><mi>x</mi></mrow><msqrt><msup><mi>b</mi><mn>2</mn></msup></msqrt></mfrac></math>", "p a $\\frac{a+\\sin x}{\\sqrt{b^{2}}}$"],
  ])("reads %s", (_name, html, expected) => {
    expect(lines(`<p>a ${html}</p>`)).toEqual([expected]);
  });

  it("puts a display equation in a block of its own", () => {
    expect(lines('<p>a</p><math display="block"><semantics><mi>x</mi><annotation encoding="application/x-tex">x</annotation></semantics></math>')).toEqual(["p a", "$$x$$"]);
  });
});

describe("notes in a page", () => {
  it("reads GitHub's section and drops its links back", () => {
    expect(lines('<p>T<sup><a href="#user-content-fn-why" id="user-content-fnref-why">1</a></sup></p><section class="footnotes"><h2>Footnotes</h2><ol><li id="user-content-fn-why"><p>N <a href="#user-content-fnref-why" data-footnote-backref>↩</a></p></li></ol></section>'))
      .toEqual(["p T[^why]", "note why", "  p N"]);
  });

  it("leaves a list nobody cites as a list", () => {
    expect(lines('<ol class="references"><li id="a">One</li></ol>')).toEqual(["1. One"]);
  });
});

describe("how the bytes are read", () => {
  const bytes = (text: string): Uint8Array => Uint8Array.from(text, (c) => c.charCodeAt(0));

  it("believes the page about its own encoding", () => {
    expect(read(bytes('<meta charset="windows-1252"><p>caf\u00e9 \u0093q\u0094</p>'))).toEqual({ lines: ["p café “q”"], messages: [] });
  });

  it("guesses when the page is silent or wrong, and says so", () => {
    for (const head of ["", '<meta charset="utf-8">']) {
      const { lines: got, messages } = read(bytes(`${head}<p>caf\u00e9</p>`));
      expect(got).toEqual(["p café"]);
      expect(messages.join()).toContain("MF-INPUT-0001");
    }
  });

  it("reads UTF-16 with and without its mark", () => {
    const wide = (mark: string): Uint8Array => new Uint8Array(Uint16Array.from(`${mark}<p>é→</p>`, (c) => c.charCodeAt(0)).buffer);
    expect(read(wide("\ufeff")).lines).toEqual(["p é→"]);
    expect(read(wide("")).lines).toEqual(["p é→"]);
  });
});

describe("input made to do harm", () => {
  it("keeps the text of a page nested too deep, and says so", () => {
    for (const tag of ["div", "blockquote", "ul><li", "b"]) {
      const { document } = parseHtmlDocument(`${`<${tag}>`.repeat(20_000)}deep`);
      expect(textContent(document.body as unknown as AnyNode)).toBe("deep");
      if (tag !== "b") expect(document.diagnostics.map((d) => d.code)).toContain("MF-HTML-0002");
    }
  });

  it("limits spans and the number of cells", () => {
    const { document } = parseHtmlDocument(`<table>${'<tr><td colspan="99999" rowspan="99999">x</td></tr>'.repeat(300)}</table>`);
    const table = (document.body as unknown as AnyNode).children![0]!;
    expect(table.children!.length).toBeLessThanOrEqual(200);
    expect(table.children![0]!.children![0]!["rowSpan"]).toBeLessThanOrEqual(table.children!.length);
    expect(document.diagnostics.map((d) => d.code)).toContain("MF-OFFICE-0002");
  });

  it("reads colspan=100% as the width of the table", () => {
    expect(lines('<table><tr><th colspan="100%">T</th></tr><tr><td>a</td><td>b</td></tr></table>')).toEqual(["table header=1 align=", "  | (2 wide) T", "  | a | b"]);
  });

  it("takes time in proportion to the size of the page", () => {
    // Each of these took minutes when it was quadratic. The limit is loose for a busy machine.
    const started = performance.now();
    parseHtmlDocument("<style>.a{}</style><p class=a>x</p>".repeat(5000));
    parseHtmlDocument(`<p>a${" ".repeat(500_000)}b${"\u00a0 ".repeat(100_000)}</p>`);
    parseHtmlDocument(`<p style="${"(".repeat(200_000)}">x</p>${"<".repeat(100_000)}`);
    expect(performance.now() - started).toBeLessThan(15_000);
  });
});
