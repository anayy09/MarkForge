/**
 * Word fields: the instruction, and what to do with the text Word last computed for it.
 *
 * A field is `begin, instruction, separate, result, end`, each a separate `w:fldChar`, spread
 * over runs and sometimes over paragraphs. `w:fldSimple` is the same thing in one element.
 */
import type { Piece } from "./pieces.js";

export interface OpenField {
  instruction: string;
  /** False until `separate`: until then the text is the instruction, not content. */
  inResult: boolean;
  /** Where the result started, so the end can wrap it. */
  target: Piece[];
  from: number;
}

export type FieldKind =
  | { type: "link"; url: string; anchor?: string; title?: string }
  | { type: "reference"; bookmark: string }
  | { type: "noteReference"; bookmark: string }
  | { type: "contents"; minLevel?: number; maxLevel?: number }
  | { type: "captionList" }
  /** The result is as good as the field: a caption number, a citation, a form value. */
  | { type: "text" }
  /** The result is a snapshot that Word would have updated, such as a page number or a date. */
  | { type: "snapshot"; name: string };

export function fieldKind(instruction: string): FieldKind {
  const words = tokenize(instruction);
  const name = (words[0]?.text ?? "").toUpperCase();
  const args = words.slice(1);
  const option = (flag: string): string | undefined => {
    const at = args.findIndex((w) => !w.quoted && w.text.toLowerCase() === flag);
    const next = at === -1 ? undefined : args[at + 1];
    return next !== undefined && (next.quoted || !next.text.startsWith("\\")) ? next.text : undefined;
  };
  const first = args[0] !== undefined && (args[0].quoted || !args[0].text.startsWith("\\")) ? args[0].text : undefined;

  switch (name) {
    case "HYPERLINK": {
      const anchor = option("\\l");
      const title = option("\\o");
      return {
        type: "link",
        url: first ?? "",
        ...(anchor !== undefined ? { anchor } : {}),
        ...(title !== undefined ? { title } : {}),
      };
    }
    case "REF":
      return first === undefined ? { type: "text" } : { type: "reference", bookmark: first };
    case "NOTEREF":
      return first === undefined ? { type: "text" } : { type: "noteReference", bookmark: first };
    case "TOC": {
      if (option("\\c") !== undefined || option("\\a") !== undefined) return { type: "captionList" };
      const range = /^\s*(\d)\s*-\s*(\d)\s*$/.exec(option("\\o") ?? option("\\u") ?? "");
      return {
        type: "contents",
        ...(range ? { minLevel: Number(range[1]), maxLevel: Number(range[2]) } : {}),
      };
    }
    case "PAGE":
    case "NUMPAGES":
    case "SECTIONPAGES":
    case "PAGEREF":
    case "DATE":
    case "TIME":
    case "PRINTDATE":
    case "SAVEDATE":
    case "FILENAME":
      return { type: "snapshot", name };
    default:
      return { type: "text" };
  }
}

/** Splits an instruction into words, honouring quotes and Word's doubled backslashes. */
function tokenize(instruction: string): { text: string; quoted: boolean }[] {
  const out: { text: string; quoted: boolean }[] = [];
  for (const m of instruction.matchAll(/"((?:\\.|[^"\\])*)"|(\S+)/g)) {
    if (m[1] !== undefined) out.push({ text: m[1].replace(/\\(["\\])/g, "$1"), quoted: true });
    else out.push({ text: m[2]!, quoted: false });
  }
  return out;
}
