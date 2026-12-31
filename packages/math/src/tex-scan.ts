/** Small helpers for finding the parts of a TeX string without parsing it fully. */

/** Index just past the brace group that starts at `start`, or -1 when it never closes. */
export function endOfGroup(tex: string, start: number): number {
  if (tex[start] !== "{") return -1;
  let depth = 0;
  for (let i = start; i < tex.length; i++) {
    const c = tex[i];
    if (c === "\\") i++;
    else if (c === "{") depth++;
    else if (c === "}" && --depth === 0) return i + 1;
  }
  return -1;
}

export function skipSpace(tex: string, start: number): number {
  let i = start;
  while (i < tex.length && /\s/.test(tex[i]!)) i++;
  return i;
}

/** Splits at each `\\` that is not inside braces or an inner environment. */
export function splitRows(tex: string): string[] {
  const rows: string[] = [];
  let depth = 0;
  let from = 0;
  for (const m of tex.matchAll(/\\(?:begin|end)(?![a-zA-Z])|\\\\|\\.|[{}]/gs)) {
    const token = m[0];
    if (token === "{" || token === "\\begin") depth++;
    else if (token === "}" || token === "\\end") depth--;
    else if (token === "\\\\" && depth === 0) {
      rows.push(tex.slice(from, m.index));
      from = m.index + 2;
    }
  }
  rows.push(tex.slice(from));
  return rows;
}
