/** Pictures as Typst code, from their bytes alone. */
import { fromBase64, type Resource } from "@markforge/ir";
import { call, str } from "./code.js";
import { MAX_PIXELS, pixelsOf } from "./pixels.js";
import { tameSvg } from "./svg.js";

/** CSS pixels to points. */
const POINTS_PER_PIXEL = 0.75;

export interface Picture {
  /** The picture itself, as an expression of type `bytes`. */
  data: string;
  widthPt: number;
  heightPt: number;
}

export const UNREADABLE = { problem: "is damaged or in a format a PDF cannot hold", advice: "Saving it as PNG usually helps." };

/** The picture, or why it cannot be drawn, as the end of the sentence "The picture ...". */
export function readPicture(resource: Resource): Picture | { problem: string; advice: string } {
  if (!resource.data) return UNREADABLE;
  const bytes = fromBase64(resource.data);
  if (resource.mediaType === "image/svg+xml") {
    const tamed = tameSvg(new TextDecoder().decode(bytes));
    if ("problem" in tamed) return { problem: tamed.problem, advice: UNREADABLE.advice };
    return { data: `bytes(${str(tamed.markup)})`, ...sizeOf(resource, false) };
  }
  if (!isComplete(bytes, resource.mediaType)) return UNREADABLE;
  if ((pixelsOf(bytes) ?? 0) > MAX_PIXELS) return { problem: "is too large for a PDF", advice: "Make it smaller than 50 megapixels." };
  const turn = resource.mediaType === "image/jpeg" ? jpegTurn(bytes) : 0;
  const size = sizeOf(resource, turn % 180 !== 0);
  // Typst takes bytes as an array of numbers, which costs 140 times their size in memory: 5 MB of
  // photos need 700 MB. As base64 inside an SVG they are one string, and end up in the PDF
  // unchanged.
  const w = turn % 180 === 0 ? size.widthPt : size.heightPt;
  const h = turn % 180 === 0 ? size.heightPt : size.widthPt;
  const transform = { 0: "", 90: ` transform="translate(${h} 0) rotate(90)"`, 180: ` transform="translate(${w} ${h}) rotate(180)"`, 270: ` transform="translate(0 ${w}) rotate(270)"` }[turn];
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size.widthPt}" height="${size.heightPt}">` +
    `<image width="${w}" height="${h}" preserveAspectRatio="none"${transform} href="data:${resource.mediaType};base64,${resource.data.replace(/[^A-Za-z0-9+/=]/g, "")}"/></svg>`;
  return { data: `bytes(${str(svg)})`, ...size };
}

function sizeOf(resource: Resource, isTurned: boolean): { widthPt: number; heightPt: number } {
  const width = round((resource.widthPx ?? 400) * POINTS_PER_PIXEL);
  const height = round((resource.heightPx ?? 300) * POINTS_PER_PIXEL);
  return isTurned ? { widthPt: height, heightPt: width } : { widthPt: width, heightPt: height };
}

const round = (n: number): number => Math.max(1, Math.round(n * 100) / 100);

/** The size to draw at: what the document asks for, made to fit, with its proportions kept. */
export function fitted(picture: Picture, wanted: { widthPx?: number; heightPx?: number }, limit: { width: number; height: number }): { width: number; height: number } {
  const ratio = picture.heightPt / picture.widthPt;
  let width = wanted.widthPx !== undefined && wanted.widthPx > 0 ? wanted.widthPx * POINTS_PER_PIXEL : undefined;
  let height = wanted.heightPx !== undefined && wanted.heightPx > 0 ? wanted.heightPx * POINTS_PER_PIXEL : undefined;
  width ??= height === undefined ? picture.widthPt : height / ratio;
  height ??= width * ratio;
  const scale = Math.min(1, limit.width / width, limit.height / height);
  return { width: round(width * scale), height: round(height * scale) };
}

export const drawPicture = (name: string, size: { width: number; height: number }, alt: string): string =>
  call("image", { format: '"svg"', fit: '"contain"', width: `${size.width}pt`, height: `${size.height}pt`, alt: alt === "" ? undefined : str(alt) }, name);

/**
 * Whether the file has its end. Typst draws nothing at all for a picture it cannot decode, so a
 * download that stopped halfway would vanish without a word.
 */
function isComplete(b: Uint8Array, mediaType: string): boolean {
  const ascii = (at: number, n: number): string => String.fromCharCode(...b.subarray(at, at + n));
  switch (mediaType) {
    case "image/png":
      return ascii(1, 3) === "PNG" && b.length > 20 && findLast(b, "IEND") !== -1;
    case "image/jpeg":
      // The end mark cannot occur inside picture data, and a thumbnail's comes before the picture.
      return b[0] === 0xff && b[1] === 0xd8 && lastPair(b, 0xd9) > lastPair(b, 0xda);
    case "image/gif":
      return ascii(0, 4) === "GIF8" && b.findLast((byte) => byte !== 0) === 0x3b;
    case "image/webp":
      return ascii(8, 4) === "WEBP" && b.length >= new DataView(b.buffer, b.byteOffset).getUint32(4, true);
    default:
      return false;
  }
}

function findLast(b: Uint8Array, word: string): number {
  const codes = [...word].map((c) => c.charCodeAt(0));
  for (let i = b.length - codes.length; i >= 0; i--) if (codes.every((c, j) => b[i + j] === c)) return i;
  return -1;
}

/** Last position of a JPEG marker. */
function lastPair(b: Uint8Array, marker: number): number {
  for (let i = b.length - 2; i >= 0; i--) if (b[i] === 0xff && b[i + 1] === marker) return i;
  return -1;
}

/** Phones store a photo as the sensor saw it and note which way is up. */
function jpegTurn(b: Uint8Array): 0 | 90 | 180 | 270 {
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  for (let at = 2; at + 4 < b.length && b[at] === 0xff; at += 2 + view.getUint16(at + 2)) {
    if (b[at + 1] === 0xda) break;
    if (b[at + 1] !== 0xe1 || at + 18 > b.length || view.getUint32(at + 4) !== 0x45786966) continue;
    const tiff = at + 10;
    const little = view.getUint16(tiff) === 0x4949;
    const directory = tiff + view.getUint32(tiff + 4, little);
    if (directory + 2 > b.length) break;
    const count = view.getUint16(directory, little);
    for (let i = 0; i < count; i++) {
      const entry = directory + 2 + i * 12;
      if (entry + 12 > b.length) break;
      if (view.getUint16(entry, little) !== 0x0112) continue;
      return ({ 3: 180, 6: 90, 8: 270 } as const)[view.getUint16(entry + 8, little) as 3 | 6 | 8] ?? 0;
    }
  }
  return 0;
}
