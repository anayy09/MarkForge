/**
 * Pictures made to break the PDF compiler. It is native code: a picture it cannot take ends the
 * process or keeps it busy for minutes, so each of these has to be stopped before it gets there.
 */
import { deflateSync } from "node:zlib";
import { base64, type MarkForgeDocument } from "@markforge/ir";
import { describe, expect, it } from "vitest";
import { tameSvg } from "../src/svg.js";
import { doc, node, para, printed, render } from "./helpers.js";

const svg = (inside: string): string => `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200">${inside}</svg>`;
const withPicture = (bytes: Uint8Array, mediaType: string): MarkForgeDocument =>
  doc([para(node("image", { resourceId: "r0", alt: "chart" }))], {
    resources: { r0: { resourceId: "r0", mediaType, contentHash: "0", byteLength: bytes.length, data: base64(bytes), widthPx: 200, heightPx: 200 } },
  } as unknown as Partial<MarkForgeDocument>);
const withSvg = (markup: string): MarkForgeDocument => withPicture(new TextEncoder().encode(markup), "image/svg+xml");
const problem = (markup: string): string | undefined => {
  const result = tameSvg(markup);
  return "problem" in result ? result.problem : undefined;
};

function png(width: number, height: number): Uint8Array {
  const chunk = (type: string, data: Buffer): Buffer => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    return Buffer.concat([length, Buffer.from(type), data, Buffer.alloc(4)]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2], 8);
  return new Uint8Array(Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), chunk("IHDR", header), chunk("IDAT", deflateSync(Buffer.alloc(100))), chunk("IEND", Buffer.alloc(0))]));
}

describe("pictures made to break the compiler", () => {
  const uses = Array.from({ length: 9 }, (_, i) => `<g id="g${i + 1}">${`<use href="#g${i}"/>`.repeat(10)}</g>`).join("");
  const chain = Array.from({ length: 5000 }, (_, i) => `<g id="g${i}"><use href="#g${i + 1}"/></g>`).join("");
  it.each([
    ["12000 levels", svg("<g>".repeat(12_000) + "<rect/>" + "</g>".repeat(12_000))],
    ["a billion copies", svg(`<defs><g id="g0"><rect/></g>${uses}</defs><use href="#g9"/>`)],
    ["copies through a pattern", svg(`<g id="g0"><rect/></g>${uses}<rect fill="url( '#g9' )"/>`)],
    ["a chain of copies", svg(chain)],
    ["200000 shapes", svg("<rect/>".repeat(200_000))],
    ["entities", `<!DOCTYPE svg [<!ENTITY f "<filter id='f'/>">]>${svg("&f;")}`],
    ["a deep drawing inside the drawing", svg(`<image href="data:image/svg+xml;base64,${base64(new TextEncoder().encode(svg("<g>".repeat(12_000) + "</g>".repeat(12_000))))}"/>`)],
    ["a filter written with an escape", svg('<rect style="f\\69lter:blur(9px)"/>')],
  ])("refuses %s", async (_what, markup) => {
    const started = Date.now();
    expect(problem(markup)).toMatch(/too complex/);
    expect(await printed(withSvg(markup))).toBe("[chart]");
    expect(Date.now() - started).toBeLessThan(5000);
  });

  it("refuses a photo that unpacks to hundreds of megabytes, also inside a drawing", async () => {
    const bomb = png(10_000, 10_000);
    const result = await render(withPicture(bomb, "image/png"));
    expect(result.diagnostics.all()[0]?.message).toBe('A PNG picture ("chart") is too large for a PDF, so its description is shown instead. Make it smaller than 50 megapixels.');
    expect(problem(svg(`<image href="data:image/png;base64,${base64(bomb)}"/>`))).toMatch(/too large/);
  });

  it("takes filters out and draws the rest", async () => {
    const markup = svg(
      '<style>.a { fill: red; filter: blur(50px) } /* filter: x */ .b{filter:url(#f)}</style>' +
        '<filter id="f" width="99999" height="99999"><feTurbulence numOctaves="1000"/><feImage href="C:/x.png"/></filter>' +
        '<rect class="a" filter="url(#f)" width="50" height="50"/><rect style="fill:blue; filter:url(#f)"/><rect style="&#102;ilter:blur(9px)"/><text>Low-pass filter: on</text>',
    );
    const result = tameSvg(markup);
    expect(result).toHaveProperty("markup");
    const { markup: tamed } = result as { markup: string };
    expect(tamed.replace("Low-pass filter: on", "")).not.toMatch(/filter|feTurb|feImage/);
    expect(tamed).toContain("Low-pass filter: on");
    expect(tamed).toContain("fill: red");
    const started = Date.now();
    expect((await render(withSvg(markup))).diagnostics.lossy()).toEqual([]);
    expect(Date.now() - started).toBeLessThan(5000);
  });

  it("does not let a drawing name a file or a site", () => {
    const { markup } = tameSvg(svg('<image href="file:///C:/secret.png"/><image xlink:href="https://example.com/a.png" x="&quot;1&quot;"/>')) as { markup: string };
    expect(markup).toBe(svg('<image/><image x="&quot;1&quot;"/>'));
  });

  it("reads a tag made to be slow at once", () => {
    const started = Date.now();
    problem(svg(`<rect ${"a".repeat(1_000_000)}/>`));
    problem(svg(`<rect ${"a ".repeat(500_000)}/>`));
    problem(svg(`<style>${"filter ".repeat(200_000)}</style>`));
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it("leaves an ordinary drawing as it is", () => {
    const plain = `<?xml version="1.0"?>${svg('<!-- note --><defs><linearGradient id="g"><stop offset="0"/></linearGradient></defs><rect fill="url(#g)" x="1"/><text>a &amp; b</text>')}`;
    expect(tameSvg(plain)).toEqual({ markup: plain.replace("<!-- note -->", "") });
  });
});
