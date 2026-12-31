# @markforge/web

The website: the converter, which is the home page, `/agents` for AGENTS.md and CLAUDE.md, and
`/help`. `/forge` and `/compile`, where the first two used to be, redirect.

[`docs/UI-PLAN.md`](../../docs/UI-PLAN.md) says what the site should be and why. In short: one box to
begin with, the page on a desk with one dock under it, and nothing on screen that most people do not need.

| Folder | What is in it |
| --- | --- |
| `src/components/converter/` | The converter. `converter.tsx` holds the state, and each other file is one thing on the screen |
| `src/components/agents/` | The AI agent files |
| `src/components/ui/` | Buttons, fields, dialogs and the frame every document is drawn in |
| `src/lib/` | Everything without a screen: opening files, settings, storage, previews, the engine |
| `src/app/globals.css` | Every colour, for light and dark. `test/site.test.ts` measures their contrast |

The theme is light until someone presses the button. What the browser or the system prefers is never
asked, and a test holds that.

## It is not a fifth surface

`scripts/check-surface-parity.mjs` proves the CLI, HTTP, MCP and browser builds emit
byte-identical output. This app does not add a fifth implementation to that list: it loads the
**same artifact** the gate measures.

`scripts/prepare-assets.mjs` calls `buildBrowserBundle()` and `buildBrowserPdfBundle()` from
`scripts/lib/browser-bundle.mjs` (the functions the gate itself calls) and writes the IIFEs into
`public/markforge/a/`. A Web Worker (`src/worker/engine-worker.ts`) loads them with
`importScripts`, so a long conversion never blocks the page. `src/lib/engine.ts` is the page's side
of it: one request at a time, a time limit, and an `AbortSignal` that stops a conversion by ending
the worker, because synchronous code cannot be interrupted any other way.

The alternative was importing `@markforge/browser` and letting Next resolve it. That was
rejected: `browser-bundle.mjs:51` builds with esbuild `conditions: ["worker"]` because under
`platform: "browser"`, `decode-named-character-reference` resolves to a decoder that routes
HTML entities through a detached `<i>` element. Output would then depend on the browser, and
byte parity is the property the whole project is arranged around. Reproducing that condition
in Next would mean keeping Turbopack's resolver and webpack's resolver matched to esbuild's,
forever. Loading the gate's own artifact makes the question not arise.

## What runs where

| Capability | Browser | Server |
| --- | :-: | :-: |
| md, docx, html read and write | yes | no |
| PDF write, via Typst WASM | yes | no |
| The Agent Context Compiler (SPEC §10) | yes | no |
| PDF, PPTX, XLSX read | no | `/api/read` |
| OCR, the model layer | no | no, refused by name |

Agentify moved into the browser column on 2026-08-02 and this table used to read
*"OCR, agentify, the model layer | no | no, refused by name"*. The package was `nodeOnly`
because `targets.ts` opened the target registry with `node:fs` and ajv; every other module in
it was already pure. Loading now lives behind `@markforge/agentify/registry-node`, and
`/agents` hands the browser profiles that were resolved and schema-validated in Node at
build time. See the 2026-08-02 amendment on ADR-0015.

The model layer stays out, so a browser compile is exactly a `--no-llm` run: deduplication
compares but never merges, because SPEC §10.4 needs a model to adjudicate and
`docs/AGENTIFY.md` records that cosine alone cannot make that call.

`/api/read` only reads: it returns the document, and the browser does everything after that with
`finishInBrowser` from the parity-gated bundle. Reading runs in a process of its own that is ended when it takes
too long (`src/server/`, built into `.generated/` by `scripts/build-read-worker.mjs`). Nothing is uploaded without an explicit
confirmation naming what is sent and what is kept. The route answers only this site's own page, and
checks size and rate before it reads a body (`src/lib/read-guard.ts`).

## Previews and headers

Every document is drawn in `<iframe sandbox srcdoc>` with a policy of its own that allows no script
and no request (`src/lib/preview.ts`). Documents are never put into the page's own DOM. A Word file is
drawn from its own bytes (`src/lib/word-preview*.ts`), on white or on dark paper, and the file itself is
never changed by it. A finished PDF is drawn with pdf.js, the copy the PDF reader uses.
Pictures on the web load only after the user agrees. The site's own headers are in
`next.config.ts`, with the reason for each loosened rule.

## What is remembered

The draft and the options are in `localStorage` and the user's style file is in IndexedDB
(`src/lib/storage.ts`), all on the device. "Report a problem" shows the text it will put in a GitHub
issue, which holds the version, the formats and the notice codes and never a message, because a
message can quote the document.

## Generated assets

Everything under `public/markforge/` is produced by `scripts/prepare-assets.mjs` and
gitignored. Committing any of it would put a second copy of the engine and the
examples in the tree, and `check-docs.mjs` correctly fails a git-trackable office binary
anywhere.

| File | What it is |
| --- | --- |
| `a/` | The engine, the worker, the PDF parts and the fonts, each with a hash of its content in its name |
| `assets.json` | Those names. `next.config.ts` compiles them into the page |
| `samples/` | The three examples on the start screen |
| `flavors.json` | The Markdown flavours and the renderer defaults, read from the built package |
| `targets.json` | The 12 target profiles, resolved and schema-validated in Node |
| `agentify-sample/` | The five-document clean set from `fixtures/agentify/` |

`targets.json` is the one that has to be generated rather than fetched raw. Several profiles
in `targets/` are deltas, and an unresolved delta does not fail loudly: it carries no
`sections`, so `assemble()` emits an empty file and the traceability gate passes it at 100%,
which is the worst possible failure for a feature whose whole claim is provenance.
`registryFromProfiles` in the browser refuses anything still carrying `extends`, so the two
ends agree on what "resolved" means instead of trusting each other.

## Commands

```sh
pnpm build:web       # pnpm -w build, then prepare:assets, then next build
pnpm dev:web         # prepare:assets, then next dev
pnpm typecheck:web   # runs in `pnpm verify` and in CI
```

Restart the dev server after running `prepare:assets` by hand: the hashed names are read once, when
Next starts. Unit tests are in `test/` and run with the rest of the repository.

`apps/web` is deliberately outside the `tsc -b` project graph in the root `tsconfig.json`:
Next needs `noEmit`, and TypeScript rejects that alongside `composite`. It still extends
`tsconfig.base.json`, so `exactOptionalPropertyTypes`, `noUncheckedIndexedAccess` and
`verbatimModuleSyntax` all apply.

## Deployment

`vercel.json` at the repo root carries the build configuration. **One dashboard setting is
load-bearing and cannot move into the file: Root Directory must be `apps/web`.** Everything in
`vercel.json` is then resolved relative to that, which is the part that is easy to get wrong.

`outputDirectory` is `.next`, not `apps/web/.next`. The first deploy used the latter and failed
after a completely successful build:

```
Error: The Next.js output directory "apps/web/.next" was not found at
"/vercel/path0/apps/web/apps/web/.next"
```

Two things were wrong and only the first is obvious. The path is relative to the Root
Directory, so it doubles. And Vercel **stores** these fields on the project at first deploy, so
deleting `outputDirectory` from this file does not restore the default: the stale
`apps/web/.next` keeps being applied. The field has to be present with the right value to
override it.

Two limits worth knowing before relying on the hosted instance:

- **The request body cap is 4 MB.** That is the platform's, not MarkForge's. `/api/read`
  states it and the UI guards against it. The CLI and a self-hosted `markforge serve` have no
  such cap.
- **`typst.wasm` is 27 MB uncompressed.** It is fetched when someone chooses PDF, with
  the document in view and the progress shown meanwhile, and is served `immutable` for a year under its hashed name. If a deployment target refuses a
  static asset that large, serve it from a route handler with `Content-Encoding: br` instead.
