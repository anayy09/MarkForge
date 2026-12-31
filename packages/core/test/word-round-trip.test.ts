/**
 * Markdown to Word and back, compared as documents: what a reader would see, not how it is spelled.
 *
 * The fidelity scores are averages, and an average hid a citation that came back pointing at the
 * wrong note. Here each construct either returns the same or is listed with the reason it cannot.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { checkDocxIntegrity } from "@markforge/ooxml";
import { textContent, type AnyNode } from "@markforge/ir";
import { convert, parse } from "../src/index.js";

const CASES = JSON.parse(readFileSync(new URL("./fixtures/constructs.json", import.meta.url), "utf8")) as Record<string, string>;

/** Constructs that come back as something else on purpose. */
const DIFFERENT: Record<string, string> = {
  bolditalic: "the same marks, nested the other way round",
  strike_bold: "the same marks, nested the other way round",
  adj_emph: "bold on both sides of a space becomes one bold run",
  html_b_i: "bold on both sides of a space becomes one bold run",
  link_paren: "a space in an address is written as %20",
  link_empty: "a link with no text shows its address",
  image: "a web picture is not downloaded, so its description links to it",
  image_title: "as above", image_inline: "as above", image_link: "as above", image_ref: "as above",
  badges: "as above", table_img: "as above", html_p_img: "as above", html_img: "as above", figure_like: "as above",
  image_local_missing: "the picture does not exist",
  li_heading: "a numbered heading in Word is a heading, not a list item",
  two_lists: "two bullet lists in a row look like one list in Word",
  two_lists_diff: "as above",
  quote_code: "a quotation holding nothing but code is code with a wider margin",
  html_table: "a table with a header row is written as pipes",
  math_us: "spaces in an equation mean nothing",
  units_and_formulas: "a subscript with nothing in front of it is written with an empty base",
  toc: "the contents are written out",
  table_align: "left is where a cell is anyway, so Word does not say it",
  num_paras: "two typed numbers in a row are a list to a person, and to us",
};

const enc = new TextEncoder();
const dec = new TextDecoder();
const IGNORED = new Set(["id", "contentHash", "type", "children", "omml", "identifier", "label", "spread", "resourceId", "widthPx", "heightPx", "meta", "marker", "headerRowCount", "resolvedLevel"]);

async function seen(markdown: string): Promise<string[]> {
  const { document } = await parse(enc.encode(markdown), "md", "x.md");
  const root = document.body as unknown as AnyNode;
  const notes = new Map<unknown, number>();
  const number = (n: AnyNode): void => {
    if (n.type === "footnoteReference" && !notes.has(n["identifier"])) notes.set(n["identifier"], notes.size + 1);
    for (const c of n.children ?? []) number(c);
  };
  number(root);
  const draw = (n: AnyNode): string => {
    if (n.type === "text") return String(n["value"]).replace(/\s+/g, " ");
    const fields = Object.entries(n).filter(([k, v]) => !IGNORED.has(k) && v !== null && v !== undefined && v !== false && v !== 1);
    const note = n.type.startsWith("footnote") ? ` ${notes.get(n["identifier"])}` : "";
    return `<${n.type}${note}${fields.map(([k, v]) => ` ${k}=${JSON.stringify(v)}`).sort().join("")}>${(n.children ?? []).map(draw).join("")}</>`;
  };
  const blocks = root.children ?? [];
  const cited = blocks.filter((b) => b.type === "footnoteDefinition" && notes.has(b["identifier"]));
  return [...blocks.filter((b) => b.type !== "footnoteDefinition").map(draw), ...cited.map(draw).sort()];
}

const words = (text: string): string[] => text.match(/[\p{L}\p{N}]{2,}/gu) ?? [];

describe("every construct, to Word and back", () => {
  it.each(Object.entries(CASES))("%s", async (name, markdown) => {
    const word = await convert(enc.encode(markdown), { from: "md", to: "docx", path: "x.md" });
    expect(checkDocxIntegrity(word.bytes)).toEqual([]);
    const back = await convert(word.bytes, { from: "docx", to: "md", path: "x.docx" });
    const [before, after] = [await seen(markdown), await seen(dec.decode(back.bytes))];

    if (DIFFERENT[name] === undefined) {
      expect(after).toEqual(before);
      return;
    }
    // A listed difference must still be one, or the list hides the next fault under an old excuse.
    expect(after).not.toEqual(before);
    if ([...word.diagnostics, ...back.diagnostics].some((d) => d.lossy)) return;
    const text = async (md: string): Promise<string[]> => words(textContent((await parse(enc.encode(md), "md", "x.md")).document.body as unknown as AnyNode));
    const have = await text(dec.decode(back.bytes));
    for (const w of await text(markdown)) expect(have).toContain(w);
  });
});
