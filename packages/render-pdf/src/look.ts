/**
 * How a PDF looks, in Typst: the same three looks the Word writer has, with its sizes, colours and
 * spacing, in the fonts that ship with MarkForge.
 *
 * This is the only Typst source written by hand. Document text reaches it as arguments.
 */
import { str } from "./code.js";

/** What the caller may decide. Everything left out is as in the Report look on A4. */
export interface PdfDesign {
  look?: "report" | "academic" | "minimal";
  page?: { size?: "letter" | "a4"; orientation?: "portrait" | "landscape"; marginMm?: number };
  /** Default true, which is what a PDF is usually wanted for. */
  pageNumbers?: boolean;
  /** Text at the top or bottom of every page. */
  header?: string;
  footer?: string;
  /** Add a table of contents after the title, even when the source does not ask for one. */
  tableOfContents?: boolean;
  /** Write title, subtitle, authors and date from the metadata at the top. Default true. */
  titleBlock?: boolean;
}

interface Look {
  body: number;
  heading: string;
  /** Points, for levels 1 to 6. */
  sizes: readonly number[];
  /** Level from which headings are bold. */
  boldFrom: number;
  tableHead?: string;
  /** Under the heading row, where nothing is filled in. */
  headLine?: string;
  /** Typst for the lines of a table. */
  tableStroke: string;
  /** Lines above and below a whole table. */
  tableFrame?: string;
  /** The bar beside a quote. Without one, quotes are in italics and set in from both sides. */
  quoteBar?: string;
  hasColouredAlerts: boolean;
}

export const LOOKS: Record<NonNullable<PdfDesign["look"]>, Look> = {
  report: {
    body: 11, heading: "#1f3864", sizes: [20, 15, 12.5, 11, 11, 11], boldFrom: 1, tableHead: "#e7ecf4",
    tableStroke: `0.5pt + rgb("#bfbfbf")`, quoteBar: "#4472c4", hasColouredAlerts: true,
  },
  academic: {
    body: 11.5, heading: "#000000", sizes: [16, 13, 11.5, 11.5, 11.5, 11.5], boldFrom: 1, headLine: "1pt + black",
    tableStroke: "none", tableFrame: "1.25pt + black", hasColouredAlerts: false,
  },
  minimal: {
    body: 10.5, heading: "#222222", sizes: [22, 15, 12, 10.5, 10.5, 10.5], boldFrom: 3, headLine: `1pt + rgb("#d0d0d0")`,
    tableStroke: `(x: none, y: 0.5pt + rgb("#d0d0d0"))`, quoteBar: "#c8c8c8", hasColouredAlerts: true,
  },
};

/** Points, short side first. */
const PAPER = { a4: { name: "a4", width: 595.28, height: 841.89 }, letter: { name: "us-letter", width: 612, height: 792 } } as const;
const POINTS_PER_MM = 72 / 25.4;

export interface PageSpec {
  isLandscape: boolean;
  paper: string;
  margin: number;
  /** Points between the margins. The writer needs them to fit tables and pictures to the page. */
  width: number;
  height: number;
}

export function pageOf({ size = "a4", orientation, marginMm }: NonNullable<PdfDesign["page"]> = {}): PageSpec {
  const paper = PAPER[size];
  const isLandscape = orientation === "landscape";
  // More than a third of the page on each side would leave no room for text.
  const margin = marginMm === undefined || !Number.isFinite(marginMm) ? 72 : Math.min(Math.max(0, marginMm) * POINTS_PER_MM, paper.width / 3);
  const [width, height] = isLandscape ? [paper.height, paper.width] : [paper.width, paper.height];
  // A little less than the full height, so that a picture's caption stays with it.
  return { isLandscape, paper: paper.name, margin: round(margin), width: Math.floor(width - 2 * margin), height: Math.floor(height - 2 * margin) - 7 };
}

const round = (n: number): number => Math.round(n * 100) / 100;

/** The page: its size, and what is printed at the top and bottom of it. */
function pageSetup(design: PdfDesign): string {
  const page = pageOf(design.page);
  const line = (value: string): string => str(value.replace(/\s+/g, " ").trim());
  const small = (content: string): string => `text(size: 9pt, fill: rgb("#595959"), ${content})`;
  const isNumbered = design.pageNumbers !== false;
  const header = design.header?.trim() ? `, header: ${small(line(design.header))}` : "";
  const footer = design.footer?.trim()
    ? `, footer: ${small(`{ ${line(design.footer)}; ${isNumbered ? `h(1fr); context counter(page).display("1")` : "[]"} }`)}`
    : isNumbered ? "" : ", footer: none";
  return `#set page(paper: "${page.paper}"${page.isLandscape ? ", flipped: true" : ""}, margin: ${page.margin}pt, numbering: "1"${header}${footer})`;
}

export const ALERTS: Record<string, { label: string; color: string }> = {
  note: { label: "Note", color: "#0969da" },
  tip: { label: "Tip", color: "#1a7f37" },
  important: { label: "Important", color: "#8250df" },
  warning: { label: "Warning", color: "#9a6700" },
  caution: { label: "Caution", color: "#cf222e" },
  custom: { label: "Note", color: "#57606a" },
};

export function lookSource(design: PdfDesign = {}): string {
  const look = LOOKS[design.look ?? "report"];
  const [first, second, third, fourth] = look.sizes;
  const color = `rgb("${look.heading}")`;
  const weight = (level: number): string => (level >= look.boldFrom ? "bold" : "regular");
  return `
${pageSetup(design)}
#set text(font: ("Libertinus Serif", "Libertinus Math", "DejaVu Sans Mono"), size: ${look.body}pt, hyphenate: false)
#set par(leading: 0.62em, spacing: 13pt, justify: false)
#set heading(numbering: none)
#show heading: set text(fill: ${color}, weight: "bold")${look.boldFrom === 1 ? "" : `\n#show heading: it => { set text(weight: if it.level < ${look.boldFrom} { "regular" } else { "bold" }); it }`}
#show heading: set block(sticky: true)
#show heading.where(level: 1): set text(size: ${first}pt)
#show heading.where(level: 1): set block(above: 24pt, below: 14pt)
#show heading.where(level: 2): set text(size: ${second}pt)
#show heading.where(level: 2): set block(above: 22pt, below: 13pt)
#show heading.where(level: 3): set text(size: ${third}pt)
#show heading.where(level: 3): set block(above: 18pt, below: 12pt)
#show heading: it => if it.level < 4 { it } else { set text(size: ${fourth}pt); set block(above: 16pt, below: 11pt); it }
#show link: set text(fill: rgb("#0563c1"))
#show raw: set text(font: ("DejaVu Sans Mono", "Libertinus Math", "Libertinus Serif"), size: 1.02em)
#set raw(theme: none)
#show math.equation: set text(font: ("Libertinus Math", "Libertinus Serif"))
#set math.equation(numbering: none, supplement: none)
#set list(marker: ([\\u{2022}], [\\u{25e6}], text(size: 7pt, [\\u{25aa}])), indent: 6pt, body-indent: 8pt)
#set enum(indent: 6pt, body-indent: 8pt)
#set table(stroke: ${look.tableStroke}, inset: (x: 6pt, y: 5pt))${look.tableFrame === undefined ? "" : `\n#show table: it => block(stroke: (y: ${look.tableFrame}), it)`}
#show table: set text(size: 10pt)
#show table: set par(spacing: 8pt)
#let mf-small-table(size, inset, body) = { show table: set text(size: size); set table(inset: (x: inset, y: 4pt)); body }
#set footnote.entry(separator: line(length: 30%, stroke: 0.5pt + rgb("#808080")))
#show footnote.entry: set text(size: 9pt)
#show figure: set block(breakable: true)
#show figure.caption: set text(size: 9.5pt, style: "italic", fill: rgb("#44546a"))
#let mf-code(body) = block(width: 100%, fill: rgb("#f6f8fa"), stroke: 0.5pt + rgb("#d0d7de"), inset: 8pt, raw(block: true, body))
#let mf-quote(body) = ${
    look.quoteBar === undefined
      ? `block(width: 100%, inset: (x: 28pt, y: 3pt), { set text(fill: rgb("#333333"), style: "italic"); body })`
      : `block(width: 100%, stroke: (left: 3pt + rgb("${look.quoteBar}")), inset: (left: 14pt, y: 3pt), { set text(fill: rgb("#595959")); body })`
  }
#let mf-alert(color, label, body) = block(width: 100%, stroke: (left: 3pt + color), inset: (left: 14pt, y: 3pt), { block(below: 9pt, sticky: true, text(fill: color, weight: "bold", label)); body })
#let mf-rule = block(above: 16pt, below: 16pt, line(length: 100%, stroke: 0.75pt + rgb("#bfbfbf")))
#let mf-numbered(number, body) = { set math.equation(numbering: _ => number, number-align: right + horizon); body }
#let mf-title(body) = block(below: 12pt, text(size: 26pt, weight: "${weight(1)}", fill: ${color}, body))
#let mf-byline(size, body) = block(below: 9pt, text(size: size, fill: rgb("#595959"), body))
#let mf-abstract(body) = block(inset: (x: 24pt, y: 6pt), { set text(size: 10pt); body })
#let mf-in-contents = state("mf-in-contents", false)
#let mf-not-in-contents(body) = context if not mf-in-contents.get() { body }
#let mf-contents(target) = { block(below: 12pt, text(size: ${second}pt, weight: "${weight(1)}", fill: ${color}, "Contents")); show link: set text(fill: black); mf-in-contents.update(true); outline(title: none, target: target, indent: 1.2em); mf-in-contents.update(false) }
`.trim();
}
