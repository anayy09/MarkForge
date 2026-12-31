import { readFileSync } from "node:fs";
import { expect } from "vitest";
import { emptyDocument, type AnyNode, type MarkForgeDocument } from "@markforge/ir";
import { parseMarkdown } from "@markforge/adapters-md";
import { OpcPackage, attr, checkDocxIntegrity, childElements, childNamed, descendantsNamed, textOf, val, type XmlElement } from "@markforge/ooxml";
import { renderDocx, type DocxRenderOptions } from "../src/index.js";

/** Saved by Word itself: letterhead on the first page, page numbers, a list and a note of its own. */
export const wordTemplate = (): Uint8Array => new Uint8Array(readFileSync(new URL("../../../fixtures/docx/word-made-template.dotx", import.meta.url)));

export const text = (value: string): AnyNode => ({ type: "text", value });
export const p = (...children: AnyNode[]): AnyNode => ({ type: "paragraph", children });
export const docOf = (...children: AnyNode[]): MarkForgeDocument => {
  const doc = emptyDocument();
  doc.body = { type: "root", children } as never;
  return doc;
};

export interface Rendered {
  pkg: OpcPackage;
  body: XmlElement;
  paragraphs: Para[];
  diagnostics: { code: string; severity: string; message: string; lossy: boolean }[];
  /** The whole `document.xml`. */
  xml: string;
}

export interface Para {
  style: string | undefined;
  text: string;
  /** `numId:level` of its own numbering. */
  number: string | undefined;
  left: number | undefined;
  el: XmlElement;
}

/** Renders, and checks on every call that Word would open the result. */
export function render(source: string | MarkForgeDocument, options: DocxRenderOptions = {}): Rendered {
  const doc = typeof source === "string" ? parseMarkdown(source).document : source;
  const { bytes, diagnostics } = renderDocx(doc, { onMissingStyle: "synthesize", ...options });
  expect(checkDocxIntegrity(bytes)).toEqual([]);
  const pkg = OpcPackage.open(bytes);
  const root = pkg.xml("word/document.xml")!;
  const body = childNamed(root, "body")!;
  return { pkg, body, paragraphs: paragraphsOf(body), diagnostics: diagnostics.all(), xml: pkg.text("word/document.xml")! };
}

export const paragraphsOf = (el: XmlElement): Para[] =>
  descendantsNamed(el, "p").map((para) => {
    const pPr = childNamed(para, "pPr");
    const numPr = pPr ? childNamed(pPr, "numPr") : undefined;
    const ind = pPr ? childNamed(pPr, "ind") : undefined;
    return {
      style: pPr ? val(childNamed(pPr, "pStyle")) : undefined,
      text: descendantsNamed(para, "t").map(textOf).join(""),
      number: numPr ? `${val(childNamed(numPr, "numId"))}:${val(childNamed(numPr, "ilvl"))}` : undefined,
      left: ind ? Number(attr(ind, "left")) : undefined,
      el: para,
    };
  });

/** One property of a style, read from the output's own style sheet. */
export function styleElement(r: Rendered, id: string): XmlElement {
  return childElements(r.pkg.xml("word/styles.xml")!).find((s) => attr(s, "styleId") === id)!;
}
