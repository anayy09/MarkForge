# MarkForge

Turns Markdown into Word files that need no cleanup, and Word files into Markdown you can paste
anywhere. It also reads and writes HTML and PDF, and finds the rules in a project for AI coding
tools.

- **Convert** between Markdown, DOCX, HTML, and PDF. Equations become real Word equations and come
  back as TeX, lists keep their numbers, pictures travel both ways, and anything that cannot be
  kept is said.
- **Write an `AGENTS.md`** from what a project already says about itself: its commands, and the rules in
  its documents, Word and PDF files too. Every line can be traced to the words it came from.

Deterministic, offline by default, and identical across every interface.

![The website: Markdown with equations on the left, the finished Word page on the right](docs/images/website.png)

---

## Installation

The GitHub Action is on the [Marketplace](https://github.com/marketplace/actions/markforge-document-check)
and needs no clone. No *package* is published to a registry —
[`docs/decisions/PUBLISHING.md`](docs/decisions/PUBLISHING.md) records what that would take and
what is still unbuilt — so every other surface is built from source:

```sh
git clone --branch v0.1.0 https://github.com/anayy09/MarkForge.git
cd MarkForge
pnpm install && pnpm build
```

[`v0.1.0`](https://github.com/anayy09/MarkForge/releases/tag/v0.1.0) is the current release; drop
`--branch` to build `main` instead.

Requires Node 22.12 or later and pnpm 11.

```sh
alias markforge="node $PWD/packages/cli/dist/index.js"
```

## Quick start

```sh
# Convert
markforge convert report.docx -o report.md
markforge convert report.md   -o report.pdf
markforge convert deck.pptx   -o deck.md

# Format Markdown in place, or check it in CI
markforge fmt docs/**/*.md
markforge fmt docs/**/*.md --check

# Validate a document and report what a conversion would lose
markforge check report.docx --strict

# Find a project's commands and rules and write AGENTS.md and CLAUDE.md (uses a language model)
markforge agentify . --llm

# Name the lines in them that no longer fit the project (no model, writes nothing)
markforge agentify . --check

# Compile agent context files from a document folder, offline
markforge agentify ./specs --targets claude-md,agents-md
```

## Formats

| Format | Read | Write |
| --- | :-: | :-: |
| Markdown | ● | ● |
| DOCX | ● | ● |
| HTML | ● | ● |
| PDF | ● | ● |
| PPTX | ● | — |
| XLSX | ● | — |

Markdown is written for GitHub by default. `--md-flavor` also takes `commonmark` and `obsidian`.

### Word output

```sh
markforge convert report.md -o report.docx --look academic --page-size a4 --toc --page-numbers
markforge convert report.md -o report.docx --reference-doc house-style.docx
```

Three looks are built in: `report` (the default), `academic` and `minimal`. Any Word file can be the
template instead: its styles, headers, footers and numbering are kept. Everything is written in
named styles, so changing a heading font is one edit rather than one per heading.

Front matter becomes a title block, `[TOC]` a table of contents, and `> [!NOTE]` a callout. Pictures
beside the Markdown file are embedded; pictures on the web are downloaded only with
`--allow-remote-images`.

### Markdown from Word

Pictures are written to `<name>_media/` beside the Markdown, or into it with `--images embed`.
Reviewer comments are left out unless `--keep-comments` is given.

### Tidying Markdown

`markforge fmt` fixes spacing, blank lines and table padding, and leaves everything else as its
author wrote it. It touches `.md` and `.markdown` files only.

## Conversion fidelity

Round-trip fidelity is measured across the corpus and published in
[docs/FIDELITY.md](docs/FIDELITY.md), alongside a comparison against Pandoc on the same corpus
in [docs/SCOREBOARD.md](docs/SCOREBOARD.md). Both are generated from the measurements, and CI
fails on regression. Every Word file the suite writes is checked against the rules Word enforces, and
201 constructs are followed to Word and back one by one.

Anything a target format cannot express produces a diagnostic naming the construct. `--strict`
turns any loss into a non-zero exit, so a lossy conversion can fail a pipeline rather than pass
quietly.

## Interfaces

The same engine is reachable through a CLI, a Node API, an HTTP server, an MCP server, a
browser build, and a GitHub Action. The CLI, HTTP, MCP, and browser paths are verified to
produce byte-identical output for the same input across the corpus.

```sh
# HTTP — stateless, no document retention, loopback by default
markforge serve --port 3000
curl -X POST --data-binary @report.md \
  'http://127.0.0.1:3000/convert?from=md&to=docx' -o report.docx

# MCP over stdio — convert, fmt, and agentify as tools
markforge mcp --root .
```

```yaml
# GitHub Action — MarkForge Document Check
- uses: anayy09/MarkForge@v0.1.0
  with:
    command: fmt
    paths: "docs/**/*.md"
```

Listed as [**MarkForge Document Check**](https://github.com/marketplace/actions/markforge-document-check)
— a phrase rather than the repository name, because the Marketplace rejects a listing whose name
matches a GitHub user, and `MarkForge` is one (`docs/OPEN_QUESTIONS.md` §7aq).

`command` is `fmt`, `check` or `agents`. `agents` compares `AGENTS.md` and `CLAUDE.md` with the project and
puts a note on each line that no longer fits. It is newer than v0.1.0, so it needs `@main` until the next
release. `convert` is deliberately not offered, since an action that rewrote documents on every push is a
different kind of thing from one that gates them. The exit code is exposed as the `exit-code` output, so a workflow can branch on which
failure occurred rather than only on failure. The Action builds the CLI from source on first
use, because nothing is published to install — about ten seconds on a cold runner — and it pins
Node 22 for the remainder of the job.

**Node API** — `@markforge/core` exposes `convert`, `parse`, `render`, and `formatMarkdownSync`.

**Browser** — `@markforge/browser` takes bytes and an explicit config object, with no filesystem
access and no Node builtins in the bundle. It reads and writes Markdown, DOCX, and HTML, and
writes PDF when the page supplies a Typst WASM compiler via the `@markforge/browser/pdf` entry
point.

**Web app** — [`apps/web`](apps/web/README.md) is that browser build with a user interface:
paste or drop a document, see the Word file before downloading it, choose a style or your own
template, convert several files at once. It loads the same bundle the surface-parity gate measures,
so the bytes it produces are the bytes `markforge convert` produces. Markdown, DOCX and HTML never
leave the tab; PDF, PPTX and XLSX input need a server and the app asks before sending anything.

```sh
pnpm build:web && pnpm dev:web
```

A pre-commit hook for `fmt` and `check` is available via `pnpm install-hooks`.

## Optional model assistance

MarkForge is deterministic and offline by default. `--no-llm` is the default mode and the full
conversion pipeline runs without any network access.

When explicitly enabled, a model may do exactly two things: break a tie between heading levels
the deterministic scorer has already declared too close to call, choosing from that candidate
set, and transcribe a scanned page that has no text layer.

The key and the address come from the environment: `MODEL_API_KEY` and `MODEL_API_BASE_URL`, or
`--llm-base-url`. A `.env` file is not read by itself, because a folder of documents from someone else
could hold one. To use yours, start Node with it:

```sh
node --env-file=.env packages/cli/dist/index.js convert scan.pdf -o scan.md --llm
```

```sh
export MODEL_API_KEY=...

markforge check --llm                                   # probe endpoint capabilities
markforge convert scan.pdf -o scan.md --llm             # vision transcription
markforge convert scan.pdf -o scan.md --ocr --tessdata ./tessdata   # local OCR

# Replay from the committed cache: no key, no network, reproducible
markforge convert scan.pdf -o scan.md --llm --llm-cache-mode readOnly
```

Every model-influenced node records `producedBy: { kind: "model", model, promptVersion }` in
its provenance. Responses are content-addressed and cacheable, so a cached run is byte-
reproducible and costs nothing. The HTTP and MCP interfaces have no model path at all. The website
uses one only for agent files, and asks before it sends anything.

## Agent files

`markforge agentify . --llm`, and the agent files page of the website, read a project's documents and settings and
write a short `AGENTS.md`, with a `CLAUDE.md` that points to it.

![The agent files page: each rule beside the line of the file it came from](docs/images/agent-files.png)

- Things that look like secrets are taken out before anything is sent.
- A model finds the rules and has to quote the file for each. A line whose quote, command or path is not real is dropped.
- A second model reads every line again. Lines that could do harm are held back until a person agrees.
- An `AGENTS.md` that is there keeps every word, and new lines are added under its headings.
- In a project of several packages, the rules of one package go into that folder's own file.
- `--check` and the GitHub Action name the lines whose source has changed. `--settings-only` works without a model.

How well this works, and what it misses, is in [docs/AGENT-FILES-PLAN.md](docs/AGENT-FILES-PLAN.md).

Without `--llm`, `markforge agentify` ingests a folder of documents, classifies them by role, extracts atomic
context units with provenance, deduplicates them, reports contradictions between sources
rather than silently resolving them, fits the result to a token budget, and emits agent
context files.

Every sentence in the output must trace to a source unit. Unsupported content is dropped and
logged, and the gate has no bypass flag. Eleven target profiles ship in [`targets/`](targets/),
covering Claude Code, Codex, Gemini CLI, Copilot, Cursor, Windsurf, Cline, Aider, and a generic
fallback. Profiles are data, not code — see [docs/TARGETS.md](docs/TARGETS.md).

Output is diff-stable: unchanged sources are detected by content hash, and editing one source
document produces a minimal change in the generated files.

## Configuration

`markforge.config.json` beside your documents sets the Markdown style, the Word reference document,
its style mapping, and how structure is inferred. `markforge init` writes a starting point, and
[docs/SPEC.md](docs/SPEC.md) section 7 lists the settings that take effect.

## Documentation

| Document | Contents |
| --- | --- |
| [docs/SPEC.md](docs/SPEC.md) | Specification: document model, adapter and renderer contracts, configuration, CLI surface, fidelity metrics |
| [docs/FIDELITY.md](docs/FIDELITY.md) | Measured conversion fidelity across the corpus |
| [docs/SCOREBOARD.md](docs/SCOREBOARD.md) | Comparison against Pandoc on the same corpus |
| [docs/LIMITS.md](docs/LIMITS.md) | Known limitations, format constraints, and uncalibrated figures |
| [docs/TARGETS.md](docs/TARGETS.md) | Agent target profiles |
| [docs/TEMPLATES.md](docs/TEMPLATES.md) | Reference documents and how to use your own |
| [docs/CORPUS.md](docs/CORPUS.md) | The test corpus and the failure mode each fixture covers |
| [docs/PRIOR_ART.md](docs/PRIOR_ART.md) | Survey of existing tools, with a verdict per project |
| [docs/adr/](docs/adr/) | Architecture decision records |
| [docs/OPEN_QUESTIONS.md](docs/OPEN_QUESTIONS.md) | Unresolved questions and recorded decisions |
| [docs/STATUS.md](docs/STATUS.md) | Delivery record against specification |

Machine-readable contracts live beside the code: the document model at
`packages/ir/schema/ir.v0.schema.json`, target profiles at
`packages/agentify/schema/target.v0.schema.json`, and configuration at
`schema/markforge.config.v0.schema.json`. TypeScript types are generated from these rather
than hand-written.

## Design principles

- **Deterministic core.** Identical input produces identical bytes. No wall clock, no RNG, no
  absolute paths in output; `SOURCE_DATE_EPOCH` is honoured.
- **One document model, many adapters.** Every input becomes the IR; every output comes from
  it. There are no format-to-format code paths.
- **Nothing is lost silently.** Any construct that cannot be represented emits a diagnostic
  with its source location.
- **Provenance everywhere.** Every node records its source file, location, and what produced
  it — an adapter, a rule, OCR, or a model.
- **Offline by default.** Network access is opt-in and explicit, never a fallback.

## Limitations

Known limitations are documented in [docs/LIMITS.md](docs/LIMITS.md), including format
constraints, uncalibrated figures, and capabilities that were specified and deliberately not
built. Three worth noting up front:

- **Reading a PDF keeps text only.** Bold, links and tables are not recovered.
- **PDF output has one look.** The looks and templates apply to Word output.
- **Checked in Microsoft Word on Windows.** LibreOffice, Google Docs and Word for Mac are untested.

## Licence

[Apache-2.0](LICENSE), chosen for its patent grant.

Two scope notes:

- **`fixtures/` is not covered by this licence.** Test fixtures carry their own terms, recorded
  per file in `fixtures/LICENSES.md`.
- **No third-party document template is redistributed.** Publisher templates are linked in
  [docs/TEMPLATES.md](docs/TEMPLATES.md) rather than bundled; MarkForge reads whichever one you
  supply.
