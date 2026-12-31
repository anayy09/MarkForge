/** Shared by the PDF tests: small documents, a real compiler, and the text of the result. */
import { readFileSync } from "node:fs";
import type { AnyNode, MarkForgeDocument } from "@markforge/ir";
import { renderPdf, type PdfFont, type PdfRenderResult } from "../src/index.js";

const { NodeCompiler } = await import("@myriaddreamin/typst-ts-node-compiler");
const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");

export const fonts: PdfFont[] = [
  "LibertinusSerif-Regular.otf", "LibertinusSerif-Bold.otf", "LibertinusSerif-Italic.otf", "LibertinusSerif-BoldItalic.otf",
  "LibertinusMath-Regular.otf", "DejaVuSansMono.ttf",
].map((file) => ({ family: file, bytes: new Uint8Array(readFileSync(new URL(`../../../fonts/${file}`, import.meta.url))) }));

const compiler = NodeCompiler.create({ fontArgs: [{ fontBlobs: fonts.map((f) => Buffer.from(f.bytes)) }] });
export const compile = (source: string): Uint8Array => new Uint8Array(compiler.pdf({ mainFileContent: source }));

export const node = (type: string, fields: Record<string, unknown> = {}, children?: AnyNode[]): AnyNode =>
  ({ type, ...fields, ...(children ? { children } : {}) }) as unknown as AnyNode;
export const text = (value: string): AnyNode => node("text", { value });
export const para = (...children: (AnyNode | string)[]): AnyNode =>
  node("paragraph", {}, children.map((c) => (typeof c === "string" ? text(c) : c)));

export const doc = (children: AnyNode[], rest: Partial<MarkForgeDocument> = {}): MarkForgeDocument =>
  ({ body: { type: "root", children }, metadata: {}, resources: {}, ...rest }) as unknown as MarkForgeDocument;

export const render = (d: MarkForgeDocument): Promise<PdfRenderResult> => renderPdf(d, { compile, fonts });

export interface PdfPage {
  /** Text in reading order, one entry for each run. */
  items: { text: string; x: number; y: number; width: number; font: string }[];
  links: { url?: string; dest?: unknown }[];
  imageCount: number;
}

export async function readPdf(bytes: Uint8Array): Promise<PdfPage[]> {
  const pdf = await getDocument({ data: bytes.slice(), verbosity: 0, useSystemFonts: false }).promise;
  const pages: PdfPage[] = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    const content = await page.getTextContent();
    const operators = await page.getOperatorList();
    pages.push({
      items: content.items.flatMap((item) => ("str" in item ? [{ text: item.str, x: item.transform[4] as number, y: item.transform[5] as number, width: item.width as number, font: item.fontName }] : [])),
      links: ((await page.getAnnotations()) as { subtype: string; url?: string; dest?: unknown }[]).filter((a) => a.subtype === "Link").map(({ url, dest }) => ({ ...(url ? { url } : {}), ...(dest ? { dest } : {}) })),
      imageCount: operators.fnArray.filter((f) => f === 85 || f === 82).length,
    });
  }
  await pdf.destroy();
  return pages;
}

/** Everything printed, without spaces or page numbers, which layout is free to change. */
export async function printed(d: MarkForgeDocument): Promise<string> {
  const pages = await readPdf((await render(d)).bytes);
  return pages.map((p) => p.items.filter((i) => i.y > 50).map((i) => i.text).join("")).join("").replace(/\s+/g, "");
}
