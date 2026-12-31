import {
  FORMATS,
  INPUT_FORMATS,
  formatFromName,
  type Format,
} from "@/lib/formats";

/**
 * Deciding what a file is, and saying something useful when it cannot be used.
 *
 * Every message here is read by the person who dropped the file, so each says what is wrong and
 * what to do about it.
 */

const PICTURE = /\.(png|jpe?g|gif|webp|bmp|svg|tiff?|emf|wmf)$/i;

/** Folders and files an archive carries that nobody means to convert. */
const NOISE = /(^|\/)(__MACOSX|node_modules|\.git)(\/|$)|(^|\/)(\.[^/]*|~\$[^/]*|Thumbs\.db|desktop\.ini)$/i;

export interface Sorted<T> {
  documents: T[];
  pictures: T[];
  zips: T[];
  other: T[];
}

/** Splits what was dropped into documents, their pictures, archives, and everything else. */
export function sortFiles<T extends { path: string }>(files: readonly T[]): Sorted<T> {
  const out: Sorted<T> = { documents: [], pictures: [], zips: [], other: [] };
  for (const f of files) {
    const path = f.path.replace(/\\/g, "/");
    if (NOISE.test(path)) continue;
    const format = formatFromName(path);
    if (format && isOffered(format)) out.documents.push(f);
    else if (PICTURE.test(path)) out.pictures.push(f);
    else if (/\.zip$/i.test(path)) out.zips.push(f);
    else out.other.push(f);
  }
  return out;
}

const isOffered = (f: Format): boolean => (INPUT_FORMATS as readonly Format[]).includes(f);

/** "Markdown, Word (.docx) or PDF" */
export function readableFormats(): string {
  const names = INPUT_FORMATS.map((f) => FORMATS[f].label);
  return names.length > 1
    ? `${names.slice(0, -1).join(", ")} or ${names[names.length - 1]}`
    : (names[0] ?? "");
}

/** What to tell someone whose file this app does not take. */
export function adviceFor(path: string): string {
  const name = path.split(/[\\/]/).pop() ?? path;
  const ext = /\.([^.]+)$/.exec(name)?.[1]?.toLowerCase() ?? "";
  if (ext === "doc" || ext === "dot") return OLD_WORD(name);
  if (["rtf", "odt", "pages", "wps", "docm", "gdoc"].includes(ext)) {
    return `"${name}" is not a file this page can read. Save or export it as a Word document (.docx) from the program that made it, then drop that here.`;
  }
  const format = formatFromName(name);
  if (format) {
    return `${FORMATS[format].label} files cannot be converted here yet. This page reads ${readableFormats()}.`;
  }
  return `"${name}" is not a file this page can read. It reads ${readableFormats()}.`;
}

const OLD_WORD = (name: string) =>
  `"${name}" is in the older Word format (.doc). Open it in Word, save it as a Word Document (.docx), then drop that here.`;

/**
 * Looks at the first bytes before the engine does.
 *
 * Word writes a password-protected .docx, and the old .doc, in the same OLE container. Neither
 * is a zip, so the reader can only say that the archive is damaged, which is untrue.
 */
export function problemWith(name: string, format: Format, bytes: Uint8Array): string | undefined {
  if (bytes.length === 0) return `"${name}" is empty.`;

  const starts = (...head: number[]) => head.every((b, i) => bytes[i] === b);
  if (format === "docx" || format === "pptx" || format === "xlsx") {
    if (starts(0xd0, 0xcf, 0x11, 0xe0)) {
      return hasUtf16(bytes, "EncryptedPackage")
        ? `"${name}" is protected with a password. Open it in Word, remove the password, save it, then drop it here again.`
        : OLD_WORD(name);
    }
    if (!starts(0x50, 0x4b)) {
      return `"${name}" is named like a ${FORMATS[format].label} file, but it is something else or it is damaged. Open it in the program that made it and save it again.`;
    }
  }
  if (format === "pdf" && !hasPdfHeader(bytes)) {
    return `"${name}" is named like a PDF, but it is something else or it is damaged.`;
  }
  if (FORMATS[format].text && (starts(0x50, 0x4b, 3, 4) || starts(0xd0, 0xcf, 0x11, 0xe0))) {
    return `"${name}" is named like a text file, but it is something else. If it is a Word document, change its ending to .docx.`;
  }
  return undefined;
}

/** The header may follow a few stray bytes, and every PDF reader accepts that. */
function hasPdfHeader(bytes: Uint8Array): boolean {
  return new TextDecoder("latin1").decode(bytes.subarray(0, 1024)).includes("%PDF-");
}

function hasUtf16(bytes: Uint8Array, text: string): boolean {
  const needle = Array.from(text).flatMap((c) => [c.charCodeAt(0), 0]);
  outer: for (let i = 0; i + needle.length <= bytes.length; i++) {
    for (let j = 0; j < needle.length; j++) if (bytes[i + j] !== needle[j]) continue outer;
    return true;
  }
  return false;
}

export interface DecodedText {
  text: string;
  /** Set when the file was not UTF-8 and its encoding had to be worked out. */
  notice?: string;
}

/**
 * Text, whatever the editor that saved it used.
 *
 * Decoding everything as UTF-8 turns a file saved by an older Windows program into replacement
 * characters, and those are then what the user edits and converts.
 */
export function decodeText(bytes: Uint8Array): DecodedText {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return { text: new TextDecoder("utf-16le").decode(bytes) };
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return { text: new TextDecoder("utf-16be").decode(bytes) };
  try {
    return { text: new TextDecoder("utf-8", { fatal: true }).decode(bytes) };
  } catch {
    return {
      text: new TextDecoder("windows-1252").decode(bytes),
      notice:
        "This file was not saved as Unicode text, so its letters were read the way older Windows programs write them. Check any accented letters.",
    };
  }
}
