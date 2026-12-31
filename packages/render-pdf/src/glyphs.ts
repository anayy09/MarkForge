/**
 * Which characters the supplied fonts can draw, from their `cmap` tables.
 *
 * A character no font covers is taken from a font on the machine, or, in a browser, printed as
 * an empty box. The compiler reports neither, so it has to be found out beforehand.
 */
const cache = new WeakMap<Uint8Array, ReadonlySet<number> | undefined>();

/** The characters of `text` that none of the fonts has. Empty when no font can be read. */
export function missingCharacters(text: ReadonlySet<string>, fonts: readonly { bytes: Uint8Array }[]): string[] {
  const covered = fonts.map((f) => {
    if (!cache.has(f.bytes)) cache.set(f.bytes, readCoverage(f.bytes));
    return cache.get(f.bytes);
  }).filter((c) => c !== undefined);
  if (covered.length === 0) return [];
  return [...text].filter((c) => !/[\s\p{C}\p{M}]/u.test(c) && !covered.some((set) => set.has(c.codePointAt(0)!)));
}

function readCoverage(b: Uint8Array): ReadonlySet<number> | undefined {
  if (b.length < 12) return undefined;
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let cmap = -1;
  for (let i = 0; i < view.getUint16(4); i++) if (view.getUint32(12 + i * 16) === 0x636d6170) cmap = view.getUint32(12 + i * 16 + 8);
  if (cmap === -1) return undefined;

  const covered = new Set<number>();
  for (let i = 0; i < view.getUint16(cmap + 2); i++) {
    const table = cmap + view.getUint32(cmap + 4 + i * 8 + 4);
    const format = view.getUint16(table);
    if (format === 12) {
      for (let g = 0; g < view.getUint32(table + 12); g++) {
        const group = table + 16 + g * 12;
        for (let c = view.getUint32(group); c <= view.getUint32(group + 4); c++) covered.add(c);
      }
    } else if (format === 4) {
      const double = view.getUint16(table + 6);
      for (let s = 0; s < double; s += 2) {
        const end = view.getUint16(table + 14 + s);
        const start = view.getUint16(table + 16 + double + s);
        // The last segment is a terminator, not characters.
        for (let c = start; c <= end && c !== 0xffff; c++) covered.add(c);
      }
    }
  }
  return covered.size > 0 ? covered : undefined;
}
