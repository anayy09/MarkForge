/** How many pixels a picture has, from its header. The compiler unpacks each into several bytes. */

/** 50 million: the largest photo an ordinary camera takes. Twice that needs 700 MB of memory. */
export const MAX_PIXELS = 50_000_000;

/** Undefined when it is not a pixel picture this knows. */
export function pixelsOf(b: Uint8Array): number | undefined {
  if (b.length < 30) return undefined;
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const ascii = (at: number, n: number): string => String.fromCharCode(...b.subarray(at, at + n));
  if (ascii(1, 3) === "PNG") return view.getUint32(16) * view.getUint32(20);
  if (ascii(0, 4) === "GIF8") return view.getUint16(6, true) * view.getUint16(8, true);
  if (ascii(0, 4) === "RIFF" && ascii(8, 4) === "WEBP") {
    const kind = ascii(12, 4);
    if (kind === "VP8X") return (1 + (view.getUint32(24, true) & 0xffffff)) * (1 + (view.getUint16(27, true) | (b[29]! << 16)));
    if (kind === "VP8 ") return (view.getUint16(26, true) & 0x3fff) * (view.getUint16(28, true) & 0x3fff);
    const bits = view.getUint32(21, true);
    return ((bits & 0x3fff) + 1) * (((bits >> 14) & 0x3fff) + 1);
  }
  if (b[0] === 0xff && b[1] === 0xd8) {
    let most = 0;
    for (let at = 2; at + 9 < b.length; ) {
      const marker = b[at + 1]!;
      if (b[at] !== 0xff || marker === 0xff) { at += 1; continue; }
      // Every frame header, because which one a decoder believes is up to the decoder.
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) most = Math.max(most, view.getUint16(at + 5) * view.getUint16(at + 7));
      if (marker === 0xda) break;
      at += 2 + view.getUint16(at + 2);
    }
    return most;
  }
  return undefined;
}
