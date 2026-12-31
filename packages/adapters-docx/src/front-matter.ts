/**
 * Front matter on the way back from Word.
 *
 * Our writer turns front matter into a title block and keeps the original text in a document
 * property. If the title block still says what the front matter says, the front matter comes
 * back and the title block goes, or every trip through Word would add a second title. If
 * someone edited it, the words on the page are the truth and the property is ignored.
 */
import { textContent, type AnyNode } from "@markforge/ir";
import { Part, attr, childrenNamed, textOf } from "@markforge/ooxml";
import type { ParseState } from "./state.js";

const TITLE_BLOCK = new Set(["title", "subtitle", "author", "date", "abstracttitle", "abstract"]);

export function restoreFrontMatter(blocks: AnyNode[], state: ParseState): AnyNode | undefined {
  const custom = state.pkg.xml(Part.CUSTOM_PROPS);
  const property = (name: string): string | undefined => {
    const el = custom ? childrenNamed(custom, "property").find((p) => attr(p, "name") === name) : undefined;
    return el ? textOf(el) : undefined;
  };
  const value = property("MarkForgeFrontMatter");
  if (value === undefined || value.trim() === "") return undefined;

  let count = 0;
  while (count < blocks.length && TITLE_BLOCK.has((state.evidence.get(blocks[count]!)?.sourceStyleName ?? "").toLowerCase())) count += 1;
  const source = squash(value);
  const matches = blocks.slice(0, count).every((b) =>
    // Authors and keywords are a list in the source and one line on the page.
    textContent(b).split(/[,;\n]|\sand\s/).every((part) => source.includes(squash(part))));
  if (!matches) return undefined;
  blocks.splice(0, count);
  return { type: property("MarkForgeFrontMatterKind") === "toml" ? "toml" : "yaml", value };
}

/** Letters and digits only: quoting, escaping and line folding differ between the two. */
const squash = (s: string): string => s.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
