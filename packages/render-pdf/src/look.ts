/**
 * The Report look in Typst: the same sizes, colours and spacing the Word writer uses, in the
 * fonts that ship with MarkForge.
 *
 * This is the only Typst source written by hand. Document text reaches it as arguments.
 */

/** Points. The writer needs them to fit pictures to the page. */
export const PAGE = { width: 451, height: 690 };

/** Points, for levels 1 to 6. The same numbers are in the text below. */
export const HEADING_SIZES = [20, 15, 12.5, 11, 11, 11];

export const ALERTS: Record<string, { label: string; color: string }> = {
  note: { label: "Note", color: "#0969da" },
  tip: { label: "Tip", color: "#1a7f37" },
  important: { label: "Important", color: "#8250df" },
  warning: { label: "Warning", color: "#9a6700" },
  caution: { label: "Caution", color: "#cf222e" },
  custom: { label: "Note", color: "#57606a" },
};

export const LOOK = `
#set page(paper: "a4", margin: 72pt, numbering: "1")
#set text(font: ("Libertinus Serif", "Libertinus Math", "DejaVu Sans Mono"), size: 11pt, hyphenate: false)
#set par(leading: 0.62em, spacing: 13pt, justify: false)
#set heading(numbering: none)
#show heading: set text(fill: rgb("#1f3864"), weight: "bold")
#show heading: set block(sticky: true)
#show heading.where(level: 1): set text(size: 20pt)
#show heading.where(level: 1): set block(above: 24pt, below: 14pt)
#show heading.where(level: 2): set text(size: 15pt)
#show heading.where(level: 2): set block(above: 22pt, below: 13pt)
#show heading.where(level: 3): set text(size: 12.5pt)
#show heading.where(level: 3): set block(above: 18pt, below: 12pt)
#show heading: it => if it.level < 4 { it } else { set text(size: 11pt); set block(above: 16pt, below: 11pt); it }
#show link: set text(fill: rgb("#0563c1"))
#show raw: set text(font: ("DejaVu Sans Mono", "Libertinus Math", "Libertinus Serif"), size: 1.02em)
#set raw(theme: none)
#show math.equation: set text(font: ("Libertinus Math", "Libertinus Serif"))
#set math.equation(numbering: none, supplement: none)
#set list(marker: ([\\u{2022}], [\\u{25e6}], text(size: 7pt, [\\u{25aa}])), indent: 6pt, body-indent: 8pt)
#set enum(indent: 6pt, body-indent: 8pt)
#set table(stroke: 0.5pt + rgb("#bfbfbf"), inset: (x: 6pt, y: 5pt))
#show table: set text(size: 10pt)
#show table: set par(spacing: 8pt)
#let mf-small-table(size, inset, body) = { show table: set text(size: size); set table(inset: (x: inset, y: 4pt)); body }
#set footnote.entry(separator: line(length: 30%, stroke: 0.5pt + rgb("#808080")))
#show footnote.entry: set text(size: 9pt)
#show figure: set block(breakable: true)
#show figure.caption: set text(size: 9.5pt, style: "italic", fill: rgb("#44546a"))
#let mf-code(body) = block(width: 100%, fill: rgb("#f6f8fa"), stroke: 0.5pt + rgb("#d0d7de"), inset: 8pt, raw(block: true, body))
#let mf-quote(body) = block(width: 100%, stroke: (left: 3pt + rgb("#4472c4")), inset: (left: 14pt, y: 3pt), { set text(fill: rgb("#595959")); body })
#let mf-alert(color, label, body) = block(width: 100%, stroke: (left: 3pt + color), inset: (left: 14pt, y: 3pt), { block(below: 9pt, sticky: true, text(fill: color, weight: "bold", label)); body })
#let mf-rule = block(above: 16pt, below: 16pt, line(length: 100%, stroke: 0.75pt + rgb("#bfbfbf")))
#let mf-numbered(number, body) = { set math.equation(numbering: _ => number, number-align: right + horizon); body }
#let mf-title(body) = block(below: 12pt, text(size: 26pt, weight: "bold", fill: rgb("#1f3864"), body))
#let mf-byline(size, body) = block(below: 9pt, text(size: size, fill: rgb("#595959"), body))
#let mf-abstract(body) = block(inset: (x: 24pt, y: 6pt), { set text(size: 10pt); body })
#let mf-in-contents = state("mf-in-contents", false)
#let mf-not-in-contents(body) = context if not mf-in-contents.get() { body }
#let mf-contents(target) = { block(below: 12pt, text(size: 15pt, weight: "bold", fill: rgb("#1f3864"), "Contents")); show link: set text(fill: black); mf-in-contents.update(true); outline(title: none, target: target, indent: 1.2em); mf-in-contents.update(false) }
`.trim();
