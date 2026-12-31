# ADR-0024: How Word carries what it has no element for, and how our Word files look

- Status: **Accepted**
- Date: 2026-12-31
- Relates to: `SPEC.md` §4.2; `docs/ACTION-PLAN.md` items W-1 to W-16, L-1 to L-22, T-1 to T-8, M-1 to M-34; ADR-0004, ADR-0005
- Enforced by: scripts/check-docx-integrity.mjs

## Context

Word has no element for a quotation, an alert, a code block's language, a task list or front
matter. The writer and the reader each had their own idea of how to spell those, so some came back
and most did not. The writer also stated no paragraph spacing, and Word fills that silence with
8 points after every paragraph, list item, code line and table row. That was the "extra space" people
saw. A reference document made it worse: its parts were half replaced, and Word refused the result.

## Decision

**One table of conventions, which both sides follow.** They use styles and hidden names a person can
edit around without breaking.

| Thing | In the file |
| --- | --- |
| Quotation | Style `Block Text`; deeper quotations have a larger indent |
| Alert | Style `Callout Note`, `Callout Warning` and so on, with the label as its first paragraph |
| Code | Style `Source Code`, a paragraph per line; the language is a hidden bookmark on the first |
| Text continuing a list item | A paragraph with the item's indent and no number |
| Task | A checkbox control at the start of the item |
| Front matter | A title block, and the original text in a custom document property |
| Link to a heading | A bookmark named after the heading's address |
| Note cited twice | A cross-reference to the first citation |

**The built-in looks state everything.** Report, Academic and Minimal set spacing, fonts and table
layout explicitly, so nothing is left for Word to fill in. Report is the default.

**A reference document is added to, not replaced.** Its styles, numbering, headers, footers and
settings stay. Our parts are merged in under ids it does not use. Macros and remote templates are
left out, because a template can come from anyone.

**A gate checks the package.** `scripts/check-docx-integrity.mjs` writes every fixture with and without
each reference document and applies the rules Word enforces. `scripts/word_check.py` opens files in
real Word and is run before a release.

## Rejected alternatives

**Store the original Markdown inside the Word file and read it back.** The round trip would be
perfect and wrong: a file edited in Word would come back without the edits.

**Custom XML parts for alerts and code.** Word drops or detaches them when text is copied between
documents. A style travels with its paragraph.

**Mark the language with a style per language.** It would fill the style list with names nobody
asked for.

## Consequences

Renaming one of these styles in Word loses the construct and never the text. Bookmark names stay
hidden from the user because they start with an underscore. The rules in the integrity check are
those Word was seen to enforce, so a new kind of refusal needs a new rule.
