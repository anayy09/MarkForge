import { describe, expect, it } from "vitest";
import { emptyDocument, selectType, type AnyNode, type MarkForgeDocument } from "@markforge/ir";
import { isAllowedLink, parseHtmlDocument, sanitizeHtml } from "@markforge/adapters-html";
import { parseMarkdown } from "@markforge/adapters-md";
import { DEFAULT_STYLESHEET, renderHtml, renderHtmlFragment } from "../src/index.js";

const text = (value: string): AnyNode => ({ type: "text", value });
const p = (...children: AnyNode[]): AnyNode => ({ type: "paragraph", children });
const h = (level: number, value: string): AnyNode => ({ type: "heading", depth: level, resolvedLevel: level, children: [text(value)] });

function doc(...children: AnyNode[]): MarkForgeDocument {
  const d = emptyDocument();
  d.body = { type: "root", children } as unknown as MarkForgeDocument["body"];
  return d;
}

const render = (d: MarkForgeDocument): { html: string; codes: string[]; messages: string } => {
  const { html, diagnostics } = renderHtml(d, { fullDocument: false });
  return { html, codes: diagnostics.all().map((x) => x.code), messages: diagnostics.all().map((x) => x.message).join("\n") };
};
const body = (...children: AnyNode[]): string => render(doc(...children)).html.trim();
const back = (html: string): AnyNode => parseHtmlDocument(html).document.body as unknown as AnyNode;

describe("code in the page", () => {
  it("is never re-indented, however deep it sits", () => {
    const value = "def f(x):\n    if x:\n\n\treturn  x\n  ";
    const code: AnyNode = { type: "code", lang: "python", value };
    const { html } = renderHtml(doc({ type: "blockquote", children: [{ type: "list", ordered: true, spread: false, children: [{ type: "listItem", spread: false, children: [p(text("a")), code] }] }] }), { stylesheet: DEFAULT_STYLESHEET });
    expect(html).toContain(`<pre><code class="language-python">${value}</code></pre>`);
    expect(selectType(back(html), "code")[0]!["value"]).toBe(value);
  });

  it("holds no empty line in a fragment, because Markdown would end the HTML there", () => {
    const { html } = renderHtmlFragment([{ type: "code", value: "a\n\n\nb" }]);
    expect(html).not.toMatch(/\n[ \t]*\n/);
    expect(selectType(back(html), "code")[0]!["value"]).toBe("a\n\n\nb");
  });
});

describe("the page around the text", () => {
  it("is titled from the metadata, then the first heading", () => {
    const d = doc(p(text("x")), h(2, "A & B"));
    expect(renderHtml(d).html).toContain("<title>A &amp; B</title>");
    d.metadata = { title: "Given", authors: ["Ada"] };
    expect(renderHtml(d).html).toContain("<title>Given</title>");
    expect(renderHtml(d).html).toContain('<meta name="author" content="Ada">');
    expect(renderHtml(doc(p(text("x")))).html).toContain("<title>Document</title>");
  });

  it("gives links a colour of their own on a dark page", () => {
    const dark = /prefers-color-scheme: dark\) \{([\s\S]*?)\n\}/.exec(DEFAULT_STYLESHEET)![1]!;
    expect(dark).toMatch(/--link: #/);
    expect(DEFAULT_STYLESHEET).toContain("a { color: var(--link)");
  });
});

describe("constructs a reader must be able to see", () => {
  it("labels an alert, and reads it back", () => {
    const note: AnyNode = { type: "admonition", kind: "warning", children: [p(text("x"))] };
    const custom: AnyNode = { type: "admonition", kind: "custom", customKind: "quiz", title: "Try it", children: [p(text("y"))] };
    const html = body(note, custom);
    expect(html).toContain('<aside class="admonition admonition-warning">\n<p class="admonition-title">Warning</p>');
    expect(html).toContain('<p class="admonition-title">Try it</p>');
    const [a, b] = selectType(back(html), "admonition");
    expect([a!["kind"], a!["title"], b!["kind"], b!["customKind"], b!["title"]]).toEqual(["warning", undefined, "custom", "quiz", "Try it"]);
  });

  it("draws the boxes of a task list", () => {
    const html = body({ type: "list", ordered: false, spread: false, children: [true, false].map((checked) => ({ type: "listItem", spread: false, checked, children: [p(text("a"))] })) });
    expect(html).toContain('<li class="task-list-item"><input type="checkbox" disabled checked> a</li>');
    expect(selectType(back(html), "listItem").map((i) => i["checked"])).toEqual([true, false]);
  });

  it("aligns columns, counting the ones a cell above covers", () => {
    const { document } = parseMarkdown("| a | b | c |\n| :- | :-: | -: |\n| 1 | 2 | 3 |\n");
    const { html } = render(document);
    expect(html).toContain('<th style="text-align: right">c</th>');
    expect(html).toContain('<td style="text-align: center">2</td>');
    expect(selectType(back(html), "table")[0]!["align"]).toEqual(["left", "center", "right"]);

    const cell = (v: string, rowSpan = 1): AnyNode => ({ type: "tableCell", rowSpan, colSpan: 1, isHeader: false, children: [text(v)] });
    expect(body({ type: "table", align: [null, "right"], children: [{ type: "tableRow", children: [cell("a", 2), cell("b")] }, { type: "tableRow", children: [cell("c")] }] }))
      .toContain('<td style="text-align: right">c</td>');
  });

  it("numbers notes in reading order, at the end, with a way back from each", () => {
    const ref = (identifier: string): AnyNode => ({ type: "footnoteReference", identifier, label: identifier });
    const def = (identifier: string, ...children: AnyNode[]): AnyNode => ({ type: "footnoteDefinition", identifier, children });
    const html = body(def("unused", p(text("U"))), def("b", p(text("B"))), p(text("x"), ref("why"), ref("why"), ref("b")), def("why", p(text("W"), ref("inner"))), def("inner", p(text("I"))), p(text("end")));
    expect(html.indexOf("end")).toBeLessThan(html.indexOf('class="footnotes"'));
    expect([...html.matchAll(/<li id="fn-(\w+)">/g)].map((m) => m[1])).toEqual(["why", "inner", "b", "unused"]);
    expect(html).toContain('<a href="#fn-b" id="fnref-b" role="doc-noteref">3</a>');
    expect(html).toContain('href="#fnref-why-2"');
    // Every link on the page has somewhere to go.
    for (const [, id] of html.matchAll(/href="#([^"]+)"/g)) expect(html).toContain(`id="${id!}"`);
    const again = back(html);
    expect(selectType(again, "footnoteReference").map((r) => r["identifier"])).toEqual(["why", "why", "b", "inner"]);
    expect(selectType(again, "footnoteDefinition").map((d) => d["identifier"])).toEqual(["why", "inner", "b", "unused"]);
  });

  it("builds a table of contents that leads to the headings", () => {
    const html = body({ type: "tableOfContents", marker: "[TOC]", maxLevel: 2 }, h(1, "One"), h(2, "Two"), h(3, "Deep"), h(2, "Two"));
    expect(html).toContain('<li><a href="#one">One</a>\n<ul>\n<li><a href="#two">Two</a></li>\n<li><a href="#two-1">Two</a></li>\n</ul>\n</li>');
    expect(html).not.toContain("#deep");
    expect(html).toContain('<h2 id="two-1">');
    expect(selectType(back(`<body>${html}</body>`), "tableOfContents")[0]!["marker"]).toBe("[TOC]");
  });

  it("writes a page break it can read", () => {
    expect(selectType(back(body(p(text("a")), { type: "pageBreak" }, p(text("b")))), "pageBreak")).toHaveLength(1);
  });

  it("shows pictures the document carries, at the size it gives them", () => {
    const d = doc(p({ type: "image", resourceId: "r0", alt: "A" }, { type: "image", resourceId: "r0", widthPx: 40 }, { type: "image", resourceId: "r1", alt: "Old drawing" }));
    d.resources = {
      r0: { resourceId: "r0", mediaType: "image/png", contentHash: "0".repeat(64), byteLength: 1, data: "iVBO", widthPx: 100, heightPx: 50 },
      r1: { resourceId: "r1", mediaType: "image/x-emf", contentHash: "0".repeat(64), byteLength: 1, data: "AA==" },
    };
    const { html, codes } = render(d);
    expect(html).toContain('<img src="data:image/png;base64,iVBO" alt="A" width="100" height="50">');
    expect(html).toContain('<img src="data:image/png;base64,iVBO" width="40">');
    expect(html).toContain("<em>Old drawing</em>");
    expect(codes).toEqual(["MF-IMAGE-0003"]);
  });
});

describe("equations", () => {
  it("are MathML that still carries the author's TeX", () => {
    const html = body(p(text("a "), { type: "inlineMath", value: "x^2 < y" }), { type: "math", value: "\\frac{1}{2}" });
    expect(html).toContain("<msup>");
    expect(html).toContain("<mfrac>");
    const again = back(html);
    expect(selectType(again, "inlineMath")[0]!["value"]).toBe("x^2 < y");
    expect(selectType(again, "math")[0]!["value"]).toBe("\\frac{1}{2}");
  });

  it("share the commands and labels of the whole document", () => {
    const html = body(
      { type: "math", value: "\\newcommand{\\R}{\\mathbb{R}}" },
      { type: "math", value: "x \\in \\R \\label{eq:a}" },
      p(text("By \\eqref{eq:a}, "), { type: "inlineMath", value: "\\R" }),
    );
    expect(html).toContain("By (1), <math");
    expect(html).not.toContain("newcommand");
    // The author's source, label included, is what converts back.
    expect(selectType(back(html), "math")[0]!["value"]).toBe("x \\in \\R \\label{eq:a}");
  });

  it("stay readable when they cannot be typeset, and say why", () => {
    const { html, codes, messages } = render(doc(p({ type: "inlineMath", value: "\\frac{a" })));
    expect(html).toContain("$\\frac{a$");
    expect(codes).toEqual(["MF-RENDER-0008"]);
    expect(messages).toContain("Reason:");
  });
});

describe("what must not reach a browser", () => {
  it.each(["javascript:alert(1)", " JaVa\nScript:alert(1)", "vbscript:x", "file:///C:/x", "data:text/html,<script>1</script>"])("turns %j into plain text and says so", (url) => {
    const { html, codes } = render(doc(p({ type: "link", url, children: [text("go")] })));
    expect(html.trim()).toBe("<p>go</p>");
    expect(codes).toEqual(["MF-RENDER-0010"]);
  });

  it("keeps ordinary addresses", () => {
    for (const url of ["https://a.b/c?d=e", "mailto:a@b.c", "/x", "#y", "tel:+1", "a/b:c"]) {
      expect(body(p({ type: "link", url, children: [text("go")] }))).toBe(`<p><a href="${url}">go</a></p>`);
    }
  });

  it("takes code out of HTML the author wrote and leaves the rest as it was", () => {
    const { html, codes, messages } = render(doc(
      { type: "html", value: '<div align="center" onclick="x()"><img src="a.png" onerror=alert(1)><b>B</b></div>' },
      { type: "html", value: '<script>alert("</b>")</script><iframe src="//x"></iframe><style>*{}</style>' },
      p({ type: "html", value: "<b>" }, text("x"), { type: "html", value: "</b>" }),
    ));
    expect(html).toBe('<div align="center"><img src="a.png"><b>B</b></div>\n<p><b>x</b></p>\n');
    expect(codes).toEqual(["MF-RENDER-0004"]);
    expect(messages).toMatch(/event handlers.*<script>.*<iframe>/);
  });

  it.each([
    '<a href="java&#115;cript:alert(1)">x</a>',
    '<svg><script>alert(1)</script><a xlink:href="javascript:alert(1)">x</a></svg>',
    '<svg><animate attributeName="href" values="javascript:alert(1)"/></svg>',
    '<math><annotation-xml encoding="text/html"><img src=x onerror=alert(1)></annotation-xml></math>',
    '<noscript><p title="</noscript><img src=x onerror=alert(1)>"></noscript>',
    '<img src=x:x onerror\u000c=alert(1)>', '<iframe srcdoc="<script>1</script>">', '<object data="javascript:1"></object>',
    '<div style="background:url(javascript:alert(1))">x</div>', '<form action="javascript:1"><button formaction="javascript:1">x</button></form>',
    "<script >alert(1)</script\n>", "<ScRiPt>alert(1)", "<!--><img src=x onerror=alert(1)>-->", '<a href="data:text/html,x">y</a>', '<textarea><script>alert(1)</script></textarea>',
  ])("disarms %s", (source) => {
    const { html } = sanitizeHtml(source);
    expect(html).not.toMatch(/<(?:script|iframe|object|form|animate|annotation-xml|noscript|textarea)|\son\w+=|javascript:|data:text/i);
  });

  it("names every part it cannot show", () => {
    const { html, codes } = render(doc(p(text("a"), { type: "unknown", construct: "w:x", raw: "<w:x/>" }), { type: "unknown", construct: "w:y", raw: "words" }));
    expect(html).toContain("words");
    expect(html).not.toContain("w:x/");
    expect(codes).toEqual(["MF-RENDER-0004", "MF-RENDER-0004"]);
  });
});

describe("addresses", () => {
  it.each(["https://a.org", "mailto:a@b.c", "tel:+1", "ftp://a.org/x", "docs/a.md", "../a b.md", "#part", "?q=1:2"])("allows %s", (url) => {
    expect(isAllowedLink(url)).toBe(true);
  });
  it.each(["javascript:x", "java\nscript:x", " file:///c:/x", "\\\\host\\share", "//host/share", "/\\host/x", "ms-msdt:/id", "search-ms:q", "C:\\x.exe", "data:text/html,x"])("refuses %j", (url) => {
    expect(isAllowedLink(url)).toBe(false);
  });
  it("reads a colon in an ordinary attribute as words", () => {
    expect(sanitizeHtml('<p style="color: red" title="Note: this">x</p>')).toEqual({ html: '<p style="color: red" title="Note: this">x</p>', removed: [] });
    expect(sanitizeHtml('<a href="ms-word:x">x</a>').removed).toEqual(["an unsafe address"]);
  });
});
