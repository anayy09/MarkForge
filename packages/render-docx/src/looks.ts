/**
 * The three built-in looks, as style definitions.
 *
 * One table serves three uses: the whole style sheet when there is no reference document, a
 * single missing style added to someone's template, and the reference documents we ship.
 *
 * Every paragraph style states its spacing and line height. A style sheet that leaves them out
 * does not get zero: Word applies its own 8 pt after each paragraph, which is where the extra
 * space after every line, list item and table row came from.
 */
import { encodeEntities } from "@markforge/ooxml";
import type { StyleKind } from "./styles.js";

export type DocumentLook = "report" | "academic" | "minimal";

interface LookSpec {
  bodyFont: string;
  headingFont: string;
  /** Used where `bodyFont` is not installed. */
  fallbackFont?: string;
  /** Half-points, as OOXML counts. */
  bodySize: number;
  /** 240 is single spacing. */
  line: number;
  bodyAfter: number;
  headingColor: string;
  /** Size, space before, space after, for levels 1 to 4. */
  headings: readonly (readonly [number, number, number])[];
  boldFrom: number;
  quoteBar?: string;
  table: "grid" | "rules" | "lines";
  tableLine: string;
  tableHead?: string;
  colouredCallouts: boolean;
}

const LOOKS: Record<DocumentLook, LookSpec> = {
  report: {
    bodyFont: "Calibri", headingFont: "Calibri", bodySize: 22, line: 269, bodyAfter: 160,
    headingColor: "1F3864", boldFrom: 1,
    headings: [[40, 400, 160], [30, 360, 120], [25, 280, 80], [22, 240, 60]],
    quoteBar: "4472C4", table: "grid", tableLine: "BFC9D9", tableHead: "DCE6F2", colouredCallouts: true,
  },
  academic: {
    bodyFont: "Cambria", headingFont: "Cambria", bodySize: 23, line: 288, bodyAfter: 120,
    headingColor: "000000", boldFrom: 1,
    headings: [[32, 360, 160], [26, 320, 120], [23, 240, 80], [23, 200, 60]],
    table: "rules", tableLine: "000000", colouredCallouts: false,
  },
  minimal: {
    bodyFont: "Aptos", headingFont: "Aptos Display", fallbackFont: "Calibri", bodySize: 21, line: 288, bodyAfter: 160,
    headingColor: "222222", boldFrom: 3,
    headings: [[44, 440, 200], [30, 400, 120], [24, 280, 80], [21, 240, 60]],
    quoteBar: "C8C8C8", table: "lines", tableLine: "D0D0D0", colouredCallouts: true,
  },
};

export interface StyleDefinition {
  id: string;
  name: string;
  kind: StyleKind;
  /** Roles, not ids: in a template they resolve to the template's own styles. */
  basedOn?: string;
  next?: string;
  priority?: number;
  /** Shown in Word's style gallery. */
  gallery?: boolean;
  pPr?: string;
  rPr?: string;
  /** Font and size belonging to the look. Left out when the style joins someone's template. */
  type?: string;
  table?: string;
}

const spacing = (before: number, after: number, line = 240): string =>
  `<w:spacing w:before="${before}" w:after="${after}" w:line="${line}" w:lineRule="auto"/>`;
const size = (halfPoints: number): string => `<w:sz w:val="${halfPoints}"/><w:szCs w:val="${halfPoints}"/>`;
const color = (hex: string): string => `<w:color w:val="${hex}"/>`;
const fonts = (name: string): string => {
  const n = encodeEntities(name);
  return `<w:rFonts w:ascii="${n}" w:hAnsi="${n}" w:cs="${n}"/>`;
};
const MONO = fonts("Consolas");
const BOLD = "<w:b/><w:bCs/>";
const MUTED = "595959";

/**
 * Where a quotation's text starts. The line beside it stands this far away, which puts it at the
 * edge of the page's text: the one place Word also draws it for an equation, whatever its indent.
 */
export const QUOTE_INDENT = 260;

/** GitHub's five alert colours, which are the ones a reader of `> [!WARNING]` has seen. */
const CALLOUTS: readonly (readonly [string, string, string])[] = [
  ["note", "Callout Note", "0969DA"],
  ["tip", "Callout Tip", "1A7F37"],
  ["important", "Callout Important", "8250DF"],
  ["warning", "Callout Warning", "9A6700"],
  ["caution", "Callout Caution", "CF222E"],
  ["custom", "Callout", "595959"],
];

/**
 * Tab stops four characters of Consolas 9.5 apart. Word measures them from the page's edge, not
 * from the paragraph's, so code that is indented needs its own and has to clear the style's.
 */
const CODE_INDENT = 140;
export function codeTabs(left = CODE_INDENT): string {
  const stops = (from: number, kind: string): [number, string][] => Array.from({ length: 12 }, (_, i) => [from + 418 * (i + 1), kind]);
  const all = new Map([...(left === CODE_INDENT ? [] : stops(CODE_INDENT, "clear")), ...stops(left, "left")]);
  return `<w:tabs>${[...all].sort(([a], [b]) => a - b).map(([pos, kind]) => `<w:tab w:val="${kind}" w:pos="${pos}"/>`).join("")}</w:tabs>`;
}

/** Every style of a look, by role. */
export function lookStyles(look: DocumentLook): Map<string, StyleDefinition> {
  const s = LOOKS[look];
  const out = new Map<string, StyleDefinition>();
  const paragraph = (role: string, name: string, def: Omit<StyleDefinition, "id" | "name" | "kind">): void => {
    out.set(role, { id: idOf(name), name, kind: "paragraph", ...(role === "normal" ? {} : { basedOn: "normal" }), ...def });
  };
  const character = (role: string, name: string, rPr: string, priority = 99): void => {
    out.set(role, { id: idOf(name), name, kind: "character", rPr, priority });
  };
  const bar = (hex: string): string => `<w:pBdr><w:left w:val="single" w:sz="24" w:space="${QUOTE_INDENT / 20}" w:color="${hex}"/></w:pBdr>`;

  paragraph("normal", "Normal", { priority: 0, gallery: true, pPr: spacing(0, 0) });
  character("defaultParagraphFont", "Default Paragraph Font", "", 1);
  paragraph("paragraph", "Body Text", { priority: 1, gallery: true, pPr: spacing(0, s.bodyAfter, s.line) });
  paragraph("firstParagraph", "First Paragraph", { basedOn: "paragraph", next: "paragraph" });
  paragraph("compact", "Compact", { basedOn: "paragraph", pPr: `${spacing(0, s.bodyAfter, s.line)}<w:contextualSpacing/>` });

  for (let level = 1; level <= 9; level += 1) {
    const [points, before, after] = s.headings[Math.min(level, s.headings.length) - 1]!;
    const bold = level >= s.boldFrom && level <= 5;
    paragraph(`heading:${level}`, `Heading ${level}`, {
      next: "paragraph", priority: 9, gallery: true,
      pPr: `<w:keepNext/><w:keepLines/>${spacing(before, after)}<w:outlineLvl w:val="${level - 1}"/>`,
      rPr: `${bold ? BOLD : ""}${level === 5 || level > 6 ? "<w:i/><w:iCs/>" : ""}${color(level > 5 ? MUTED : s.headingColor)}${size(points)}`,
      type: fonts(s.headingFont),
    });
  }

  paragraph("title", "Title", {
    next: "paragraph", priority: 10, gallery: true, pPr: `<w:keepNext/>${spacing(0, 80)}`,
    rPr: `${s.boldFrom === 1 ? BOLD : ""}${color(s.headingColor)}${size(52)}`, type: fonts(s.headingFont),
  });
  paragraph("subtitle", "Subtitle", {
    next: "paragraph", priority: 11, gallery: true, pPr: `<w:keepNext/>${spacing(0, 120)}`, rPr: `${color(MUTED)}${size(28)}`,
  });
  paragraph("author", "Author", { next: "paragraph", pPr: spacing(80, 0), rPr: color(MUTED) });
  paragraph("date", "Date", { next: "paragraph", pPr: spacing(0, 0), rPr: color(MUTED) });
  paragraph("abstractTitle", "AbstractTitle", { next: "abstract", pPr: `<w:keepNext/>${spacing(240, 60)}`, rPr: BOLD });
  paragraph("abstract", "Abstract", { next: "paragraph", pPr: `${spacing(200, 0, s.line)}<w:ind w:left="567" w:right="567"/>` });

  const listSpacing = `${spacing(0, s.bodyAfter, s.line)}<w:ind w:left="720"/><w:contextualSpacing/>`;
  for (const role of ["list:unordered", "list:ordered", "list:continuation"]) {
    paragraph(role, "List Paragraph", { priority: 34, gallery: true, pPr: listSpacing });
  }

  paragraph("blockquote", "Block Text", {
    priority: 29, gallery: true,
    ...(s.quoteBar === undefined
      ? { pPr: `${spacing(40, s.bodyAfter + 40, s.line)}<w:ind w:left="560" w:right="560"/>`, rPr: `<w:i/><w:iCs/>${color("333333")}` }
      : { pPr: `${bar(s.quoteBar)}${spacing(100, 40, s.line)}<w:ind w:left="${QUOTE_INDENT}"/>`, rPr: color("444444") }),
  });
  for (const [kind, name, hex] of CALLOUTS) {
    paragraph(`admonition:${kind}`, name, {
      priority: 30, pPr: `${bar(s.colouredCallouts ? hex : "7F7F7F")}${spacing(100, 40, s.line)}<w:ind w:left="${QUOTE_INDENT}"/>`,
    });
  }
  character("admonitionLabel", "Callout Label", BOLD);

  const edge = (side: string): string => `<w:${side} w:val="single" w:sz="4" w:space="6" w:color="DDDDDD"/>`;
  paragraph("code", "Source Code", {
    priority: 31, gallery: true,
    pPr:
      `<w:pBdr>${["top", "left", "bottom", "right"].map(edge).join("")}</w:pBdr>` +
      `<w:shd w:val="clear" w:color="auto" w:fill="F6F7F8"/>${codeTabs()}` +
      `${spacing(120, s.bodyAfter + 100)}<w:ind w:left="${CODE_INDENT}" w:right="${CODE_INDENT}"/><w:contextualSpacing/>`,
    rPr: `${MONO}<w:noProof/>${size(19)}`,
  });
  character("inlineCode", "Verbatim Char", `${MONO}<w:noProof/>`);
  character("link", "Hyperlink", `${color("0563C1")}<w:u w:val="single"/>`);

  paragraph("footnoteText", "Footnote Text", { pPr: spacing(0, 40), rPr: size(18) });
  paragraph("footnoteBlockText", "Footnote Block Text", { basedOn: "footnoteText", pPr: `${spacing(0, 40)}<w:ind w:left="360"/>` });
  paragraph("endnoteText", "Endnote Text", { pPr: spacing(0, 40), rPr: size(18) });
  character("footnoteReference", "Footnote Reference", '<w:vertAlign w:val="superscript"/>');
  character("endnoteReference", "Endnote Reference", '<w:vertAlign w:val="superscript"/>');
  character("sectionNumber", "Section Number", "");

  paragraph("descriptionTerm", "Definition Term", { next: "descriptionDetails", pPr: `<w:keepNext/>${spacing(0, 0, s.line)}`, rPr: BOLD });
  paragraph("descriptionDetails", "Definition", { pPr: `${spacing(0, s.bodyAfter, s.line)}<w:ind w:left="360"/>` });
  paragraph("bibliography", "Bibliography", { pPr: `${spacing(0, 80, s.line)}<w:ind w:left="480" w:hanging="480"/>` });

  paragraph("caption", "Caption", {
    next: "paragraph", priority: 35, gallery: true, pPr: spacing(80, s.bodyAfter + 40), rPr: `${color(MUTED)}${size(18)}`,
  });
  paragraph("caption:table", "Table Caption", { basedOn: "caption", next: "paragraph", pPr: `<w:keepNext/>${spacing(80, 80)}` });
  paragraph("caption:figure", "Image Caption", { basedOn: "caption", next: "paragraph" });
  paragraph("figure", "Figure", { pPr: spacing(80, s.bodyAfter) });
  paragraph("captionedFigure", "Captioned Figure", { basedOn: "figure", pPr: `<w:keepNext/>${spacing(80, 0)}` });

  paragraph("thematicBreak", "Horizontal Rule", {
    next: "paragraph",
    pPr: `<w:pBdr><w:bottom w:val="single" w:sz="4" w:space="1" w:color="BFBFBF"/></w:pBdr><w:spacing w:before="0" w:after="200" w:line="160" w:lineRule="exact"/>`,
  });
  paragraph("tableSeparator", "Table Separator", {
    next: "paragraph", pPr: `<w:spacing w:before="0" w:after="0" w:line="20" w:lineRule="exact"/>`,
  });

  // Text in a table: a step smaller than the body, with no space of its own, because the cell
  // padding supplies it. The smaller two are for tables too wide to fit otherwise.
  paragraph("tableCell", "Table Text", { pPr: spacing(0, 0), type: size(s.bodySize - 2) });
  paragraph("tableCell:small", "Table Text Small", { basedOn: "tableCell", pPr: spacing(0, 0), rPr: size(17) });
  paragraph("tableCell:tiny", "Table Text Tiny", { basedOn: "tableCell", pPr: spacing(0, 0), rPr: size(14) });
  paragraph("tableHeaderCell", "Table Heading", { basedOn: "tableCell", pPr: `<w:keepNext/>${spacing(0, 0)}`, rPr: BOLD });
  out.set("table", { id: "Table", name: "Table", kind: "table", priority: 39, table: tableFormat(s) });

  paragraph("tocHeading", "TOC Heading", {
    next: "paragraph", priority: 39, pPr: `<w:keepNext/>${spacing(240, 120)}`,
    rPr: `${s.boldFrom === 1 ? BOLD : ""}${color(s.headingColor)}${size(s.headings[1]![0])}`, type: fonts(s.headingFont),
  });
  for (let level = 1; level <= 9; level += 1) {
    paragraph(`toc:${level}`, `TOC ${level}`, { priority: 39, pPr: `${spacing(0, 60)}<w:ind w:left="${240 * (level - 1)}"/>` });
  }
  paragraph("header", "Header", { pPr: spacing(0, 0), rPr: `${color(MUTED)}${size(18)}` });
  paragraph("footer", "Footer", { pPr: spacing(0, 0), rPr: `${color(MUTED)}${size(18)}` });
  return out;
}

function tableFormat(s: LookSpec): string {
  const line = (side: string, width: number): string =>
    `<w:${side} w:val="single" w:sz="${width}" w:space="0" w:color="${s.tableLine}"/>`;
  const borders = {
    grid: ["top", "left", "bottom", "right", "insideH", "insideV"].map((side) => line(side, 4)).join(""),
    rules: line("top", 10) + line("bottom", 10),
    lines: ["top", "bottom", "insideH"].map((side) => line(side, 4)).join(""),
  }[s.table];
  const pad = (side: string, width: number): string => `<w:${side} w:w="${width}" w:type="dxa"/>`;
  return (
    `<w:tblPr><w:tblInd w:w="0" w:type="dxa"/><w:tblBorders>${borders}</w:tblBorders>` +
    `<w:tblCellMar>${pad("top", 60)}${pad("left", 110)}${pad("bottom", 60)}${pad("right", 110)}</w:tblCellMar></w:tblPr>` +
    `<w:tblStylePr w:type="firstRow"><w:rPr>${BOLD}</w:rPr><w:tcPr><w:tcBorders>${line("bottom", 8)}</w:tcBorders>` +
    `${s.tableHead === undefined ? "" : `<w:shd w:val="clear" w:color="auto" w:fill="${s.tableHead}"/>`}</w:tcPr></w:tblStylePr>` +
    `<w:tblStylePr w:type="firstCol"><w:rPr>${BOLD}</w:rPr></w:tblStylePr>`
  );
}

const idOf = (name: string): string => name.replace(/[^A-Za-z0-9]/g, "");

/** One `w:style`. `idForRole` says what a role is called in the style sheet it is going into. */
export function styleXml(
  def: StyleDefinition,
  idForRole: (role: string) => string | undefined,
  own: { id: string; withType: boolean } = { id: def.id, withType: true },
): string {
  const isDefault = def.name === "Normal" || def.name === "Default Paragraph Font";
  const basedOn = def.basedOn === undefined ? undefined : idForRole(def.basedOn);
  const next = def.next === undefined ? undefined : idForRole(def.next);
  const rPr = `${own.withType && def.type?.startsWith("<w:rFonts") ? def.type : ""}${def.rPr ?? ""}${own.withType && def.type?.startsWith("<w:sz") ? def.type : ""}`;
  return (
    `<w:style w:type="${def.kind}"${isDefault ? ' w:default="1"' : ""} w:styleId="${encodeEntities(own.id)}">` +
    `<w:name w:val="${encodeEntities(def.name)}"/>` +
    (basedOn === undefined ? "" : `<w:basedOn w:val="${encodeEntities(basedOn)}"/>`) +
    (next === undefined ? "" : `<w:next w:val="${encodeEntities(next)}"/>`) +
    (def.priority === undefined ? "" : `<w:uiPriority w:val="${def.priority}"/>`) +
    (def.gallery === true ? "<w:qFormat/>" : "") +
    (def.pPr ? `<w:pPr>${def.pPr}</w:pPr>` : "") +
    (rPr ? `<w:rPr>${rPr}</w:rPr>` : "") +
    (def.table ?? "") +
    `</w:style>`
  );
}

const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const DECLARATION = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`;

/** The full `styles.xml` of a look. */
export function lookStylesheet(look: DocumentLook, language?: string): string {
  const s = LOOKS[look];
  const styles = lookStyles(look);
  const seen = new Set<string>();
  const body = [...styles.values()]
    .filter((def) => !seen.has(def.id) && seen.add(def.id))
    .map((def) => styleXml(def, (role) => styles.get(role)?.id))
    .join("");
  return (
    `${DECLARATION}<w:styles ${NS}><w:docDefaults><w:rPrDefault><w:rPr>${fonts(s.bodyFont)}${size(s.bodySize)}${languageTag(language)}</w:rPr></w:rPrDefault>` +
    `<w:pPrDefault><w:pPr>${spacing(0, 0)}</w:pPr></w:pPrDefault></w:docDefaults>${body}</w:styles>`
  );
}

/** Names the installed font to use where the look's own is missing. */
export function lookFontTable(look: DocumentLook): string | undefined {
  const { bodyFont, headingFont, fallbackFont } = LOOKS[look];
  if (fallbackFont === undefined) return undefined;
  const entries = [...new Set([bodyFont, headingFont])].map(
    (f) => `<w:font w:name="${f}"><w:altName w:val="${fallbackFont}"/><w:family w:val="swiss"/><w:pitch w:val="variable"/></w:font>`,
  );
  return `${DECLARATION}<w:fonts ${NS}>${entries.join("")}</w:fonts>`;
}

/** Word proofs a document in the language it is told. A bare language gains its usual region. */
function languageTag(language: string | undefined): string {
  const usual: Record<string, string> = {
    en: "en-US", fr: "fr-FR", de: "de-DE", es: "es-ES", it: "it-IT", pt: "pt-PT", nl: "nl-NL", sv: "sv-SE", da: "da-DK",
    nb: "nb-NO", no: "nb-NO", fi: "fi-FI", pl: "pl-PL", cs: "cs-CZ", ru: "ru-RU", uk: "uk-UA", tr: "tr-TR", el: "el-GR",
    hu: "hu-HU", ro: "ro-RO", hi: "hi-IN", vi: "vi-VN", id: "id-ID", th: "th-TH",
    zh: "zh-CN", ja: "ja-JP", ko: "ko-KR", ar: "ar-SA", he: "he-IL", fa: "fa-IR", ur: "ur-PK",
  };
  const given = language?.trim().replace(/_/g, "-") ?? "";
  const valid = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(given);
  const tag = valid ? (usual[given.toLowerCase()] ?? given) : "en-US";
  const base = tag.split("-")[0]!.toLowerCase();
  if (["zh", "ja", "ko"].includes(base)) return `<w:lang w:val="en-US" w:eastAsia="${tag}"/>`;
  if (["ar", "he", "fa", "ur"].includes(base)) return `<w:lang w:val="en-US" w:bidi="${tag}"/>`;
  return `<w:lang w:val="${tag}"/>`;
}
