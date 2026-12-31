# Fixture Licences

Every committed file under `fixtures/` has exactly one row here. CI fails in both directions:
a file with no row, and a row with no file. See `README.md` for the procedure and
`../docs/CORPUS.md` §1 for the policy.

`local/` and `generated/` are gitignored and therefore exempt — nothing in them is committed.

The three files under `templates/` are listed here too. They live outside `fixtures/` because
they are shipped artifacts rather than test inputs, but they are committed binaries and the
question a reader asks is the same one, so they are answered in the same register rather than
in a second place. `TEMPLATES.md` §1 is the policy; these are the rows.

## Register

| Path | Source | Licence | Attribution | Derived from | Notes (failure mode caught) |
| --- | --- | --- | --- | --- | --- |
| md/clean-report.md | authored | Apache-2.0 | MarkForge | — | §2.1 baseline: if the easy path ever scores below near-perfect, something fundamental broke |
| md/nested-restarting-lists.md | authored | Apache-2.0 | MarkForge | — | §2.4: ordered-vs-unordered from numbering, three-level nesting, a list interrupted and resumed, and a list starting at 7 |
| md/inline-marks.md | authored | Apache-2.0 | MarkForge | — | Inline span fidelity: combined marks, hard breaks, and escaped characters that must not re-escape on a second pass |
| md/unicode-edge-cases.md | authored | Apache-2.0 | MarkForge | — | §2.11: ZWJ sequences, skin-tone modifiers, combining marks, non-breaking spaces that must survive whitespace collapsing, CJK, and RTL |
| md/tables.md | authored | Apache-2.0 | MarkForge | — | §2.5: alignment markers and inline formatting inside cells |
| html/spans-ground-truth.html | authored | Apache-2.0 | MarkForge | — | §2.5 ground truth: HTML states rowspan/colspan explicitly, so this is what the DOCX and PDF table paths are measured against. Also covers cells holding block content |
| html/semantic-structure.html | authored | Apache-2.0 | MarkForge | — | HTML-to-IR mapping breadth: nested and start-offset lists, description lists, figure/figcaption binding, fenced code with a language class |
| html/word-export.html | authored | Apache-2.0 | MarkForge | — | Saved from real Word as "Web Page", document information removed: lists as paragraphs with typed markers, conditional comments, an equation in a comment, a footnote, Windows-1252 text |
| html/word-export-filtered.html | authored | Apache-2.0 | MarkForge | — | The same document saved from real Word as "Web Page, Filtered": no list information at all beyond indents and 7 point padding |
| html/google-docs-clipboard.html | authored | Apache-2.0 | MarkForge | — | Written by hand in the shape Google Docs puts on the clipboard: a `<b>` of normal weight around everything, formatting in span styles, nested lists beside their item instead of inside it |
| html/web-page.html | authored | Apache-2.0 | MarkForge | — | An ordinary site page: menus, footer, scripts, hidden text and buttons around an article written with bare divs, unclosed paragraphs and a KaTeX style equation |
| office/workbook.xlsx | authored | Apache-2.0 | MarkForge | — | Saved by real Excel, document information removed: dates, shares, prices and fractions stored as bare numbers, a hidden sheet, row and column, merges across them, a stray far cell, links, half-bold text, an Excel table |
| office/workbook.expected.md | authored | Apache-2.0 | MarkForge | — | What `workbook.xlsx` should read as, checked against the cells as Excel displayed them |
| office/number-formats.json | authored | Apache-2.0 | MarkForge | — | Number formats with the text real Excel showed for each, so the formatter is held to Excel and not to our reading of the standard |
| office/dates-1904.xlsx | authored | Apache-2.0 | MarkForge | — | Saved by real Excel with the 1904 date system, where every date reads four years early if the setting is ignored |
| office/deck.pptx | authored | Apache-2.0 | MarkForge | — | Saved by real PowerPoint, document information removed: slides out of file order, notes on one later slide, a hidden slide, merged table cells, loose text boxes, a group, a list starting at 3, a picture |
| md/generated-profile-source.md | authored | Apache-2.0 | MarkForge | — | Shared input for the §2.15 generated DOCX fixtures, so the same content can be compared across the different ways a library emits it |
| agentify/clean/product-spec.md | authored | Apache-2.0 | MarkForge | — | §2.14(a) productSpec. Holds one half of each near-duplicate pair; the other half is in architecture.md |
| agentify/clean/architecture.md | authored | Apache-2.0 | MarkForge | — | §2.14(a) decisionRecord. Restates two of the spec's constraints with near-zero lexical overlap, which is what makes §10.4 need embeddings rather than a text threshold |
| agentify/clean/api-contract.html | authored | Apache-2.0 | MarkForge | — | §2.14(a) apiContract, and the HTML input in a mixed-format set — §10.1 claims ingest is just the adapters, and a single-format corpus would not test it |
| agentify/clean/runbook.md | authored | Apache-2.0 | MarkForge | — | §2.14(a) runbook. The deterministic extractor categories live here: commands in fences, NAME=value environment variables, and one antiPattern |
| agentify/clean/conventions.docx | authored | Apache-2.0 | MarkForge | — | §2.14(a) codingConventions, and the DOCX input. Rendered from authored Markdown by scripts/build-agentify-corpus.mjs |
| agentify/classification/weekly.md | authored | Apache-2.0 | MarkForge | — | Role-classification holdout: meeting notes with no role word in the filename and a date for a title, so the role is only in the body |
| agentify/classification/overview.md | authored | Apache-2.0 | MarkForge | — | Holdout: a product spec wearing a decision record's clothes — an `## Decision` heading and a `**Rationale:**` paragraph over requirements. Catches a classifier fooled by format |
| agentify/classification/README.md | authored | Apache-2.0 | MarkForge | — | Holdout: a filename that suggests anything over a body that is only coding conventions. Catches a classifier leaning on the filename |
| agentify/classification/platform.md | authored | Apache-2.0 | MarkForge | — | Holdout: architecture described in prose with none of the architecture heading vocabulary |
| agentify/classification/checks.md | authored | Apache-2.0 | MarkForge | — | Holdout: testPolicy, a role none of the other three sets contain, so nothing about it was exercised while the rules were written |
| agentify/classification/expected-units.json | authored | Apache-2.0 | MarkForge | — | The holdout key, fixed before the rules were run against it and not adjusted afterwards. The rules score 1 of 5 |
| agentify/conflicting/deploy-guide.md | authored | Apache-2.0 | MarkForge | — | §2.14(b) newer source: NIMBUS_BATCH_TIMEOUT_MS=30000 and `pnpm build` |
| agentify/conflicting/ops-runbook.md | authored | Apache-2.0 | MarkForge | — | §2.14(b) older source: the same two facts with different values, so the conflict is structural rather than a matter of phrasing |
| agentify/conflicting/service-overview.md | authored | Apache-2.0 | MarkForge | — | §2.14(b) third document with no conflict, so a detector that fires on it is producing a false positive |
| agentify/oversized/engineering-handbook.md | authored | Apache-2.0 | MarkForge | — | §2.14(c) thirty convention units, sized to overflow a small target budget and force §10.5's progressive disclosure |
| agentify/oversized/glossary.md | authored | Apache-2.0 | MarkForge | — | §2.14(c) eight glossaryTerm units from a definition list |
| agentify/clean/expected-units.json | authored | Apache-2.0 | MarkForge | — | Answer key for §2.14(a), written before the extractor existed: expected units, roles, and the two near-duplicate pairs. Authored ground truth, not a captured snapshot — a snapshot would bless whatever the first implementation happened to do |
| agentify/conflicting/expected-units.json | authored | Apache-2.0 | MarkForge | — | Answer key for §2.14(b): the two expected conflicts and one negative case, so a false positive is as visible as a miss |
| agentify/oversized/expected-units.json | authored | Apache-2.0 | MarkForge | — | Answer key for §2.14(c): the unit counts budgeting must place, and the rule that every unit appears somewhere even when the primary file overflows |
| agentify/dedup/signing-policy.md | authored | Apache-2.0 | MarkForge | — | §2.17. The live §10.4 grading set, authored 2026-08-01 after §2.16 was retired for contamination. Holds one side of all three recall pairs and of two hard negatives |
| agentify/dedup/sealing-operations.md | authored | Apache-2.0 | MarkForge | — | §2.17. The other side, plus both environment variables of the entityKey negative. Renamed from custody-handbook.md: `handbook` classified the document as codingConventions, which routed every sentence to a different category and blocked all six pairs (CORPUS §2.17.2) |
| agentify/dedup/expected-units.json | authored | Apache-2.0 | MarkForge | — | §2.17 answer key. Records the expected merge verdicts under §2.14.1, and the retired §2.16 cases with why each was contaminated |
| docx/messy-direct-formatting.docx | generated | Apache-2.0 | MarkForge | `../scripts/build-messy-fixtures.mjs` | §2.3: headings are Normal paragraphs made bold and large by hand, so heading recovery must work from run-level evidence with nothing in the style cascade. Contains a bold phrase mid-sentence that must stay emphasis, and ALL-CAPS body text that must not become a heading |
| docx/messy-whitespace-as-structure.docx | generated | Apache-2.0 | MarkForge | `../scripts/build-messy-fixtures.mjs` | §2.3: empty paragraphs used as spacing, `w:br` runs used as paragraph breaks, and leading tabs used as indentation — structure expressed as whitespace, which normalisation must collapse without losing the block boundaries |
| docx/messy-manual-numbering.docx | generated | Apache-2.0 | MarkForge | `../scripts/build-messy-fixtures.mjs` | §2.3: list markers typed as literal text with no `numbering.xml` at all. Includes `1998 was the year…` as a trap: a paragraph starting with digits is not automatically a list item |
| docx/messy-inconsistent-cascade.docx | generated | Apache-2.0 | MarkForge | `../scripts/build-messy-fixtures.mjs` | §2.3: `Heading2 basedOn Heading1` but `Heading3 basedOn Normal`, a 1→3 level skip, and a reference to an undefined `Heading4` — the style chain cannot be trusted to be well-formed |
| docx/messy-mixed-fonts.docx | generated | Apache-2.0 | MarkForge | `../scripts/build-messy-fixtures.mjs` | §2.3: a `+mj-lt` theme token alongside explicitly named fonts, and three different sizes at one logical heading level, so size alone cannot determine level |
| docx/messy-combined.docx | generated | Apache-2.0 | MarkForge | `../scripts/build-messy-fixtures.mjs` | §2.3: every defect above in one document, plus a merged-cell table and an equation typed as plain text. The realistic case — defects co-occur, and a fix for one must not depend on the others being absent |
| docx/manuscript-footnotes-equations.docx | generated | Apache-2.0 | MarkForge | `../scripts/build-corpus-fixtures.mjs` | §2.2: three footnotes with Word's separator entries, a display OMML equation with a caption, and an inline OMML equation. The inline one is the case the phrasing walk dropped silently for five phases |
| docx/manuscript-endnotes-crossrefs.docx | generated | Apache-2.0 | MarkForge | `../scripts/build-corpus-fixtures.mjs` | §2.2: endnotes rather than footnotes, plus a REF field cross-reference whose cached result is the visible text and whose instruction is the thing worth recovering |
| docx/tables-merged-horizontal.docx | generated | Apache-2.0 | MarkForge | `../scripts/build-corpus-fixtures.mjs` | §2.5: w:gridSpan across two columns, a two-row header GFM cannot express, and a full-width merged divider row |
| docx/tables-merged-vertical.docx | generated | Apache-2.0 | MarkForge | `../scripts/build-corpus-fixtures.mjs` | §2.5: w:vMerge restart and continue over three rows, plus a header column. The continuation cells are the ones a naive reader emits as empty |
| docx/tables-block-content.docx | generated | Apache-2.0 | MarkForge | `../scripts/build-corpus-fixtures.mjs` | §2.5: a cell holding three paragraphs and a numbered list, and a cell holding a nested table. SPEC §2.7.1 widened TableCell.children for exactly this |
| docx/tables-merged-combined.docx | generated | Apache-2.0 | MarkForge | `../scripts/build-corpus-fixtures.mjs` | §2.5: horizontal and vertical merges, a two-row header, and a spanning footer row in one table, so a score change names the construct that moved |
| docx/tracked-changes-single-author.docx | generated | Apache-2.0 | MarkForge | `../scripts/build-corpus-fixtures.mjs` | §2.12: w:ins and w:del from one author, both inline and as whole paragraphs. The simple case a reader must get right before the overlapping one |
| docx/tracked-changes-two-authors.docx | generated | Apache-2.0 | MarkForge | `../scripts/build-corpus-fixtures.mjs` | §2.12: overlapping revisions from two authors in one sentence, the case CORPUS §2.12 names as where a range-based revision model corrupts and SPEC §2.3's wrapping nodes earn their keep |
| docx/comments-anchored.docx | generated | Apache-2.0 | MarkForge | `../scripts/build-corpus-fixtures.mjs` | §2.12: two comments with anchor ranges, one spanning several words and one a whole sentence. All three anchor elements sat in the adapter's property-element list until 2026-08-01, so comments were discarded silently |
| md/flavor-probe.md | authored | Apache-2.0 | MarkForge | — | §2.13: the construct-dense probe for the seven SPEC §4.1 flavour presets — front matter, a footnote, inline and display math, an admonition, and a table. That set is what separates all seven on output bytes |
| md/rtl-arabic.md | authored | Apache-2.0 | MarkForge | — | §2.10 **PROVISIONAL — no native-speaker review.** Arabic RTL with embedded Latin to force a bidi transition, Arabic-Indic against Latin digits, and Arabic punctuation. Trusted for byte-preservation and grapheme counting only, not as a judgement that the prose is idiomatic |
| md/rtl-hebrew.md | authored | Apache-2.0 | MarkForge | — | §2.10 **PROVISIONAL — no native-speaker review.** Hebrew RTL with embedded Latin, plus niqqud (combining marks) and Hebrew gershayim. Same trust boundary as the Arabic file |
| md/cjk-japanese.md | authored | Apache-2.0 | MarkForge | — | §2.10 **PROVISIONAL — no native-speaker review.** Japanese with full-width punctuation against half-width, kagi and double-kagi brackets, wave dash and ellipsis, and hiragana/katakana/kanji/Latin mixing. No spaces between words, which is the line-breaking case |
| md/cjk-chinese.md | authored | Apache-2.0 | MarkForge | — | §2.10 **PROVISIONAL — no native-speaker review.** Simplified Chinese with full-width punctuation, book-title marks, enumeration comma, and a simplified/traditional contrast pair. Same trust boundary |
| docx/generated-no-theme.docx | generated | Apache-2.0 | MarkForge | `../scripts/build-messy-fixtures.mjs` | §2.15: what a library emits — no `theme1.xml`, so font tokens cannot resolve; empty `dc:creator`; millisecond-precision timestamps; `ListParagraph` plus `numPr` instead of a list style; and declared-but-empty comments, footnotes, and endnotes parts |
| docx/generated-run-per-word.docx | generated | Apache-2.0 | MarkForge | `../scripts/build-messy-fixtures.mjs` | §2.15: one `w:r` per word, which is what several generators produce. Runs must merge back into whole text nodes or every inline span measurement is wrong. Also a 1→3 heading skip |
| docx/messy-ambiguous-headings.docx | generated | Apache-2.0 | MarkForge | `../scripts/build-messy-fixtures.mjs` | §2.3 and the **ambiguous subset**: four lines at 12pt bold against an 11pt body, which scores 0.536 against 0.464 — a margin of 0.073, inside `ambiguityMargin`. Three are section labels and one is a bold lead-in sentence, identically formatted, so no font rule can separate them and the deterministic path is wrong about one by construction. Built because *no* existing fixture produced a single ambiguous decision |
| pdf/scanned-150dpi.pdf | generated | Apache-2.0 | MarkForge | `../scripts/build-scanned-fixtures.mjs` | §2.7: a page with no text layer at all, rasterised from `md/scanned-source.md` at 150 DPI with skew and speckle. Catches missing-text-layer detection, OCR routing, and confidence propagation. The 300 and 600 DPI variants are generated into the gitignored `generated/` per §4's size rule |
| md/scanned-source.md | authored | Apache-2.0 | MarkForge | — | Ground truth for the §2.7 scans: the exact text the raster contains, so OCR accuracy is measured rather than eyeballed. No real scan comes with a transcript |
| expected/ambiguous-headings-truth.md | authored | Apache-2.0 | MarkForge | — | Answer key for `docx/messy-ambiguous-headings.docx`. Its subheadings are level 4 because that is what a 1.09 size ratio yields and no tie-break can change it — writing `##` would measure the size-to-level mapping instead of the heading-versus-prose decision under test |
| expected/baselines.json | generated | Apache-2.0 | MarkForge | the five fixtures above | Committed measurements; CI fails on a regression beyond tolerance (ADR-0010) |
| templates/academic-manuscript.docx | authored | Apache-2.0 | MarkForge | — | The primary reference template and the round-trip gate document (TEMPLATES.md §2.1). Structurally modelled on the IEEE conference template but written from scratch with Pandoc style names, so no publisher template is redistributed. Contains OMML, footnotes, embedded images, and cross-references — constructs the DOCX writer cannot yet produce, which is what makes it a gate |
| templates/technical-documentation.docx | authored | Apache-2.0 | MarkForge | — | Reference template for software documentation. Full 38-name Pandoc set |
| templates/clean-report.docx | authored | Apache-2.0 | MarkForge | — | Reference template for business reports. Full 38-name Pandoc set, no figures — the one template that exercises the style vocabulary without images |
| expected/agentify-extraction.json | generated | Apache-2.0 | MarkForge | the agentify/ source sets | Committed agentify measurements: extraction recall and precision against the authored answer keys, and role-classification accuracy. CI fails on a regression and reports an improvement without failing, since an unexplained rise needs a human to confirm the metric did not simply break |
| expected/agentify-llm-diff.txt | generated | Apache-2.0 | MarkForge | — | What `--llm` changes about `agentify/dedup`, asserted rather than printed. Empty is the expected state since CORPUS §2.14.1 became a veto. Regenerated by `scripts/check-agentify.mjs --update` |
| expected/test-skips.json | generated | Apache-2.0 | MarkForge | — | Every conditional skip in the suite, with its reason and what would make it run. Regenerated by `scripts/check-test-collection.mjs --update` |

**Every fixture here is ours** — either authored directly or generated by a script in this
repo, which `../docs/CORPUS.md` §1 rule 3 prefers precisely because it lets us control which
construct is under test. A found document would exercise more constructs at once and tell us
less about which one regressed.

The `docx/` rows are `generated` rather than `authored`: they are written by
`../scripts/build-messy-fixtures.mjs`, and `node scripts/build-messy-fixtures.mjs --check`
fails if a committed file no longer matches its generator. Committing the output rather than
building it on demand means a test needs no build step and a fixture cannot silently change
underneath one. They are still ours to license, so `derived` — which is for upstream work —
does not apply.

Categories still to come: §2.12 (tracked changes and comments), §2.2 (scanned documents), and
the rest of `../docs/CORPUS.md` §2. Their absence is a stated gap, not an oversight — see
`../docs/CORPUS.md` §5 and `../docs/STATUS.md`.
| edge-cases/assistant-answer.md | authored | Apache-2.0 | MarkForge | — | Pasted AI answer: numbered steps interrupted by code, `\\( \\)` maths, symbols |
| edge-cases/blocks.md | authored | Apache-2.0 | MarkForge | — | Front matter, quotes, alerts, code, footnotes cited twice, details, page break markers |
| edge-cases/control-characters.md | authored | Apache-2.0 | MarkForge | — | ANSI colour and control characters, which XML cannot hold and Word refuses |
| edge-cases/html.md | authored | Apache-2.0 | MarkForge | — | HTML blocks and inline tags as README files use them; none may vanish or leave a blank paragraph |
| edge-cases/images.md | authored | Apache-2.0 | MarkForge | — | Relative, remote, reference, linked, HTML and `data:` images |
| edge-cases/inline.md | authored | Apache-2.0 | MarkForge | — | Inline marks, every link form, entities, escapes, breaks |
| edge-cases/lists.md | authored | Apache-2.0 | MarkForge | — | Items holding paragraphs, code, quotes and tables; mixed nesting; restarts; task lists |
| edge-cases/math.md | authored | Apache-2.0 | MarkForge | — | Equations in every position and delimiter, beside prices |
| edge-cases/money.md | authored | Apache-2.0 | MarkForge | — | Dollar amounts and shell variables that are not maths |
| edge-cases/pic.png | authored | Apache-2.0 | MarkForge | — | The picture the image cases point at, generated |
| edge-cases/tables.md | authored | Apache-2.0 | MarkForge | — | Alignment, wide tables, merged HTML table, breaks in cells |
| edge-cases/unclosed-math.md | authored | Apache-2.0 | MarkForge | — | One unclosed `$$` once deleted the rest of the document |
| edge-cases/unicode.md | authored | Apache-2.0 | MarkForge | — | CJK, Arabic, Hebrew, emoji and mathematical symbols |
| edge-cases/word-refused.md | authored | Apache-2.0 | MarkForge | — | Every construct that once produced a file Word would not open |
| docx/word-made-template.dotx | authored | Apache-2.0 | MarkForge | — | Saved by Word itself, with letterhead, page numbers, a list and a footnote: nine of ten such reference documents once produced a file Word would not open |
| word/code.docx | authored | Apache-2.0 | MarkForge | — | Written by real Word. Code in Consolas with no style; indentation and blank lines were once removed |
| word/code.md | authored | Apache-2.0 | MarkForge | — | What a person would write for code.docx; the reader is compared with it |
| word/contract.docx | authored | Apache-2.0 | MarkForge | — | Written by real Word. Legal numbering (1.1.1) on three levels, which Markdown can only show as nested lists |
| word/contract.md | authored | Apache-2.0 | MarkForge | — | What a person would write for contract.docx; the reader is compared with it |
| word/curriculum-vitae.docx | authored | Apache-2.0 | MarkForge | — | Written by real Word. A table with its borders switched off that only sets columns side by side, lines set with tab stops, clauses labelled by hand |
| word/curriculum-vitae.md | authored | Apache-2.0 | MarkForge | — | What a person would write for curriculum-vitae.docx; the reader is compared with it |
| word/equations.docx | authored | Apache-2.0 | MarkForge | — | Written by real Word. One equation in a sentence and one on its own line, as Word builds them |
| word/equations.md | authored | Apache-2.0 | MarkForge | — | What a person would write for equations.docx; the reader is compared with it |
| word/form.docx | authored | Apache-2.0 | MarkForge | — | Written by real Word. Checkbox controls in a list and a text control in a sentence |
| word/form.md | authored | Apache-2.0 | MarkForge | — | What a person would write for form.docx; the reader is compared with it |
| word/letter.docx | authored | Apache-2.0 | MarkForge | — | Written by real Word. Shift+Enter in an address and a signature, blank lines as spacing; the lines were once glued together |
| word/letter.md | authored | Apache-2.0 | MarkForge | — | What a person would write for letter.docx; the reader is compared with it |
| word/links.docx | authored | Apache-2.0 | MarkForge | — | Written by real Word. A web link, a fragment, a bookmark on a heading and a link kept as a field code |
| word/links.md | authored | Apache-2.0 | MarkForge | — | What a person would write for links.docx; the reader is compared with it |
| word/list-styles.docx | authored | Apache-2.0 | MarkForge | — | Written by real Word. List Bullet 2 and List Continue, which nest by indent and not by level; a list that restarts |
| word/list-styles.md | authored | Apache-2.0 | MarkForge | — | What a person would write for list-styles.docx; the reader is compared with it |
| word/notes.docx | authored | Apache-2.0 | MarkForge | — | Written by real Word. Two footnotes and an endnote that share the number 1 in the file |
| word/notes.md | authored | Apache-2.0 | MarkForge | — | What a person would write for notes.docx; the reader is compared with it |
| word/numbered-headings.docx | authored | Apache-2.0 | MarkForge | — | Written by real Word. Headings numbered through a list definition, a generated table of contents, a cross-reference |
| word/numbered-headings.md | authored | Apache-2.0 | MarkForge | — | What a person would write for numbered-headings.docx; the reader is compared with it |
| word/pictures.docx | authored | Apache-2.0 | MarkForge | — | Written by real Word. A captioned, a small, a floating and a linked picture |
| word/pictures.md | authored | Apache-2.0 | MarkForge | — | What a person would write for pictures.docx; the reader is compared with it |
| word/quotes-and-breaks.docx | authored | Apache-2.0 | MarkForge | — | Written by real Word. Quote and Intense Quote, a drawn line, a page break and a section break |
| word/quotes-and-breaks.md | authored | Apache-2.0 | MarkForge | — | What a person would write for quotes-and-breaks.docx; the reader is compared with it |
| word/report.docx | authored | Apache-2.0 | MarkForge | — | Written by real Word. A small report as a person makes it: Title, headings, partly bold sentences, nested bullets, a right-aligned column |
| word/report.md | authored | Apache-2.0 | MarkForge | — | What a person would write for report.docx; the reader is compared with it |
| word/review.docx | authored | Apache-2.0 | MarkForge | — | Written by real Word. Tracked insertion and deletions, one of a whole paragraph, and a comment |
| word/review.md | authored | Apache-2.0 | MarkForge | — | What a person would write for review.docx; the reader is compared with it |
| word/steps-with-pictures.docx | authored | Apache-2.0 | MarkForge | — | Written by real Word. Numbered steps interrupted by a picture and a table; the number once restarted at 1 after each |
| word/steps-with-pictures.md | authored | Apache-2.0 | MarkForge | — | What a person would write for steps-with-pictures.docx; the reader is compared with it |
| word/symbols.docx | authored | Apache-2.0 | MarkForge | — | Written by real Word. Wingdings and Symbol characters, Chinese, Arabic, emoji, a no-break space |
| word/symbols.md | authored | Apache-2.0 | MarkForge | — | What a person would write for symbols.docx; the reader is compared with it |
| word/tables.docx | authored | Apache-2.0 | MarkForge | — | Written by real Word. A styled header row, a repeated header row, a line break and a pipe in cells, a caption above |
| word/tables.md | authored | Apache-2.0 | MarkForge | — | What a person would write for tables.docx; the reader is compared with it |
| word/text-boxes.docx | authored | Apache-2.0 | MarkForge | — | Written by real Word. A text box and a labelled shape, each stored twice; their words once disappeared |
| word/text-boxes.md | authored | Apache-2.0 | MarkForge | — | What a person would write for text-boxes.docx; the reader is compared with it |
| word/typed-by-hand.docx | authored | Apache-2.0 | MarkForge | — | Written by real Word. No styles at all: large bold headings, bullets and numbers typed as text, a year that is not a list |
| word/typed-by-hand.md | authored | Apache-2.0 | MarkForge | — | What a person would write for typed-by-hand.docx; the reader is compared with it |

## Row format

```
| docx/nested-restarting-lists.docx | authored | Apache-2.0 | MarkForge | — | Exercises w:startOverride |
```

- **Source** — one of `authored`, `public domain`, `permissive`, or `derived`
  (`../docs/CORPUS.md` §1 rule 3, in order of preference).
- **Licence** — the actual licence, not the project's. Apache-2.0 in the root does not cover
  this directory.
- **Attribution** — the credit line the licence requires, verbatim. `MarkForge` for our own work.
- **Derived from** — for `derived` rows, the upstream file and the conversion applied, so the
  chain is auditable. `—` otherwise.
- **Notes** — the failure mode this fixture catches, in one line. Not optional: a fixture whose
  failure mode cannot be named does not belong in the corpus.

## Not in the register, deliberately

| File | Why not |
| --- | --- |
| `local/ieee-conference-template.docx` | IEEE provides it for authors preparing IEEE submissions and grants no redistribution right, so it is gitignored rather than committed. It is the structural model for our authored `academic-manuscript.docx`; see `../docs/TEMPLATES.md` §3.1. |
| `local/sample001.docx` | Owner's own work, so copyright is not the obstacle — but it contains real names including a third party's, which `../docs/CORPUS.md` rule 4 forbids. **Committable after substituting invented names**; every defect it exercises survives that edit. Measurements in `../docs/CORPUS.md` §2.3. |
| `local/tessdata/eng.traineddata` | Apache-2.0, from `tesseract-ocr/tessdata_fast`. Not committed: 4 MB of third-party model weights, and `../docs/CORPUS.md` §4 keeps anything that size out of git when a committed script reproduces it. Fetched by `../scripts/fetch-ocr-assets.mjs`. |
| `local/found-scans/nasa-19730010146.pdf` | **Public domain** as a work of the US federal government (NASA NTRS 19730010146). Licence is not the reason it is gitignored — size is, under the same §4 rule. It is the found scan of `../docs/CORPUS.md` §2.7. |
| `local/sample002.docx` | Owner's own work, but a **confidential conference peer review** identifying an unpublished submission by paper ID and title. Committing it would publish a review of someone else's unpublished paper. **Permanently local — not an anonymization candidate.** |

This table exists so that "why isn't the obvious fixture here?" has a written answer, rather
than looking like an oversight. Note that two of the three rows fail on grounds *other* than
licensing: rule 4 and confidentiality are independent gates, and a file can be fully ours to
license and still belong nowhere near the corpus.
