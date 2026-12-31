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
| Agent files: choosing, cleaning, checking and writing (SPEC §10.11) | yes | no |
| Agent files: finding rules, with a language model | no | `/api/agents` |
| PDF, PPTX, XLSX read | no | `/api/read` |
| OCR, and a model for conversion | no | no, refused by name |

`/api/agents` passes a project's cleaned text to a language model and returns what it said (ADR-0027). It takes no
prompt and no model's name from the page, answers only this site, and limits each visitor and each day. It needs two
environment variables, in Vercel or in `.env` at the root of the repository:

| Variable | What it is |
| --- | --- |
| `MODEL_API_BASE_URL` | An OpenAI-compatible address that serves the models named in `packages/llm/src/agent-rules.ts` |
| `MODEL_API_KEY` | Its key |

Without them the page still works, and finds only what the settings files say. The limits are counted in each running
copy of the server, so set a rule in the host's firewall as well when the cost matters.

The instructions for the model are written to `.generated/agent-prompts.json` by `scripts/prepare-assets.mjs`.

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
| `example-project/` | The project behind "Try an example", from `samples/project/`, with one document turned into Word |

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
