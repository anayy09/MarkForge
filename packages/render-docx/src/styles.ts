/**
 * Role → style-name mapping, and the `styleMap` resolution rules.
 *
 * ADR-0004 adopts **Pandoc's style vocabulary verbatim**, which buys a large
 * interoperability win for one table: any existing Pandoc reference document works
 * with MarkForge unchanged.
 *
 * The measurement in docs/SPEC.md §4.2.2 sharpened this. The IEEE conference
 * template defines **8 of these 38 names** — every other construct exists under
 * IEEE's own names. So Pandoc reference documents are a narrow population, and
 * `docx.styleMap` is the *primary* mechanism for third-party templates rather than
 * an edge case.
 */

/** The 38 Pandoc style names, by IR role. */
export const PANDOC_STYLES = {
  paragraph: "Body Text",
  firstParagraph: "First Paragraph",
  compact: "Compact",
  normal: "Normal",
  title: "Title",
  subtitle: "Subtitle",
  author: "Author",
  date: "Date",
  "heading:1": "Heading 1",
  "heading:2": "Heading 2",
  "heading:3": "Heading 3",
  "heading:4": "Heading 4",
  "heading:5": "Heading 5",
  "heading:6": "Heading 6",
  "heading:7": "Heading 7",
  "heading:8": "Heading 8",
  "heading:9": "Heading 9",
  abstract: "Abstract",
  abstractTitle: "AbstractTitle",
  bibliography: "Bibliography",
  blockquote: "Block Text",
  footnoteBlockText: "Footnote Block Text",
  code: "Source Code",
  footnoteText: "Footnote Text",
  descriptionTerm: "Definition Term",
  descriptionDetails: "Definition",
  caption: "Caption",
  "caption:table": "Table Caption",
  "caption:figure": "Image Caption",
  figure: "Figure",
  captionedFigure: "Captioned Figure",
  tocHeading: "TOC Heading",
  // Character styles
  defaultParagraphFont: "Default Paragraph Font",
  inlineCode: "Verbatim Char",
  footnoteReference: "Footnote Reference",
  link: "Hyperlink",
  sectionNumber: "Section Number",
  // Table style
  table: "Table",
} as const;

export type StyleRole = keyof typeof PANDOC_STYLES;

/**
 * What a style is called when it is not called what Pandoc calls it.
 *
 * A Word user's own template has "Quote" and "List Bullet", not "Block Text" and "Compact", and
 * the template's look is the reason it was supplied: these are tried before a style is added.
 * Roles with no Pandoc name at all are ours, for things Pandoc has no style for.
 */
const OTHER_NAMES: Record<string, readonly string[]> = {
  paragraph: ["Normal"],
  blockquote: ["Quote"],
  code: ["Code", "Code Block", "HTML Preformatted"],
  inlineCode: ["HTML Code"],
  link: ["Internet Link"],
  table: ["Table Grid"],
  "caption:table": ["Caption"],
  "caption:figure": ["Caption"],
  "list:unordered": ["List Bullet", "List Paragraph", "Compact"],
  "list:ordered": ["List Number", "List Paragraph", "Compact"],
  // A paragraph of an item after its first. Never "List Bullet": that style brings its own
  // bullet, and this paragraph must not have one.
  "list:continuation": ["List Continue", "List Paragraph", "Compact"],
  tableCell: ["Table Text"],
  "tableCell:small": ["Table Text Small"],
  "tableCell:tiny": ["Table Text Tiny"],
  tableHeaderCell: ["Table Heading"],
  tableSeparator: ["Table Separator"],
  thematicBreak: ["Horizontal Rule"],
  endnoteText: ["Endnote Text", "Footnote Text"],
  endnoteReference: ["Endnote Reference", "Footnote Reference"],
  "admonition:note": ["Callout Note"],
  "admonition:tip": ["Callout Tip"],
  "admonition:important": ["Callout Important"],
  "admonition:warning": ["Callout Warning"],
  "admonition:caution": ["Callout Caution"],
  "admonition:custom": ["Callout"],
  admonitionLabel: ["Callout Label"],
  header: ["Header"],
  footer: ["Footer"],
  ...Object.fromEntries([1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => [`toc:${n}`, [`TOC ${n}`]])),
};

/** The names to look for, best first. */
export function namesForRole(role: string): string[] {
  const pandoc = (PANDOC_STYLES as Record<string, string>)[role];
  return [...(pandoc === undefined ? [] : [pandoc]), ...(OTHER_NAMES[role] ?? [])];
}

const CHARACTER_ROLES = new Set([
  "inlineCode", "footnoteReference", "endnoteReference", "link", "sectionNumber",
  "defaultParagraphFont", "admonitionLabel",
]);

export type StyleKind = "paragraph" | "character" | "table";

/** A style of the wrong kind is no use: Word ignores a paragraph style named on a run. */
export function kindForRole(role: string): StyleKind {
  if (role === "table") return "table";
  return CHARACTER_ROLES.has(role) ? "character" : "paragraph";
}

/** Every Pandoc style name, for coverage reporting. */
export const ALL_PANDOC_STYLE_NAMES: readonly string[] = Object.freeze(
  [...new Set(Object.values(PANDOC_STYLES))].sort(),
);

export interface AvailableStyle {
  styleId: string;
  name: string;
  /** Absent means unknown, which matches any role. */
  kind?: string;
}

export interface StyleResolution {
  /** The `w:styleId` to write into `w:pStyle`, or undefined if none matched. */
  styleId: string | undefined;
  /** How it was found, for diagnostics. */
  via: "styleMap" | "pandocName" | "wordName" | "none";
  /** The name that was looked for, for the diagnostic when nothing matched. */
  wanted: string;
}

/**
 * Resolves an IR role to a style id in the reference document.
 *
 * Lookup order, and the reason for each step:
 *
 *   1. `styleMap[role]` — the user's explicit override wins over everything.
 *   2. That value matched against `w:name`, **then** against `w:styleId`. Both,
 *      because Word's UI shows users the *name* ("Body Text Indent") while the file
 *      stores a compressed *id* ("BodyTextIndent"). Requiring the user to know
 *      which is which would be a trap, and the two namespaces do not collide in
 *      practice.
 *   3. The Pandoc name for the role, matched the same way, then Word's own names for it.
 *   4. Nothing: the caller decides whether to synthesize or fail.
 *
 * Only a style of the right kind counts, so a character style called "Code" is not used for a
 * code block.
 */
export function resolveStyle(
  role: string,
  styleMap: Record<string, string>,
  available: AvailableStyle[],
): StyleResolution {
  const kind = kindForRole(role);
  const byName = new Map<string, string>();
  const byId = new Map<string, string>();
  for (const s of available) {
    if (s.kind !== undefined && s.kind !== kind) continue;
    byName.set(s.name.toLowerCase(), s.styleId);
    byId.set(s.styleId.toLowerCase(), s.styleId);
  }

  const override = styleMap[role];
  if (override !== undefined) {
    const hit = byName.get(override.toLowerCase()) ?? byId.get(override.toLowerCase());
    if (hit) return { styleId: hit, via: "styleMap", wanted: override };
    // An override that matches nothing is a user error worth reporting, not a
    // silent fallback to the default — the user asked for something specific.
    return { styleId: undefined, via: "none", wanted: override };
  }

  const names = namesForRole(role);
  for (const [i, name] of names.entries()) {
    const hit = byName.get(name.toLowerCase()) ?? byId.get(name.replace(/\s+/g, "").toLowerCase());
    if (hit) return { styleId: hit, via: i === 0 ? "pandocName" : "wordName", wanted: name };
  }
  return { styleId: undefined, via: "none", wanted: names[0] ?? role };
}

export interface CoverageReport {
  defined: string[];
  missing: string[];
  total: number;
  /** A styleMap skeleton, pre-filled where a name matched and blank where not. */
  skeleton: Record<string, string>;
}

/**
 * Reports which Pandoc names a reference document defines.
 *
 * This is what `markforge check --reference-doc` prints (SPEC §4.2.1). It emits a
 * **pre-filled `styleMap` skeleton** rather than just a list, because the measured
 * reality is that most third-party templates define a small minority of these names
 * — so adapting one has to be an edit, not an investigation.
 */
export function reportCoverage(available: AvailableStyle[]): CoverageReport {
  const names = new Set(available.map((s) => s.name.toLowerCase()));
  const defined: string[] = [];
  const missing: string[] = [];
  for (const name of ALL_PANDOC_STYLE_NAMES) {
    if (names.has(name.toLowerCase())) defined.push(name);
    else missing.push(name);
  }

  const skeleton: Record<string, string> = {};
  for (const [role, name] of Object.entries(PANDOC_STYLES)) {
    skeleton[role] = names.has(name.toLowerCase()) ? name : "";
  }

  return { defined, missing, total: ALL_PANDOC_STYLE_NAMES.length, skeleton };
}
