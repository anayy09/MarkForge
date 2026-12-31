/** What the Markdown reader makes of the things people write that are not quite CommonMark. */
import { describe, it, expect } from "vitest";
import { validateDocument, type AnyNode } from "@markforge/ir";
import { parseMarkdown, type MarkdownParseOptions } from "../src/index.js";

/** A compact outline: `type(attrs)[children]`, text in quotes. Enough to state a shape in a line. */
function outline(node: AnyNode): string {
  if (node.type === "text") return JSON.stringify(node["value"]);
  const shown = ["value", "url", "title", "alt", "kind", "customKind", "marker", "display", "widthPx", "heightPx", "depth"]
    .filter((k) => node[k] !== undefined && node[k] !== "")
    .map((k) => `${k}=${String(node[k])}`);
  const kids = node.children ? `[${node.children.map(outline).join(" ")}]` : "";
  return `${node.type}${shown.length > 0 ? `(${shown.join(",")})` : ""}${kids}`;
}

function read(source: string | Uint8Array, options: MarkdownParseOptions = {}): { shape: string[]; codes: string[]; doc: ReturnType<typeof parseMarkdown>["document"] } {
  const { document, diagnostics } = parseMarkdown(source, options);
  const valid = validateDocument(document);
  expect(valid.errors.slice(0, 3)).toEqual([]);
  return {
    shape: ((document.body as unknown as AnyNode).children ?? []).map(outline),
    codes: diagnostics.all().map((d) => d.code),
    doc: document,
  };
}
const shape = (source: string): string[] => read(source).shape;

describe("dollars and equations", () => {
  it.each([
    "A price of $5 and $10 is not math.",
    "It costs $5. Later it costs $6.",
    "Set $HOME and $PATH.",
    "Run $HOME/$PATH now.",
    "Between $20-$30, or US$5 and C$7.",
    "From $5 to about 10$ a head.",
    "Pay $5 and use `$HOME`.",
  ])("keeps %s as text", (source) => {
    const [only, ...rest] = shape(source);
    expect(rest).toEqual([]);
    expect(only).not.toContain("inlineMath");
    expect(only!.match(/\$/g)?.length).toBe(source.match(/\$/g)!.length);
  });

  it("finds the equation among the prices", () => {
    expect(shape("Pay $5, then solve $x^2 = 4$, then pay $10.")).toEqual([
      'paragraph["Pay $5, then solve " inlineMath(value=x^2 = 4) ", then pay $10."]',
    ]);
  });

  it.each([
    ["$$\nx = 1\n$$", "math(value=x = 1)"],
    ["$$x^2$$", "math(value=x^2)"],
    ["\\[\n\\nabla x\n= y\n\\]", "math(value=\\nabla x\n= y)"],
    ["```math\na_1\n```", "math(value=a_1)"],
    ["\\begin{align}\na &= b\n\\end{align}", "math(value=\\begin{align}\na &= b\n\\end{align})"],
    ["The loss \\(L = 1\\) falls.", 'paragraph["The loss " inlineMath(value=L = 1) " falls."]'],
    ["GitHub's $`a^2`$ form.", 'paragraph["GitHub\'s " inlineMath(value=a^2) " form."]'],
    ["So $$x$$ it is.", 'paragraph["So " inlineMath(value=x,display=true) " it is."]'],
  ])("reads %j", (source, expected) => {
    expect(shape(source)).toEqual([expected]);
  });

  it("keeps maths inside its quote and its list item", () => {
    expect(shape("> $$\n> x\n> $$\n\n- a\n\n  $$\n  - y\n  $$")).toEqual([
      "blockquote[math(value=x)]",
      'list[listItem[paragraph["a"] math(value=- y)]]',
    ]);
  });

  it("does not take escaped brackets for maths", () => {
    expect(shape("See \\[1\\] and \\(optional\\), or \\[\\^1\\] here.")).toEqual(['paragraph["See [1] and (optional), or [^1] here."]']);
  });

  it("reads an escaped bar in a table cell as a bar", () => {
    expect(shape("| a |\n| - |\n| $\\|x\\|$ |").join()).toContain("inlineMath(value=|x|)");
  });

  it("loses nothing to an equation that never closes, and names the line", () => {
    const { shape: got, doc } = read("Before.\n\n$$\nx^2\n\n## Still here\n\nText.");
    expect(got.slice(2)).toEqual(['heading(depth=2)["Still here"]', 'paragraph["Text."]']);
    const said = doc.diagnostics.find((d) => d.code === "MF-MD-0014");
    expect(said?.message).toContain("line 3");
  });

  it("leaves macro definitions where they are", () => {
    expect(shape("$$\n\\newcommand{\\R}{\\mathbb{R}}\n$$")).toEqual(["math(value=\\newcommand{\\R}{\\mathbb{R}})"]);
  });
});

describe("inline HTML and its shorthands", () => {
  it("turns tags into marks", () => {
    expect(shape("H<sub>2</sub>O x<sup>2</sup> <u>u</u> <ins>i</ins> <mark>m</mark> <b>b</b> <i>i</i> <s>s</s> <kbd>K</kbd>")).toEqual([
      'paragraph["H" subscript["2"] "O x" superscript["2"] " " underline["u"] " " underline["i"] " " highlight["m"] " " strong["b"] " " emphasis["i"] " " delete["s"] " " inlineCode(value=K)]',
    ]);
  });

  it("reads a link, a picture with its size, and a span's weight", () => {
    expect(shape('<a href="https://x.org/?a=1&amp;b=2" title="t">go</a> <img src="p.png" alt="A" width="40" style="height: 20px"> <span style="font-weight:bold;color:red">x</span>')).toEqual([
      'paragraph[link(url=https://x.org/?a=1&b=2,title=t)["go"] " " image(url=p.png,alt=A,widthPx=40,heightPx=20) " " strong["x"]]',
    ]);
  });

  it("makes a break of <br>, in cells too, without joining words", () => {
    expect(shape("one<br>two <br/> three")).toEqual(['paragraph["one" break "two" break "three"]']);
    expect(shape("| a |\n| - |\n| one<br>two |")[0]).toContain('["one" break "two"]');
  });

  it("keeps names HTML does not define as text", () => {
    expect(shape("A List<String>, a Map<Object>, and <your-api-key>.")).toEqual(['paragraph["A List<String>, a Map<Object>, and <your-api-key>."]']);
    expect(shape("<your-api-key>\nand *more*")).toEqual(['paragraph["<your-api-key> and " emphasis["more"]]']);
  });

  it("reads ==mark==, H~2~O and x^2^, and only those", () => {
    expect(shape("==a *b*== H~2~O x^2^")).toEqual(['paragraph[highlight["a " emphasis["b"]] " H" subscript["2"] "O x" superscript["2"]]']);
    expect(shape("a==b && c==d, ~5 to ~10, ~/a and ~/b, \\==x==, H\\~2\\~O, ~~gone~~")).toEqual([
      'paragraph["a==b && c==d, ~5 to ~10, ~/a and ~/b, ==x==, H~2~O, " delete["gone"]]',
    ]);
  });
});

describe("HTML blocks", () => {
  it("keeps what a README header shows", () => {
    expect(shape('<p align="center">\n  <img src="l.png" width="120" alt="Logo">\n  <br>\n  <b>Tagline</b>\n</p>')).toEqual([
      'paragraph[image(url=l.png,alt=Logo,widthPx=120) break strong["Tagline"]]',
    ]);
  });

  it("reads wrappers split by blank lines, with the summary", () => {
    expect(shape("<details>\n<summary>More</summary>\n\nHidden **content**.\n\n</details>\n\n<div>\n\nInside.\n\n</div>")).toEqual([
      'paragraph[strong["More"]]', 'paragraph["Hidden " strong["content"] "."]', 'paragraph["Inside."]',
    ]);
  });

  it("puts Markdown into the table cell around it", () => {
    const [only, ...rest] = shape("<table><tr><td>\n\n```js\na\n\nb\n```\n\n</td><td>\n\nright *side*\n\n</td></tr></table>");
    expect(rest).toEqual([]);
    expect(only).toBe('table[tableRow[tableCell[code(value=a\n\nb)] tableCell["right " emphasis["side"]]]]');
  });

  it("reads sibling tables as two", () => {
    expect(shape("<table><tr><td>1</td></tr></table>\n<table><tr><td>2</td></tr></table>").map((s) => s.slice(0, 5))).toEqual(["table", "table"]);
  });

  it("leaves no trace of what no reader sees", () => {
    expect(shape("a\n\n<!-- note -->\n\n</div>\n\n<br>\n\n[x]: https://x.org\n\nb")).toEqual(['paragraph["a"]', 'paragraph["b"]']);
  });

  it("says so when it drops embedded media", () => {
    const { shape: got, codes, doc } = read('a\n\n<iframe src="https://x.org"></iframe>\n\nb');
    expect(got).toEqual(['paragraph["a"]', 'paragraph["b"]']);
    expect(codes).toContain("MF-MD-0017");
    expect(doc.diagnostics.some((d) => d.lossy)).toBe(true);
  });
});

describe("references, notes and front matter", () => {
  it("resolves reference links and pictures", () => {
    expect(shape('[a][r] [r] ![p][r]\n\n[r]: https://r.org "T"\n[r]: https://other.org')).toEqual([
      'paragraph[link(url=https://r.org,title=T)["a"] " " link(url=https://r.org,title=T)["r"] " " image(url=https://r.org,title=T,alt=p)]',
    ]);
  });

  it("mentions a reference with no address", () => {
    expect(read("See [this][nowhere].").codes).toContain("MF-MD-0015");
    expect(read("Use a[0][1] and `[x][y]`.").codes).toEqual([]);
  });

  it("reports a note nobody cites, not one cited from another note", () => {
    const { codes, doc } = read("Text[^a].\n\n[^a]: See[^b].\n[^b]: Deep.\n[^c]: Lonely.");
    expect(codes.filter((c) => c === "MF-MD-0016")).toHaveLength(1);
    expect(doc.diagnostics.find((d) => d.code === "MF-MD-0016")?.message).toContain("[^c]");
  });

  it("fills document properties and keeps the block", () => {
    const { shape: got, doc } = read("---\ntitle: My Doc\nauthor:\n  - name: A. Writer\n  - B. Writer\ndate: 2026-01-01\ntags: [a, b]\nlang: en-GB\nsubtitle: Sub\nversion: 2\n---\n\nText");
    expect(got[0]).toMatch(/^yaml/);
    expect(doc.metadata).toEqual({
      title: "My Doc", authors: ["A. Writer", "B. Writer"], created: "2026-01-01", keywords: ["a", "b"], language: "en-GB",
      custom: { subtitle: "Sub", version: "2" },
    });
  });

  it("reads TOML, and the simple lines of YAML that does not parse", () => {
    expect(read('+++\ntitle = "T"\ntags = ["a", "b"]\n+++\n\nx').doc.metadata).toEqual({ title: "T", keywords: ["a", "b"] });
    const broken = read("---\ntitle: Notes: part two\nauthor: @me\n---\n\nx");
    expect(broken.doc.metadata).toEqual({ title: "Notes: part two", authors: ["@me"] });
    expect(broken.codes).toContain("MF-MD-0012");
  });

  it("does not hide a sentence between two rules", () => {
    expect(shape("---\nJust a sentence\n---\n\nText").join()).toContain("Just a sentence");
  });
});

describe("blocks other tools write as text", () => {
  it("reads page breaks and tables of contents", () => {
    expect(shape("[TOC]\n\n[[_TOC_]]\n\n\\newpage\n\na\n\\pagebreak\nb\n\n<!-- pagebreak -->\n\n<div style=\"page-break-after: always;\"></div>")).toEqual([
      "tableOfContents(marker=[TOC])", "tableOfContents(marker=[[_TOC_]])", "pageBreak", 'paragraph["a"]', "pageBreak", 'paragraph["b"]', "pageBreak", "pageBreak",
    ]);
  });

  it("reads definition lists", () => {
    expect(shape("Term\n: One\n: Two\n  wrapped\n\nOther\n\n: Three")).toEqual([
      'descriptionList[descriptionTerm["Term"] descriptionDetails[paragraph["One"]] descriptionDetails[paragraph["Two wrapped"]]]',
      'descriptionList[descriptionTerm["Other"] descriptionDetails[paragraph["Three"]]]',
    ]);
  });

  it("reads alerts, with a title or a kind of their own", () => {
    expect(shape("> [!WARNING]\n> Hot.\n\n> [!info]- Read *me*\n> Body")).toEqual([
      'admonition(kind=warning)[paragraph["Hot."]]',
      'admonition(title=Read me,kind=custom,customKind=info)[paragraph["Body"]]',
    ]);
  });
});

describe("line endings", () => {
  it("are breaks when asked for, inside marks and quotes too", () => {
    const source = "Roses\n**are\nred**\n\n> Jane\n> Leeds\n\n- a\n  b";
    expect(read(source, { keepLineBreaks: true }).shape).toEqual([
      'paragraph["Roses" break strong["are" break "red"]]', 'blockquote[paragraph["Jane" break "Leeds"]]', 'list[listItem[paragraph["a" break "b"]]]',
    ]);
    expect(shape("Roses\nare red")).toEqual(['paragraph["Roses are red"]']);
  });
});

describe("the bytes of a text file", () => {
  const utf16 = (text: string): Uint8Array => new Uint8Array([0xff, 0xfe, ...[...text].flatMap((c) => [c.charCodeAt(0) & 255, c.charCodeAt(0) >> 8])]);

  it("reads UTF-16 and Windows-1252", () => {
    expect(read(utf16("# Größe")).shape).toEqual(['heading(depth=1)["Größe"]']);
    const latin = read(new Uint8Array([0x63, 0x61, 0x66, 0xe9, 0x20, 0x93, 0x78, 0x94]));
    expect(latin.shape).toEqual(['paragraph["café \u201cx\u201d"]']);
    expect(latin.codes).toEqual(["MF-INPUT-0001"]);
  });

  it("refuses what is not text, and says what it is", () => {
    expect(() => parseMarkdown(new Uint8Array([0x50, 0x4b, 3, 4, 0, 0]))).toThrow(/Word, Excel or PowerPoint/);
    expect(() => parseMarkdown(new Uint8Array([1, 0, 2, 0, 3, 0]))).toThrow(/does not look like a text file/);
  });

  it("removes terminal colour codes and says so", () => {
    const { shape: got, codes } = read("```\n\u001b[31merror\u001b[0m\n```\n\nform\ffeed");
    expect(got).toEqual(["code(value=error)", 'paragraph["form feed"]']);
    expect(codes).toContain("MF-INPUT-0002");
  });
});

describe("cleaning up an assistant's answer", () => {
  const clean = (source: string): string[] => read(source, { cleanAssistantText: true }).shape;

  it("is off unless asked for", () => {
    expect(shape("**Note:**text【1†source】")).toEqual(['paragraph["**Note:**text【1†source】"]']);
  });

  it("closes bold before a letter and drops citation markers", () => {
    expect(clean("**Note:**text and **\"quoted\"**word【12†source】.")).toEqual(['paragraph[strong["Note:"] "text and " strong["\\"quoted\\""] "word."]']);
    expect(clean("Fact :contentReference[oaicite:0]{index=0}. More [cite: 1, 2].")).toEqual(['paragraph["Fact. More."]']);
  });

  it("does not touch code", () => {
    expect(clean("```\n**a:**b [cite: 1]\n```\n\n`**a:**b`")).toEqual(["code(value=**a:**b [cite: 1])", "paragraph[inlineCode(value=**a:**b)]"]);
  });
});
