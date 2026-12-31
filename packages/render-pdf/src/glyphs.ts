/**
 * What the supplied fonts can draw and how wide each letter comes out, read from the fonts.
 *
 * A character no font covers is taken from a font on the machine, or, in a browser, printed as
 * an empty box. The compiler reports neither, so it has to be found out beforehand.
 */
import { roughWidth, type LetterWidth } from "@markforge/ir";

type Fonts = readonly { bytes: Uint8Array }[];

interface Face {
  /** Character to its width in ems. */
  widths: ReadonlyMap<number, number>;
  isBold: boolean;
  isItalic: boolean;
  isCode: boolean;
}

const cache = new WeakMap<Uint8Array, Face | undefined>();

function facesOf(fonts: Fonts): Face[] {
  return fonts.map((f) => {
    if (!cache.has(f.bytes)) cache.set(f.bytes, readFace(f.bytes));
    return cache.get(f.bytes);
  }).filter((face) => face !== undefined);
}

/** The characters of `text` that none of the fonts has. Empty when no font can be read. */
export function missingCharacters(text: ReadonlySet<string>, fonts: Fonts): string[] {
  const faces = facesOf(fonts);
  if (faces.length === 0) return [];
  return [...text].filter((c) => !/[\s\p{C}\p{M}]/u.test(c) && !faces.some((face) => face.widths.has(c.codePointAt(0)!)));
}

/** The width of a letter in these fonts, or a generous guess for one they do not have. */
export function letterWidths(fonts: Fonts): LetterWidth {
  const faces = facesOf(fonts);
  const upright = faces.filter((f) => !f.isItalic);
  const inOrder = (isFirst: (f: Face) => boolean): Face[] => [...upright.filter(isFirst), ...faces];
  const code = inOrder((f) => f.isCode);
  const bold = inOrder((f) => f.isBold && !f.isCode);
  const plain = inOrder((f) => !f.isBold && !f.isCode);
  return (letter, style) => {
    const at = letter.codePointAt(0)!;
    if (/\p{M}|\p{Cf}/u.test(letter)) return 0;
    const face = (style.isCode ? code : style.isBold ? bold : plain).find((f) => f.widths.has(at));
    return face?.widths.get(at) ?? roughWidth(letter, style) * 1.15;
  };
}

function readFace(b: Uint8Array): Face | undefined {
  if (b.length < 12) return undefined;
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const tables = new Map<string, number>();
  for (let i = 0; i < view.getUint16(4); i++) {
    const entry = 12 + i * 16;
    tables.set(String.fromCharCode(...b.subarray(entry, entry + 4)), view.getUint32(entry + 8));
  }
  const [cmap, head, hhea, hmtx, post] = ["cmap", "head", "hhea", "hmtx", "post"].map((name) => tables.get(name));
  if (cmap === undefined || head === undefined || hhea === undefined || hmtx === undefined) return undefined;

  const unitsPerEm = view.getUint16(head + 18);
  // The glyphs after the last one listed are all as wide as it.
  const lastListed = view.getUint16(hhea + 34) - 1;
  const widthOf = (glyph: number): number => view.getUint16(hmtx + Math.min(glyph, lastListed) * 4) / unitsPerEm;

  const widths = new Map<number, number>();
  for (let i = 0; i < view.getUint16(cmap + 2); i++) {
    const table = cmap + view.getUint32(cmap + 4 + i * 8 + 4);
    const format = view.getUint16(table);
    if (format === 12) {
      for (let g = 0; g < view.getUint32(table + 12); g++) {
        const group = table + 16 + g * 12;
        const start = view.getUint32(group);
        for (let c = start; c <= view.getUint32(group + 4); c++) widths.set(c, widthOf(view.getUint32(group + 8) + c - start));
      }
    } else if (format === 4) {
      const double = view.getUint16(table + 6);
      for (let s = 0; s < double; s += 2) {
        const end = view.getUint16(table + 14 + s);
        const start = view.getUint16(table + 16 + double + s);
        const delta = view.getUint16(table + 16 + 2 * double + s);
        const rangeAt = table + 16 + 3 * double + s;
        const range = view.getUint16(rangeAt);
        // The last segment is a terminator, not characters.
        for (let c = start; c <= end && c !== 0xffff; c++) {
          const listed = range === 0 ? c : view.getUint16(rangeAt + range + (c - start) * 2);
          widths.set(c, widthOf(listed === 0 ? 0 : (listed + delta) & 0xffff));
        }
      }
    }
  }
  if (widths.size === 0) return undefined;
  const style = view.getUint16(head + 44);
  return { widths, isBold: (style & 1) !== 0, isItalic: (style & 2) !== 0, isCode: post !== undefined && view.getUint32(post + 12) !== 0 };
}
