/**
 * Bytes to text, for a file that may not be UTF-8.
 *
 * Word saves web pages as Windows-1252 and says so only in a `<meta>` tag, so the order is a
 * browser's: byte order mark, then what the page declares, then a guess that is reported.
 */
import { DiagnosticCode, type DiagnosticBag } from "@markforge/ir";

export function decodeHtml(bytes: Uint8Array, diagnostics: DiagnosticBag): string {
  const [a, b, c] = bytes;
  if (a === 0xef && b === 0xbb && c === 0xbf) return new TextDecoder("utf-8").decode(bytes);
  if (a === 0xff && b === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (a === 0xfe && b === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  // `<` followed by a zero byte: UTF-16 with its mark missing.
  if (a === 0x3c && b === 0) return new TextDecoder("utf-16le").decode(bytes);
  if (a === 0 && b === 0x3c) return new TextDecoder("utf-16be").decode(bytes);

  const head = new TextDecoder("windows-1252").decode(bytes.subarray(0, 8192));
  const label = /<meta[^>]*?charset\s*=\s*["']?\s*([\w:.-]+)/i.exec(head)?.[1]?.toLowerCase();
  // A page that could be read far enough to find "utf-16" is not UTF-16.
  if (label !== undefined && !/^utf-?(?:8|16)/.test(label)) {
    try {
      return new TextDecoder(label).decode(bytes);
      // degradation: benign: a name nobody knows falls through to the detection below.
    } catch {}
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    // degradation: emits MF-INPUT-0001
  } catch {
    diagnostics.info(
      DiagnosticCode.INPUT_ENCODING_ASSUMED,
      "The page does not say correctly how its text is stored, so it was read as Western European " +
        "(Windows-1252). If accented letters look wrong, save the page again as UTF-8.",
    );
    return new TextDecoder("windows-1252").decode(bytes);
  }
}
