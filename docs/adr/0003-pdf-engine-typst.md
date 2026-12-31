# ADR-0003: PDF rendering engine — Typst

- Status: **Confirmed by reviewer; built 2026-08-01**
- Date: 2026-07-29
- Relates to: brief §5.4, §3.1, §8; `SPEC.md` §4.3
- Enforced by: scripts/check-pdf-determinism.mjs

## Context

Brief §5.4 asks for one primary PDF engine with a documented rationale, and lists hard
requirements: embedded fonts, no font substitution, deterministic pagination, working table
of contents and internal links, correct table breaking, figure and caption placement. Brief
§3.1 additionally requires byte-identical output for identical input, and brief §8 requires
a browser build.

Brief §5.1 also identifies "Markdown to PDF routed through Word" as a root cause of poor
output, so the engine must render directly from the IR.

## Decision

**Typst**, via `@myriaddreamin/typst.ts` (0.7.0, Apache-2.0, published 2026-06-01). The IR
is rendered to Typst markup, then compiled to PDF. `--ignore-system-fonts` is always on,
fonts come from the profile and are embedded, and `SOURCE_DATE_EPOCH` supplies any
timestamp.

Verified properties that decided it: deterministic output regardless of OS or installed
fonts; its own layout engine rather than a browser's; `SOURCE_DATE_EPOCH` honoured per the
reproducible-builds specification; `--ignore-system-fonts` plus `--font-path` to eliminate
substitution; PDF/A and PDF/UA output; and a WASM build.

## Rejected alternatives

**HTML + Paged.js + headless Chromium.** The tempting choice, since we need an HTML
renderer anyway and it would mean one template language instead of two. Rejected on three
grounds, any one of which is disqualifying: pagination shifts between Chrome versions, so
brief §3.1's byte-identical requirement is unachievable, not merely hard; Chromium is a very
large binary dependency for a toolkit whose core must be offline-installable; and it cannot
run inside a web page, so the browser surface in brief §8 would lose PDF entirely. Retained
as a comparison target in the visual-regression suite.

**LaTeX via Tectonic.** Best typography available and unmatched math handling. Rejected on
toolchain weight, compile speed, and hostile error messages — but the deciding factor is
that escaping arbitrary user document text into LaTeX safely is an unbounded source of
correctness bugs. Every document containing `\`, `$`, `%`, `&`, `#`, `_`, `{`, or `}` in
unexpected combinations is a potential silent corruption. Typst's data model does not have
that failure class.

**Direct PDF construction with `pdf-lib`.** Total control, minimal dependency. Rejected: it
has no layout engine, so we would write pagination, line breaking, widow/orphan control, and
table breaking ourselves. That is a multi-year project and not the one we are doing. Also
`pdf-lib@1.17.1` was last published 2021-11-06 and is stale.

**Routing through DOCX and converting with LibreOffice.** Rejected explicitly by brief §5.1
as a root cause of poor output, and by brief §13 which forbids a hard LibreOffice dependency
in core. LibreOffice survives only as an isolated, optional CI rasterizer for visual
regression.

## What building it found, 2026-08-01

This ADR was `Confirmed` on 2026-07-29 and had nothing behind it for four phases.
`scripts/check-browser-bundle.mjs` reported `render-pdf` as absent on every run, and
ADR-0015's lazy tier was ratified for two of its three members because the third did not exist.

**Determinism is achievable, and the obvious way to get it does not work.** Measured before a
line of the renderer was written:

| Probe | Result |
| --- | --- |
| Two compiles, one process | Byte-identical |
| Two compiles, **separate processes** | Differ at byte 11533 — `/CreationDate` and `/ModDate`, from the wall clock |
| `creationTimestamp` compile option set to `SOURCE_DATE_EPOCH` | **No effect.** It applies only to a document that opted into an automatic date |
| `#set document(date: none)` | Both fields absent; separate processes agree byte for byte |

So the timestamp is **omitted** rather than pinned, which is the second branch SPEC §1.1
allows. `scripts/check-pdf-determinism.mjs` spawns a real second process rather than compiling
twice in one, because the same-process comparison passes either way and would have proved
nothing.

**The escaping argument did not hold as first written.** This ADR rejected LaTeX partly because
escaping arbitrary document text into it is an unbounded source of silent corruption, and claimed
that Typst's set is nine characters. It is not. See *Text is an argument, not markup* below.

**The narrow `compile(source, fonts) → bytes` interface this ADR made a requirement is the
seam that made the package browser-capable.** With the compiler injected rather than imported,
`render-pdf` bundles at 357 KB with no Typst in it — so it is deferred by *size*, not by
capability, which is more than can be said for `adapters-pdf` in the same tier.

**One control caught a real defect on its first run.** The renderer walked an unmapped node's
`children` array before reporting the loss, so a construct with an empty `children` — a
`textBox` — was silently walked into nothing. The rule is now report *then* walk: the text
survives and the construct's semantics are declared lost, which is adapter rule A6's shape
applied to a renderer.

**What is not claimed.** `md → pdf → md` is a joint measure of this renderer *and* the PDF
extractor (SPEC §9.5) and must never be quoted as a renderer-only number. PDF/A and PDF/UA are
selectable per profile and are **not** measured; tagged-PDF quality is still the unverified
claim this ADR's *Consequences* flagged.

> **Measured 2026-08-02; this paragraph used to assert the number instead.** It read
> *"57.9% structural and 86.5% text on `clean-report.md`"* with nothing computing either
> figure — `packages/render-pdf/test/` was empty, no script produced them, and
> `docs/FIDELITY.md` had no PDF row at all. `scripts/run-fidelity.mjs` now measures the loop
> over 8 fixtures, so the numbers are regenerated rather than remembered.
>
> **Structural reproduces exactly: 57.9%.** The text figure does not — the loop scores
> **95.6%** whitespace-sensitive and **99.3%** whitespace-insensitive, and 86.5% is neither.
> Whatever it measured is not what the harness measures, and it sat in two documents as
> though it were.
>
> The honest summary is that structure is where this loop loses, and the census says exactly
> where: **tables go to zero and every inline mark goes to zero.** A PDF has no table model
> and no tagged spans — bold is a different font, a table is ruled lines. Both are the
> measured cost of ADR-0012's struck table-recovery clause (OPEN_QUESTIONS §7af) rather than a
> defect in this renderer. The floor is `nested-restarting-lists.md` at 16.5%.

## Text is an argument, not markup, 2026-12-31

The renderer used to write Typst markup and escape nine characters. A security review found that
markup has more ways to be code than a list of characters covers. An ordinary sentence with
`` `foo`(bar) `` passed an argument and stopped the PDF. Everything after `//` was deleted. A crafted
Markdown file printed the contents of files in the working folder.

The body is now Typst code, and every word of a document is a string literal in it. Inside a string
only the backslash and the quote mean anything, so there is no list to complete. Equations are the one
exception, and their writer leaves nothing bare except single letters and plain numbers (ADR-0023).
`packages/render-pdf/test/document-text.test.ts` compiles text chosen to be code, and random text, and
compares what the page says with what the document says.

Two more locks stand behind that one. The Node compiler's workspace is a path that cannot exist, so it
can read no file. And because the binding cannot be told to stay off the network, source that asks for
a package, a file or an evaluation outside a string is refused before it is compiled.

**One failure costs one thing.** The document is compiled once. Only if that fails are its equations
and pictures tried in halves, and each that fails is shown as its source or its description. In the
usual case this adds nothing.

**Pictures travel inside the source, as base64 in an SVG.** Typst's own way of taking bytes, an array of
numbers, needed 700 MB of memory for 5 MB of photos. Giving the compiler files would have added a second
interface to both bindings.

**The fonts are named as fallbacks for each other.** The binding searches the machine's fonts for a
missing character and has no switch to stop it, whatever the *Decision* above says about
`--ignore-system-fonts`. Listing all shipped fonts for text means arrows, check boxes and Arabic no
longer reach the machine. Libertinus Math was added for equations. Characters no shipped font has,
Chinese and emoji among them, are reported.

## Consequences

- We author and maintain Typst templates for each shipped profile: clean report, academic
  manuscript, technical documentation. This is real ongoing work and is the accepted cost.
- Typst's accessibility support arrived in 0.14, so tagged-PDF quality must be measured
  rather than assumed. `SPEC.md` §4.4's accessibility posture is verified for HTML; the PDF
  equivalent is a Phase 2 measurement task.
- `typst.ts` is a single-maintainer binding to a well-funded upstream. The risk is the
  binding, not Typst. Mitigation: the renderer talks to a narrow internal interface
  (`compile(typstSource, fonts) → pdfBytes`), so swapping to the official Typst WASM
  artifact or a CLI invocation is a one-file change. That interface is a requirement of this
  ADR, not an optional nicety.
- Two template languages exist in the project (Typst for PDF, none for DOCX since DOCX uses
  a reference document). Accepted.
