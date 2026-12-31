/** Pictures, stored once each and sized to fit where they stand. */
import { fromBase64, type AnyNode } from "@markforge/ir";
import { encodeEntities } from "@markforge/ooxml";
import type { RenderContext } from "./context.js";
import { relativeTo } from "./package-parts.js";

/** English Metric Units: 914,400 to the inch, so 9,525 to a CSS pixel and 635 to a twentieth of a point. */
const EMU_PER_PIXEL = 9525;
const EMU_PER_TWIP = 635;

const EXTENSIONS: Readonly<Record<string, string>> = {
  "image/png": "png", "image/jpeg": "jpeg", "image/jpg": "jpeg", "image/gif": "gif", "image/bmp": "bmp",
  "image/tiff": "tiff", "image/svg+xml": "svg", "image/webp": "webp", "image/x-emf": "emf", "image/emf": "emf",
  "image/x-wmf": "wmf", "image/wmf": "wmf",
};

/** A transparent dot, shown by programs that cannot read the SVG beside it. */
const BLANK_PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

/** The `w:drawing` run for an image, or nothing when the document does not hold its bytes. */
export function drawingFor(node: AnyNode, ctx: RenderContext, roomWidth: number): string | undefined {
  const resourceId = typeof node["resourceId"] === "string" ? node["resourceId"] : undefined;
  const resource = resourceId === undefined ? undefined : ctx.doc.resources?.[resourceId];
  const extension = EXTENSIONS[resource?.mediaType ?? ""];
  if (!resource || resourceId === undefined || extension === undefined || !resource.data) return undefined;

  const store = (key: string, data: string, ext: string, type: string): string => {
    let path = ctx.media.get(key);
    if (path === undefined) {
      path = ctx.pkg.addMedia(fromBase64(data), ext, type);
      ctx.media.set(key, path);
    }
    return ctx.rels.add("image", relativeTo(ctx.pkg.documentPath, path));
  };
  const own = store(resourceId, resource.data, extension, resource.mediaType);
  // Word shows an SVG only as the alternative to an ordinary picture.
  const isSvg = extension === "svg";
  const blip = isSvg ? store("blank", BLANK_PNG, "png", "image/png") : own;
  const svg = isSvg
    ? `<a:extLst><a:ext uri="{96DAC541-7B7A-43D3-8B79-37D633B846F1}"><asvg:svgBlip xmlns:asvg="http://schemas.microsoft.com/office/drawing/2016/SVG/main" r:embed="${own}"/></a:ext></a:extLst>`
    : "";

  const { cx, cy } = displaySize(node, resource, roomWidth * EMU_PER_TWIP, ctx.area.height * 0.9 * EMU_PER_TWIP);
  const id = ctx.nextDrawing++;
  const text = (key: string): string => (typeof node[key] === "string" ? encodeEntities(node[key] as string) : "");
  const title = text("title") === "" ? "" : ` title="${text("title")}"`;
  const name = `id="${id}" name="Picture ${id}" descr="${text("alt")}"${title}`;
  return (
    `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/>` +
    `<wp:docPr ${name}/><wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr>` +
    `<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic>` +
    `<pic:nvPicPr><pic:cNvPr ${name}/><pic:cNvPicPr/></pic:nvPicPr>` +
    `<pic:blipFill><a:blip r:embed="${blip}">${svg}</a:blip><a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
    `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>` +
    `</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`
  );
}

/**
 * The size asked for, or the picture's own, shrunk to fit and never enlarged. One side given
 * sets the other by proportion, as `<img width>` does in a browser.
 */
export function displaySize(
  node: AnyNode,
  natural: { widthPx?: number; heightPx?: number },
  roomWidth: number,
  roomHeight: number,
): { cx: number; cy: number } {
  const positive = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : undefined);
  const askedWidth = positive(node["widthPx"]);
  const askedHeight = positive(node["heightPx"]);
  // A format whose size could not be read is given a common photo shape.
  const naturalWidth = positive(natural.widthPx) ?? 384;
  const naturalHeight = positive(natural.heightPx) ?? (positive(natural.widthPx) !== undefined ? naturalWidth : 288);
  const ratio = naturalHeight / naturalWidth;
  const width = askedWidth ?? (askedHeight !== undefined ? askedHeight / ratio : naturalWidth);
  const height = askedHeight ?? width * ratio;
  const scale = Math.min(1, roomWidth / (width * EMU_PER_PIXEL), roomHeight / (height * EMU_PER_PIXEL));
  return {
    cx: Math.max(1, Math.round(width * EMU_PER_PIXEL * scale)),
    cy: Math.max(1, Math.round(height * EMU_PER_PIXEL * scale)),
  };
}
