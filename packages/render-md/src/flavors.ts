/**
 * Markdown flavours, as data (SPEC section 4.1, ADR-0021).
 *
 * A preset says which constructs the flavour has and how it spells the ones that differ. It
 * holds no behaviour, so a flavour is an entry here.
 *
 * Three, not seven. MDX, Docusaurus, MkDocs and Pandoc were listed once, and three of those
 * produced files their own tools rejected or misread. Their files are safe in `fmt`, which
 * leaves alone what it does not know.
 */

/** What a flavour can express, or how it spells it. `false` means it has no syntax for it. */
export interface FlavorSyntax {
  footnotes: boolean;
  /** `$...$` and `$$...$$`. */
  math: boolean;
  /** GitHub alerts are `> [!NOTE]`; Obsidian callouts are `> [!note] Title`, of any kind. */
  admonitions: "gfm" | "obsidian" | false;
  /** Pipe tables. Without them a table is written as HTML. */
  tables: boolean;
  frontMatter: boolean;
  /** `~~text~~`. Without it the text is written with `<del>`. */
  strikethrough: boolean;
  /** `- [ ]`. */
  taskLists: boolean;
  /** `==text==`. Without it the text is written with `<mark>`. */
  highlight: boolean;
}

export interface FlavorPreset {
  readonly id: string;
  readonly displayName: string;
  /** Documentation URL, so a disputed claim has somewhere to be checked. */
  readonly reference: string;
  readonly syntax: FlavorSyntax;
  /** Overrides onto `DEFAULT_MD_OPTIONS`. Presentation only, never capability. */
  readonly stringify: Record<string, string | number | boolean>;
}

export const FLAVORS: Record<string, FlavorPreset> = {
  gfm: {
    id: "gfm",
    displayName: "GitHub Flavored Markdown",
    reference: "https://github.github.com/gfm/",
    syntax: {
      footnotes: true, math: true, admonitions: "gfm", tables: true,
      frontMatter: true, strikethrough: true, taskLists: true, highlight: false,
    },
    stringify: { bullet: "-", emphasis: "_", strong: "*" },
  },
  commonmark: {
    id: "commonmark",
    displayName: "CommonMark",
    reference: "https://spec.commonmark.org/0.31.2/",
    syntax: {
      footnotes: false, math: false, admonitions: false, tables: false,
      frontMatter: false, strikethrough: false, taskLists: false, highlight: false,
    },
    stringify: { bullet: "-", emphasis: "_", strong: "*" },
  },
  obsidian: {
    id: "obsidian",
    displayName: "Obsidian",
    reference: "https://help.obsidian.md/callouts",
    syntax: {
      footnotes: true, math: true, admonitions: "obsidian", tables: true,
      frontMatter: true, strikethrough: true, taskLists: true, highlight: true,
    },
    stringify: { bullet: "-", emphasis: "_", strong: "*" },
  },
};

export type FlavorId = keyof typeof FLAVORS;

/** Resolves a flavour id, throwing rather than silently falling back. */
export function resolveFlavor(id: string | undefined): FlavorPreset {
  const preset = FLAVORS[id ?? "gfm"];
  if (!preset) {
    // Quietly writing GFM for a name nobody knows is how this setting once did nothing at all.
    throw new Error(`Unknown Markdown flavour "${id}". Choose one of: ${Object.keys(FLAVORS).sort().join(", ")}.`);
  }
  return preset;
}
