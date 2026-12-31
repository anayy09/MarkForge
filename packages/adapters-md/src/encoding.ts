/**
 * Turning the bytes of a text file into text.
 *
 * Decoding everything as UTF-8 turned files saved by older Windows programs, and by PowerShell's
 * `>`, into garbage and called it a success.
 */
import { DiagnosticCode, type DiagnosticBag } from "@markforge/ir";

/** File types people drop by mistake. Named, because "not text" does not say what to do. */
const SIGNATURES: [bytes: number[], what: string][] = [
  [[0x50, 0x4b, 0x03, 0x04], "a ZIP-based file, such as a Word, Excel or PowerPoint document"],
  [[0x25, 0x50, 0x44, 0x46], "a PDF"],
  [[0xd0, 0xcf, 0x11, 0xe0], "an older Office document"],
  [[0x89, 0x50, 0x4e, 0x47], "a picture"],
  [[0xff, 0xd8, 0xff], "a picture"],
  [[0x47, 0x49, 0x46, 0x38], "a picture"],
];

/** Decodes a Markdown or text file. Throws, in plain words, for a file that is not text. */
export function decodeText(bytes: Uint8Array, diagnostics?: DiagnosticBag): string {
  for (const [signature, what] of SIGNATURES) {
    if (signature.every((b, i) => bytes[i] === b)) {
      throw new Error(`This is not a Markdown file: it looks like ${what}. Choose the matching input format, or pick a text file.`);
    }
  }
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);

  // UTF-16 without its marker lands here too: every ASCII letter in it carries a zero byte.
  const zeros = bytes.reduce((n, b) => n + (b === 0 ? 1 : 0), 0);
  if (zeros > 0 && zeros * 100 > bytes.length) {
    throw new Error("This does not look like a text file. If it is one, open it in a text editor and save it as UTF-8, then try again.");
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    // degradation: emits MF-INPUT-0001
  } catch {
    diagnostics?.add({
      code: DiagnosticCode.INPUT_ENCODING_ASSUMED,
      severity: "warning",
      lossy: false,
      message:
        "The file is not saved as UTF-8, so it was read as Windows Western European text. If accented " +
        "letters or symbols look wrong, save the file as UTF-8 and convert it again.",
    });
    return new TextDecoder("windows-1252").decode(bytes);
  }
}
