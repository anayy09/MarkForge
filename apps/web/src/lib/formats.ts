import type { BrowserInputFormat } from "@markforge/browser";

import type { BrowserConvertOptions } from "@markforge/browser";

type PdfDesign = NonNullable<NonNullable<BrowserConvertOptions["pdf"]>["design"]>;

export type Format = "md" | "docx" | "html" | "pptx" | "xlsx" | "pdf";
export type OutputFormat = "md" | "docx" | "html" | "pdf";

export interface FormatInfo {
  id: Format;
  label: string;
  ext: string;
  mime: string;
  /** Text formats can be shown and edited in the source pane. Binary ones cannot. */
  text: boolean;
  /** `server` means the file has to be sent to our server to be read, after asking. */
  read: "browser" | "server";
}

export const FORMATS: Record<Format, FormatInfo> = {
  md: {
    id: "md", label: "Markdown", ext: "md", mime: "text/markdown; charset=utf-8",
    text: true, read: "browser",
  },
  docx: {
    id: "docx", label: "Word", ext: "docx",
    mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    text: false, read: "browser",
  },
  html: {
    id: "html", label: "Web page", ext: "html", mime: "text/html; charset=utf-8",
    text: true, read: "browser",
  },
  pdf: {
    id: "pdf", label: "PDF", ext: "pdf", mime: "application/pdf",
    text: false, read: "server",
  },
  pptx: {
    id: "pptx", label: "PowerPoint", ext: "pptx",
    mime: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    text: false, read: "server",
  },
  xlsx: {
    id: "xlsx", label: "Excel", ext: "xlsx",
    mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    text: false, read: "server",
  },
};

export const INPUT_FORMATS = ["md", "docx", "html", "pdf", "pptx", "xlsx"] as const;
export const OUTPUT_FORMATS = ["docx", "md", "html", "pdf"] as const;

const EXTENSIONS: Record<string, Format> = {
  md: "md", markdown: "md", mdown: "md", mkd: "md", txt: "md", text: "md",
  html: "html", htm: "html",
  docx: "docx", dotx: "docx",
  pdf: "pdf", pptx: "pptx", xlsx: "xlsx",
};

/** Plain text counts as Markdown: every text file is one, and people save it as `.txt`. */
export function formatFromName(name: string): Format | undefined {
  const file = name.split(/[\\/]/).pop() ?? name;
  const dot = file.lastIndexOf(".");
  if (dot < 0) return undefined;
  const ext = file.slice(dot + 1).toLowerCase();
  return Object.hasOwn(EXTENSIONS, ext) ? EXTENSIONS[ext] : undefined;
}

/** For the file picker: everything readable here, plus archives and the pictures beside it. */
export const PICKER_ACCEPT = [
  ...Object.entries(EXTENSIONS)
    .filter(([, f]) => (INPUT_FORMATS as readonly Format[]).includes(f))
    .map(([ext]) => `.${ext}`),
  ".zip",
  "image/*",
].join(",");

/** What someone loading this format most likely wants out of it. */
export function defaultTarget(from: Format): OutputFormat {
  return from === "md" || from === "html" ? "docx" : "md";
}

export const readInBrowser = (f: Format): f is BrowserInputFormat => FORMATS[f].read === "browser";

export function withExtension(name: string, ext: string): string {
  return `${name.replace(/\.[^./\\]+$/, "")}.${ext}`;
}

/* --------------------------------------------------------------------------------------
 * Settings
 *
 * Markdown values and defaults are the renderer's own, loaded from public/markforge/flavors.json,
 * which prepare-assets.mjs writes from the built package. Nothing there is retyped here.
 */

export interface FlavorPresetInfo {
  id: string;
  displayName: string;
  reference: string;
  syntax: {
    footnotes: string | false;
    math: string | false;
    admonitions: string | false;
    tables: string | false;
    frontMatter: boolean;
    strikethrough: boolean;
    taskLists: boolean;
    highlight: boolean;
  };
  stringify: Record<string, string | number | boolean>;
}

export interface FlavorData {
  defaults: MarkdownSettings;
  presets: FlavorPresetInfo[];
}

export type RevisionMode = "clean" | "showInsertions" | "showAll";

export interface MarkdownSettings {
  flavor: string;
  headings: "atx" | "setext";
  bullet: "-" | "*" | "+";
  emphasis: "_" | "*";
  strong: "_" | "*";
  fence: "`" | "~";
  listIndent: "one" | "tab" | "mixed";
  revisionMode: RevisionMode;
  tables: "auto" | "gfm" | "html";
  images: "files" | "embed" | "omit";
  comments: boolean;
}

export interface HtmlSettings {
  fullDocument: boolean;
  headingIds: boolean;
  title: string;
  lang: string;
}

export type Look = "report" | "academic" | "minimal";
export type PageSize = "letter" | "a4";
export type Margins = "normal" | "narrow" | "wide";

export interface WordSettings {
  look: Look;
  /** `auto` is the paper of the reader's region, or the template's own when there is one. */
  pageSize: PageSize | "auto";
  orientation: "portrait" | "landscape";
  margins: Margins;
  pageNumbers: boolean;
  tableOfContents: boolean;
  titleBlock: boolean;
  header: string;
  footer: string;
  revisionMode: RevisionMode;
}

export interface Settings {
  markdown: MarkdownSettings;
  html: HtmlSettings;
  docx: WordSettings;
  /** Off means bold or large text is never turned into a heading. */
  infer: boolean;
  /** Tidy text copied from an AI chat before converting it. */
  tidyAssistant: boolean;
  /** Every line ending in the Markdown is a line break. */
  keepLineBreaks: boolean;
}

export const HTML_DEFAULTS: HtmlSettings = {
  fullDocument: true,
  headingIds: true,
  title: "",
  lang: "",
};

export const WORD_DEFAULTS: WordSettings = {
  look: "report",
  pageSize: "auto",
  orientation: "portrait",
  margins: "normal",
  pageNumbers: false,
  tableOfContents: false,
  titleBlock: true,
  header: "",
  footer: "",
  revisionMode: "clean",
};

export const MARGIN_MM: Record<Margins, number> = { normal: 25.4, narrow: 12.7, wide: 38 };

/** Regions where paper is US Letter. Everywhere else it is A4. */
const LETTER_REGIONS = new Set([
  "US", "CA", "MX", "PH", "CL", "CO", "VE", "CR", "SV", "GT", "NI", "PA", "DO", "PR",
]);

export function pageSizeForRegion(languages: readonly string[]): PageSize {
  for (const tag of languages) {
    try {
      const region = new Intl.Locale(tag).maximize().region;
      if (region) return LETTER_REGIONS.has(region) ? "letter" : "a4";
    } catch {
      // Not a language tag. Try the next one.
    }
  }
  return "a4";
}

/** The effective Markdown options for a flavour, before any user override. */
export function effectiveMarkdown(data: FlavorData, flavor: string): MarkdownSettings {
  const preset = data.presets.find((p) => p.id === flavor);
  return { ...data.defaults, ...(preset?.stringify ?? {}), flavor } as MarkdownSettings;
}

/**
 * Only what the user actually changed.
 *
 * The renderer resolves `{ ...DEFAULT_MD_OPTIONS, ...preset.stringify, ...options }`, so an
 * explicit value wins over the flavour that would otherwise have set it. Sending every field
 * would pin the flavour's own spelling to whatever the panel happened to show.
 */
export function markdownOverrides(
  data: FlavorData,
  current: MarkdownSettings,
): Partial<MarkdownSettings> {
  const base = effectiveMarkdown(data, current.flavor);
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(current) as (keyof MarkdownSettings)[]) {
    if (current[key] !== base[key]) out[key] = current[key];
  }
  // The flavour itself is never a "difference from the flavour", so it is added separately.
  if (current.flavor !== data.defaults.flavor) out["flavor"] = current.flavor;
  return out as Partial<MarkdownSettings>;
}

export function htmlOverrides(current: HtmlSettings): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (current.fullDocument !== HTML_DEFAULTS.fullDocument) out["fullDocument"] = current.fullDocument;
  if (current.headingIds !== HTML_DEFAULTS.headingIds) out["headingIds"] = current.headingIds;
  if (current.title.trim()) out["title"] = current.title.trim();
  if (current.lang.trim()) out["lang"] = current.lang.trim();
  return out;
}

/**
 * The Word writer's options.
 *
 * With the user's own Word file as the style, only what they changed is sent: page size, margins
 * and look are that file's business, and sending a default would override it.
 */
export function wordOptions(
  current: WordSettings,
  region: PageSize,
  hasTemplate: boolean,
): Record<string, unknown> {
  const page: Record<string, unknown> = {};
  if (current.pageSize !== "auto") page["size"] = current.pageSize;
  else if (!hasTemplate) page["size"] = region;
  if (current.orientation !== WORD_DEFAULTS.orientation) page["orientation"] = current.orientation;
  if (current.margins !== WORD_DEFAULTS.margins) page["marginMm"] = MARGIN_MM[current.margins];

  return {
    ...(hasTemplate ? {} : { look: current.look }),
    ...(Object.keys(page).length ? { page } : {}),
    ...(current.pageNumbers ? { pageNumbers: true } : {}),
    ...(current.tableOfContents ? { tableOfContents: true } : {}),
    ...(current.titleBlock ? {} : { titleBlock: false }),
    ...(current.header.trim() ? { header: current.header.trim() } : {}),
    ...(current.footer.trim() ? { footer: current.footer.trim() } : {}),
    ...(current.revisionMode !== "clean" ? { revisionMode: current.revisionMode } : {}),
  };
}

/** The same choices for a PDF, so that both look alike. A Word template cannot be applied to one. */
export function pdfDesign(current: WordSettings, region: PageSize): PdfDesign {
  const { look, page, header, footer, tableOfContents, titleBlock } = wordOptions(current, region, false) as PdfDesign;
  return {
    ...(look ? { look } : {}),
    ...(page ? { page } : {}),
    ...(header ? { header } : {}),
    ...(footer ? { footer } : {}),
    ...(tableOfContents ? { tableOfContents } : {}),
    ...(titleBlock === undefined ? {} : { titleBlock }),
    pageNumbers: current.pageNumbers,
  };
}

export function defaultSettings(data: FlavorData): Settings {
  return {
    markdown: effectiveMarkdown(data, data.defaults.flavor),
    html: { ...HTML_DEFAULTS },
    docx: { ...WORD_DEFAULTS },
    infer: true,
    tidyAssistant: false,
    keepLineBreaks: false,
  };
}

export const isDefault = (data: FlavorData, s: Settings): boolean =>
  JSON.stringify(s) === JSON.stringify(defaultSettings(data));
