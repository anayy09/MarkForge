/** Noticing what goes wrong when text is copied out of an AI chat. */

/** The marks `cleanAssistantText` in the Markdown reader removes. A test keeps the two in step. */
const CITATION = new RegExp(
  [
    String.raw`[ \t]?:contentReference\[oaicite:[^\]]*\](?:\{[^}\n]*\})?`,
    String.raw`[ \t]?\[oaicite:[^\]]*\](?:\{[^}\n]*\})?`,
    String.raw`[ \t]?\u3010[^\u3010\u3011\n]*(?:\u2020|source)[^\u3010\u3011\n]*\u3011`,
    String.raw`[ \t]?\ue200(?:file)?cite(?:\ue202[^\ue200\ue201\ue202\n]*)+\ue201`,
    String.raw`[ \t]?\b(?:file)?cite(?:turn\d+(?:search|view|news|file|image|academia)\d+)+\b`,
    String.raw`\[cite_start\]`,
    String.raw`[ \t]?\[cite:[ \d,]*\]`,
  ].join("|"),
  "g",
);

export type TextProblem = { kind: "marks"; count: number; example: string } | { kind: "lost" };

/** Longer than any answer. Looking through a book on every key would be felt. */
const MOST_LOOKED_AT = 400_000;

export function problemsInText(text: string): TextProblem[] {
  if (text.length > MOST_LOOKED_AT) return [];
  const found = text.match(CITATION);
  return [
    ...(found ? [{ kind: "marks" as const, count: found.length, example: found[0].trim() }] : []),
    ...(hasLostFormatting(text) ? [{ kind: "lost" as const }] : []),
  ];
}

export const withoutCitationMarks = (text: string): string => text.replace(CITATION, "");

const HAS_MARKDOWN = /^ {0,3}(?:#{1,6} \S|[-*+] \S|\d{1,9}[.)] \S|> |```|~~~|\|.*\|)|\*\*\S|\]\(|\$\$/m;

/**
 * Lines that Markdown would run together into one paragraph, with nothing in the text to say what
 * they were. Selecting an answer on the page and copying it does this, where the copy button
 * under the answer would have given Markdown.
 *
 * One long line is not enough to go by: an ordinary paragraph looks the same.
 */
export function hasLostFormatting(text: string): boolean {
  if (HAS_MARKDOWN.test(text)) return false;
  return text.split(/\n[ \t]*\n/).some((block) => {
    const lines = block.split("\n").filter((l) => l.trim() !== "");
    const isTable = lines.filter((l) => /\S\t+\S/.test(l)).length >= 2;
    // Wrapped prose has long lines. Headings, items and cells are short.
    const short = lines.filter((l) => l.trim().length < 60).length;
    return isTable || (lines.length >= 4 && short >= 3);
  });
}
