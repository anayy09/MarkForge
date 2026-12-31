# ADR-0023: Equations are TeX in the document, with Word's markup kept alongside

- Status: **Accepted**
- Date: 2026-12-31
- Relates to: `SPEC.md` §2.3; `docs/ACTION-PLAN.md` items E-1 to E-18; ADR-0003, ADR-0015
- Enforced by: packages/math/test/equations.test.ts

## Context

Every equation was lost somewhere. Markdown equations never reached Word. Word equations reached
Markdown, HTML and PDF as raw XML: 24 short ones made 21 KB of it. PDF printed TeX source. The
document model had one node for TeX and another for Word markup, and nothing could turn either into
the other, so every writer had an equation it could not express.

## Decision

**The document stores TeX.** `Math` and `InlineMath` hold it in `value`. It is what Markdown already
contains, what people and AI assistants write, and the only one of the four notations a person can
read when a conversion fails.

**Word's own markup travels with it.** An equation read from Word keeps the original in `omml`, so
Word to Word is exact even where TeX has no name for something. A writer for any other format uses
the TeX. `equationBlock` remains only for a Word equation that cannot be read as TeX.

**`@markforge/math` does every conversion, through one tree.** Temml turns TeX into MathML. One
reader turns that into a small tree of fractions, scripts, sums and brackets. Word markup and Typst
are each a plain walk over the tree, so they cannot disagree about what an expression means. Word
markup to TeX is a separate reader, and its result is parsed again before it is returned.

**An equation that cannot be converted is refused with a reason, and the caller shows its source.**
No function throws, returns an empty equation, or drops part of one without a note.

**Limits are fixed.** Length, nesting and expansion are capped, because TeX is a programming language
and a line of it can ask for gigabytes.

**Numbers appear when the document asks for them.** TeX numbers `equation` and `align` by itself, but
Markdown viewers do not, so an unrequested number would be a surprise. The first `\label` is the
request. From then on numbering follows TeX.

## Rejected alternatives

**Store Word markup, or MathML.** Neither can be read or edited in Markdown, which is where most
equations start.

**`docx` math classes, or a ready-made TeX to Word library.** The ones tried covered less, were wrong
on some input without saying so, or had a licence we should avoid. The audit compared them on 103
expressions.

**`tex2typst` for PDF.** It is a second TeX parser with its own coverage and its own mistakes, so an
equation could work in Word and fail in PDF. It also passes text through, and ADR-0003 needs a
guarantee that no text can become Typst code. The walk writes nothing bare except single letters and
plain numbers.

**MathML to Word through Microsoft's stylesheet.** It ships with Office, may not be redistributed, and
needs an XSLT engine.

**A picture of each equation.** Always looks right and can never be edited, which is the point of
converting to Word.

## Consequences

- One dependency, `temml` 0.14.1: MIT, no dependencies of its own, no DOM.
- Word has no fixed bracket sizes and no lines inside an equation's table. `\big` is kept by an
  invisible prop of the right height. Vertical rules become separators, a full frame becomes a box,
  and other horizontal rules are left out with a note.
- TeX that comes back from Word means the same but is not the same text: `\dfrac` returns as `\frac`
  and `\R` as `\mathbb{R}`.
- The Unicode table is written out in `symbols.ts`, so importing the package costs nothing. A test
  compares every entry with Temml.
