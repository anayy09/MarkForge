/**
 * Documents written by real Word, against the Markdown a person would write for them.
 *
 * The two are compared as document models, so the test is about what was read and not about
 * how the Markdown writer spaces a table. The `.md` files are written by hand and are never
 * regenerated from our own output: that is what makes them an independent answer.
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseMarkdown } from "@markforge/adapters-md";
import { inferAll } from "@markforge/infer";
import { textContent, validateDocument, type AnyNode, type MarkForgeDocument } from "@markforge/ir";
import { parseDocx } from "../src/index.js";
import { outline } from "./outline.js";

const DIR = fileURLToPath(new URL("../../../fixtures/word/", import.meta.url));
// Guarded so that a missing folder fails the first test instead of the collection of all of them.
const names = existsSync(DIR) ? readdirSync(DIR).filter((f) => f.endsWith(".docx")).map((f) => f.slice(0, -5)) : [];

/** Containers that Markdown has no way to write. What is in them stands on its own. */
const UNWRAPPED = new Set(["textBox", "figure", "comment", "insertion", "subscript", "superscript"]);
const LEFT_OUT = new Set(["deletion", "pageBreak", "html"]);

/** Reduces both sides to what the two formats can both say. */
function reduce(node: AnyNode): AnyNode {
  const kids: AnyNode[] = [];
  for (const child of node.children ?? []) {
    if (LEFT_OUT.has(child.type)) {
      // `<br>` in a table cell, for as long as the Markdown reader leaves it as HTML.
      if (/^<br/i.test(String(child["value"] ?? ""))) kids.push({ type: "break" });
      continue;
    }
    const reduced = reduce(child);
    if (UNWRAPPED.has(child.type)) kids.push(...(reduced.children ?? []));
    else kids.push(reduced);
  }
  const children: AnyNode[] = [];
  for (const k of kids) {
    const last = children.at(-1);
    if (k.type === "text" && last?.type === "text") last["value"] = String(last["value"]) + String(k["value"]);
    else children.push(k);
  }
  const { numberLabel: _number, ...rest } = node;
  const out: AnyNode = { ...rest, ...(node.children ? { children } : {}) };
  if (out.type === "caption") out.type = "paragraph";
  // `x^{2}` and `x^2` are one equation; which one is written is the business of @markforge/math.
  if (/math$/i.test(out.type)) out["value"] = String(out["value"]).replace(/\s+/g, "").replace(/([_^])\{(\w)\}/g, "$1$2");
  if (out.type === "paragraph" && textContent(out) === "[TOC]") return { type: "tableOfContents" };
  if (out.type === "table") {
    // One reader marks the header's cells and the other only counts its rows.
    children.forEach((row, i) => row.children?.forEach((cell) => (cell["isHeader"] = i < Number(out["headerRowCount"] ?? 0))));
  }
  return out;
}
const shape = (doc: MarkForgeDocument): string[] =>
  (reduce(doc.body as unknown as AnyNode).children ?? []).map((n) => outline(n) + (Array.isArray(n["align"]) && n["align"].some(Boolean) ? JSON.stringify(n["align"]) : ""));

describe("documents written by Word", () => {
  it("has a document to compare for every Markdown file", () => {
    expect(names.length).toBeGreaterThanOrEqual(15);
  });

  it.each(names)("%s reads as a person would write it", (name) => {
    const { document } = parseDocx(new Uint8Array(readFileSync(join(DIR, `${name}.docx`))), { path: `${name}.docx` });
    inferAll(document);
    expect(validateDocument(document).errors.slice(0, 3)).toEqual([]);
    const expected = parseMarkdown(readFileSync(join(DIR, `${name}.md`), "utf8"), { path: `${name}.md` }).document;
    expect(shape(document)).toEqual(shape(expected));
  });

  it.each(names)("%s names nobody", (name) => {
    const { document } = parseDocx(new Uint8Array(readFileSync(join(DIR, `${name}.docx`))), { path: `${name}.docx` });
    expect(document.metadata.authors ?? []).toEqual([]);
  });
});
