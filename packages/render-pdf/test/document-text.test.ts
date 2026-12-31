/**
 * No text can become Typst code.
 *
 * It once could. Text was written as escaped markup, and markup has more ways to be code than any
 * list of characters covers: `foo`(bar) passed an argument, `//` deleted the rest of the line, and
 * a crafted file printed the contents of others into the PDF.
 *
 * So these tests do not look at the source. They compile it and compare what the page says with
 * what the document says, for text chosen to be code and for random text.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { AnyNode } from "@markforge/ir";
import { isSelfContained } from "../src/code.js";
import { str, toTypst } from "../src/index.js";
import { compile, doc, node, para, printed, text } from "./helpers.js";

const HOSTILE: Record<string, string> = {
  "code": '#read("/etc/hosts") #let x = 1',
  "a call argument": '(read("x")) [y] .len()',
  "comments": "keep a // this and /* this",
  "math": "$a + b$ $",
  "references and labels": "@key <label>",
  "brackets": "]] )) }} [[ (( {{",
  "backslashes": "C:\\Users\\x\\ \\\\",
  "string ends": '"); panic("x',
  "markup": "*bold* _under_ `tick` = head - item + item / term: x",
  "shorthands": "-- --- ... ~ -?",
  "keywords": "; let set show import include if else none auto",
  "string escapes": "\\n \\u{41} \\\"",
};

const cell = (...children: AnyNode[]): AnyNode => node("tableCell", { rowSpan: 1, colSpan: 1, isHeader: false }, children);

/** Every place text can stand, each directly after something that could swallow it. */
const PLACES: Record<string, (t: string) => AnyNode[]> = {
  "a paragraph": (t) => [para(t)],
  "a heading": (t) => [node("heading", { depth: 2 }, [text(t)])],
  "text after code": (t) => [para(node("inlineCode", { value: "a" }), t)],
  "text after a link": (t) => [para(node("link", { url: "https://x.y" }, [text("a")]), t)],
  "text after bold": (t) => [para(node("strong", {}, [text("a")]), t)],
  "inline code": (t) => [para(node("inlineCode", { value: t }))],
  "a code block": (t) => [node("code", { lang: t, value: t })],
  "a table cell": (t) => [node("table", {}, [node("tableRow", {}, [cell(para(t)), cell(text(t))])])],
  "a list item": (t) => [node("list", { ordered: false }, [node("listItem", {}, [para(t)])])],
  "a quote": (t) => [node("blockquote", {}, [para(t)])],
  "an alert title": (t) => [node("admonition", { kind: "custom", title: t }, [para("a")])],
  "a caption": (t) => [node("figure", {}, [para("a"), node("caption", { for: "figure" }, [text(t)])])],
  "a footnote": (t) => [para(node("footnoteReference", { identifier: t })), node("footnoteDefinition", { identifier: t }, [para(t)])],
  "a picture description": (t) => [para(node("image", { url: "x.png", alt: t }), " after")],
};

const squash = (s: string): string => s.replace(/\s+/g, "");

describe("text chosen to be code", () => {
  for (const [place, build] of Object.entries(PLACES)) {
    it(`is printed as it is in ${place}`, async () => {
      for (const hostile of Object.values(HOSTILE)) expect(await printed(doc(build(hostile)))).toContain(squash(hostile));
    });
  }

  it("is printed as it is in the title block, and accepted as file properties", async () => {
    for (const hostile of Object.values(HOSTILE)) {
      const d = doc([node("yaml", { value: "" }), para("a")], {
        metadata: { title: hostile, authors: [hostile], keywords: [hostile], created: hostile, custom: { subtitle: hostile, abstract: hostile } },
      });
      expect(await printed(d)).toContain(squash(hostile));
    }
  });

  it("cannot leave the address of a link", () => {
    for (const hostile of Object.values(HOSTILE)) {
      const { source } = toTypst(doc([para(node("link", { url: `https://x.y/${hostile}` }, [text("a")]), "(b)")]));
      expect(() => compile(source), hostile).not.toThrow();
    }
  });
});

describe("random text", () => {
  const special = fc.array(fc.constantFrom(..."#$@*_`<>[](){}\\/\"'=+-~.,:;!?&|^% \n", "//", "/*", "*/", "```", "a", "b", "read", "1", "\\u{", "é"), { maxLength: 60 }).map((p) => p.join(""));

  it("comes back from the PDF unchanged", async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(special, { minLength: 1, maxLength: 12 }), async (texts) => {
        // One document holds many samples, each beside the kinds of thing it could attach to.
        const body = texts.flatMap((t) => [para(node("inlineCode", { value: "q" }), t, node("emphasis", {}, [text(t)]), t), node("code", { value: t })]);
        expect(await printed(doc(body))).toBe(squash(texts.map((t) => `q${t}${t}${t}${t}`).join("")));
      }),
      { numRuns: 40, seed: 20261231 },
    );
  });

  it("always makes a string that ends where it should", () => {
    fc.assert(
      fc.property(fc.string({ unit: "binary", maxLength: 40 }), (s) => {
        expect(str(s)).toMatch(/^"(?:[^"\\\n]|\\["\\nt])*"$/u);
      }),
      { seed: 20261231 },
    );
  });
});

it("the second lock tells code from text", () => {
  expect(isSelfContained(`${str('#import "@preview/x:1.0.0"')}; par("read")`)).toBe(true);
  expect(isSelfContained('$\\"x\\" "read(" \\#$')).toBe(true);
  expect(isSelfContained('par("a"); import "@preview/x:1.0.0"')).toBe(false);
  expect(isSelfContained('raw("a")(read("canary.txt"))')).toBe(false);
});

it("the comparison can fail", async () => {
  expect(await printed(doc([para("one")]))).not.toContain("two");
  expect(() => compile("#nothing")).toThrow();
});
