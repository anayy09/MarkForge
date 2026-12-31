/**
 * Clean-up for text copied out of an AI assistant. Opt-in: every rule here changes what the
 * author's file literally says.
 */

const MARKERS = [
  /[ \t]?:contentReference\[oaicite:[^\]]*\](?:\{[^}\n]*\})?/g,
  /[ \t]?\[oaicite:[^\]]*\](?:\{[^}\n]*\})?/g,
  /[ \t]?\u3010[^\u3010\u3011\n]*(?:\u2020|source)[^\u3010\u3011\n]*\u3011/g,
  /[ \t]?\ue200(?:file)?cite(?:\ue202[^\ue200\ue201\ue202\n]*)+\ue201/g,
  /[ \t]?\b(?:file)?cite(?:turn\d+(?:search|view|news|file|image|academia)\d+)+\b/g,
  /\[cite_start\]/g,
  /[ \t]?\[cite:[ \d,]*\]/g,
];

/**
 * Removes citation markers, nests bullets, and makes `**Note:**text` bold.
 *
 * CommonMark does not close bold between a colon or a quote and a letter, so assistants' bold
 * labels arrive as literal asterisks. The HTML tag says the same thing without that rule.
 */
export function cleanAssistantText(source: string): string {
  let fence: string | undefined;
  return nestBullets(source.split("\n"))
    .map((line) => {
      const mark = /^[ \t>]*(?:[-+*]\s+|\d+[.)]\s+)?(`{3,}|~{3,})/.exec(line)?.[1];
      if (mark !== undefined) {
        if (fence === undefined) fence = mark;
        else if (mark.startsWith(fence)) fence = undefined;
        return line;
      }
      if (fence !== undefined || /^(?: {4}|\t)/.test(line)) return line;
      // Odd parts are code spans.
      return line.split(/(`+[^`]*`+)/).map((part, i) => (i % 2 === 1 ? part : cleanProse(part))).join("");
    })
    .join("\n");
}

/**
 * Moves bullets under the numbered item above them.
 *
 * Assistants indent them by two spaces. An item starting `1. ` needs three, so the bullets came
 * out as a list of their own and the next number started again.
 */
function nestBullets(lines: string[]): string[] {
  /** Where the text of the numbered item starts, and how far its bullets have to move. */
  let item = 0;
  let shift = 0;
  return lines.map((line) => {
    if (line.trim() === "") return line;
    const number = /^\d{1,9}[.)] +(?=\S)/.exec(line);
    const indent = /^ */.exec(line)![0].length;
    if (number || indent === 0) {
      item = number ? number[0].length : 0;
      shift = 0;
      return line;
    }
    if (shift === 0 && indent < item && /^ *[-+*] /.test(line)) shift = item - indent;
    return " ".repeat(shift) + line;
  });
}

function cleanProse(text: string): string {
  const cleaned = MARKERS.reduce((t, pattern) => t.replace(pattern, ""), text);
  return cleaned.replace(/\*\*(?!\s)([^*\n]+?)\*\*/g, (whole, inner: string, at: number) => {
    if (/\s$/.test(inner)) return whole;
    const before = cleaned[at - 1] ?? " ";
    const after = cleaned[at + whole.length] ?? " ";
    const stuck = (edge: string, outside: string): boolean => /[\p{P}\p{S}]/u.test(edge) && /[\p{L}\p{N}]/u.test(outside);
    return stuck(inner.at(-1)!, after) || stuck(inner[0]!, before) ? `<strong>${inner}</strong>` : whole;
  });
}
