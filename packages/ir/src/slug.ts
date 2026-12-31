/**
 * Heading anchors, spelled the way GitHub spells them.
 *
 * One implementation because three places have to agree or links break: the HTML renderer
 * writes the ids, the DOCX writer names bookmarks after them, and the DOCX reader turns a
 * bookmark back into the `#fragment` a Markdown reader will generate for itself.
 */

/** Lower case, punctuation removed, spaces to hyphens. Letters of every script survive. */
export function headingSlug(text: string): string {
  return text
    .toLowerCase()
    .trim()
    .replace(/[^\p{L}\p{M}\p{N}\p{Pc}\- ]/gu, "")
    .replace(/ /g, "-");
}

/**
 * Hands out a unique slug per heading, in document order. A repeat gains `-1`, then `-2`,
 * which is GitHub's rule and so the one an author writing `[see](#setup-1)` has in mind.
 */
export function createSlugger(): (text: string) => string {
  const used = new Set<string>();
  const next = new Map<string, number>();
  return (text) => {
    const base = headingSlug(text) || "section";
    let slug = base;
    let n = next.get(base) ?? 0;
    while (used.has(slug)) slug = `${base}-${++n}`;
    next.set(base, n);
    used.add(slug);
    return slug;
  };
}
