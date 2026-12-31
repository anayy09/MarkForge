#!/usr/bin/env node
/**
 * Everything the page downloads, produced rather than committed.
 *
 * ## Why the engine is built here instead of imported
 *
 * `scripts/lib/browser-bundle.mjs` builds `@markforge/browser` with esbuild
 * `conditions: ["worker"]`, and its comment records the measurement behind that: under
 * `platform: "browser"`, `decode-named-character-reference` resolves to a decoder that
 * routes HTML entities through a detached `<i>` element, so the browser build's output
 * would depend on the browser. `scripts/check-surface-parity.mjs` requires the browser and
 * the CLI to emit byte-identical bytes, so that swap is a determinism hazard rather than an
 * optimisation.
 *
 * This script calls **the same two exported functions** that gate calls. The page therefore
 * cannot be running a different build from the one parity was measured on, and it cannot
 * drift into one later, because there is no second build to drift from. A Next
 * `transpilePackages` entry or a resolve alias would have been a third answer to "where does
 * the engine come from", which is the shape this repo keeps finding and removing.
 *
 * ## Outputs, all under public/markforge/ and all gitignored
 *
 *   a/                  everything the browser may keep for a year. Each name carries a hash of
 *                       the content, so a changed file is a new address: under a fixed name, a
 *                       returning visitor would keep running the engine they first downloaded.
 *     engine            the eager bundle          MarkForge
 *     pdf               the deferred PDF chunk    MarkForgePdf
 *     typst             the Typst binding         MarkForgeTypst
 *     worker            apps/web/src/worker/engine-worker.ts, which loads the above
 *     typst.wasm        the Typst compiler, fetched only when a user asks for a PDF
 *     the five shipped faces
 *   assets.json         the hashed names, read by next.config.ts
 *   samples/            demo documents copied out of fixtures/
 *   examples.json       real conversions, run here by the real engine
 *
 * `samples/` is a copy rather than a commit for a reason beyond size: `check-docs.mjs`
 * fails any git-trackable office binary anywhere in the tree, and `check-fixtures.mjs`
 * resolves licence rows relative to `fixtures/`, so a registered `apps/**.docx` would be
 * reported as phantom. A gitignored copy satisfies both by not existing in git.
 */
import { copyFileSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import * as esbuild from "esbuild";
import { buildBrowserBundle, buildBrowserPdfBundle } from "../../../scripts/lib/browser-bundle.mjs";
import { buildReadWorker } from "./build-read-worker.mjs";
import { hashedName } from "./hashed-name.mjs";

const WEB = fileURLToPath(new URL("..", import.meta.url));
const REPO = fileURLToPath(new URL("../../../", import.meta.url));
const OUT = join(WEB, "public/markforge");

const kb = (n) => `${Math.round(n / 1024).toLocaleString("en-US")} KB`;
const load = (rel) => import(pathToFileURL(join(REPO, rel)).href);

rmSync(OUT, { recursive: true, force: true });
mkdirSync(join(OUT, "a"), { recursive: true });
mkdirSync(join(OUT, "samples"), { recursive: true });

/** Writes a file under a name that changes when its content does, and returns its address. */
function publish(name, content) {
  const file = hashedName(name, content);
  writeFileSync(join(OUT, "a", file), content);
  return `/markforge/a/${file}`;
}

// ---------------------------------------------------------------------------------------
// 1. The two browser bundles, and the worker that runs them

/** The page's own worker code. The engine is not in it: it loads the file parity measured. */
async function buildForWorker(entry, globalName) {
  const result = await esbuild.build({
    entryPoints: [join(WEB, entry)],
    bundle: true,
    platform: "browser",
    format: "iife",
    ...(globalName ? { globalName } : {}),
    minify: true,
    write: false,
    logLevel: "error",
    // The Typst binding names its wasm relative to `import.meta.url` when nobody supplies one.
    // The loader always supplies it, so the empty value esbuild substitutes is never read.
    logOverride: { "empty-import-meta": "silent" },
  });
  return Buffer.from(result.outputFiles[0].contents);
}

const [eager, deferred, worker, typst] = await Promise.all([
  buildBrowserBundle(),
  buildBrowserPdfBundle(),
  buildForWorker("src/worker/engine-worker.ts"),
  buildForWorker("src/worker/typst-binding.ts", "MarkForgeTypst"),
  // Not for the browser: the thread /api/read uses. It goes to .generated/, outside public/.
  buildReadWorker(),
]);

// ---------------------------------------------------------------------------------------
// 2. The Typst compiler and the font set
//
// Both paths are the literal ones scripts/check-surface-parity.mjs uses, resolved from the
// repo root where the `@myriaddreamin/*` pins live. SHIPPED_FONTS is imported from the built
// package rather than re-typed here: two lists of five filenames is exactly how the browser
// leg would quietly stop matching the Node leg. The import is by absolute path so this app
// needs no dependency on @markforge/typst-node, whose NAPI binaries it must not carry.

const WASM_SRC = "node_modules/@myriaddreamin/typst-ts-web-compiler/pkg/typst_ts_web_compiler_bg.wasm";
const wasm = readFileSync(join(REPO, WASM_SRC));

const { SHIPPED_FONTS } = await load("packages/typst-node/dist/index.js");
let fontBytes = 0;
const fonts = SHIPPED_FONTS.map((file) => {
  const bytes = readFileSync(join(REPO, "fonts", file));
  fontBytes += bytes.length;
  // The same derivation as packages/typst-node/src/index.ts and check-surface-parity.mjs.
  // Typst matches on the family name, and a mismatch produces a valid PDF with zero
  // extractable text and no error, so this must not be spelled a second way.
  return { family: file.replace(/\.(otf|ttf)$/, ""), url: publish(basename(file), bytes) };
});

/** Draws a finished PDF on the page. The reader's own copy, so there is one version of it here. */
const pdfjs = (file) => publish(file, readFileSync(join(REPO, "packages/adapters-pdf/node_modules/pdfjs-dist/legacy/build", file)));

writeFileSync(
  join(OUT, "assets.json"),
  `${JSON.stringify(
    {
      engine: publish("engine.js", eager.code),
      worker: publish("worker.js", worker),
      pdf: publish("pdf.js", deferred.code),
      typst: publish("typst.js", typst),
      wasm: publish("typst.wasm", wasm),
      pdfView: pdfjs("pdf.min.mjs"),
      pdfViewWorker: pdfjs("pdf.worker.min.mjs"),
      fonts,
      pdfBytes: wasm.length + fontBytes,
    },
    null,
    2,
  )}\n`,
);

// ---------------------------------------------------------------------------------------
// 3. The examples on the start screen: one for each thing people come with

const SAMPLES = [
  { file: "fixtures/md/clean-report.md", as: "report.md", from: "md", label: "A report" },
  { file: "apps/web/samples/equations.md", as: "equations.md", from: "md", label: "Equations" },
  { file: "fixtures/docx/messy-combined.docx", as: "messy-report.docx", from: "docx", label: "A messy Word file" },
];

for (const s of SAMPLES) copyFileSync(join(REPO, s.file), join(OUT, "samples", s.as));
writeFileSync(
  join(OUT, "samples/manifest.json"),
  `${JSON.stringify(SAMPLES.map(({ as, from, label }) => ({ file: as, from, label })), null, 2)}\n`,
);

// ---------------------------------------------------------------------------------------
// 4. Vocabulary the UI has to name: the flavour presets and the IR node types
//
// Both are read from the artifacts that define them rather than retyped. A UI listing the
// flavours is a second copy of a list ADR-0021 gates for distinctness, and a UI listing the
// node types is a second copy of the schema; either would be right on the day it was written
// and wrong later, with nothing to notice.

// `stringify` and the renderer defaults both ship, because the options panel has to show the
// *effective* value of every control. renderMarkdown resolves them as
// `{ ...DEFAULT_MD_OPTIONS, ...preset.stringify, ...options }`, so a panel that showed the
// global default while a flavour had overridden it would be lying about what the next
// conversion will do, and a panel that sent every value explicitly would defeat that merge.
const { FLAVORS } = await load("packages/render-md/dist/flavors.js");
const { DEFAULT_MD_OPTIONS } = await load("packages/render-md/dist/index.js");
writeFileSync(
  join(OUT, "flavors.json"),
  `${JSON.stringify(
    {
      defaults: DEFAULT_MD_OPTIONS,
      presets: Object.values(FLAVORS).map((f) => ({
        id: f.id,
        displayName: f.displayName,
        reference: f.reference,
        syntax: f.syntax,
        stringify: f.stringify,
      })),
    },
    null,
    2,
  )}\n`,
);

// ---------------------------------------------------------------------------------------
// 5. The Agent Context Compiler's inputs: target profiles, and a folder to try it on
//
// ## Why the profiles are resolved here rather than fetched as-is
//
// `targets/` holds a profile for each tool, and several are deltas: `claude-md` declares no
// `sections` because it inherits the base's. Serving those raw would give the browser an
// object whose `extends` was never applied, and an unresolved profile does not fail loudly
// — it assembles an empty file that the traceability gate then passes at 100%, which is the
// worst possible failure for a feature whose entire claim is provenance.
//
// So resolution and schema validation happen here, in Node, where ajv and the schema exist.
// `registryFromProfiles` in the browser refuses anything still carrying `extends`, so the
// two ends agree about what "resolved" means rather than trusting each other.

const { resolveAllProfiles } = await load("packages/agentify/dist/registry-node.js");
const profiles = resolveAllProfiles(join(REPO, "targets"));
writeFileSync(join(OUT, "targets.json"), `${JSON.stringify(profiles, null, 2)}\n`);

// A small made-up project: a guide, a Word handbook, its settings and its checks, with one secret and
// two lines that need a decision, so that whoever tries it sees every part of the page.
const EXAMPLE = join(WEB, "samples/project");
const exampleFiles = readdirSync(EXAMPLE, { recursive: true, withFileTypes: true })
  .filter((e) => e.isFile())
  .map((e) => join(e.parentPath, e.name).slice(EXAMPLE.length + 1).replaceAll("\\", "/"))
  .sort();
for (const file of exampleFiles) {
  // Served without the leading dot, which some hosts refuse to send.
  const to = join(OUT, "example-project", file.replace(/(^|\/)\./g, "$1_dot_"));
  mkdirSync(dirname(to), { recursive: true });
  // The handbook is kept as text, so that a change to it can be read, and given out as a Word file.
  if (file.startsWith("docs/")) {
    const { convert } = await load("packages/core/dist/index.js");
    const { bytes } = await convert(readFileSync(join(EXAMPLE, file)), { from: "md", to: "docx", path: file });
    writeFileSync(to.replace(/\.md$/, ".docx"), bytes);
  } else copyFileSync(join(EXAMPLE, file), to);
}
writeFileSync(join(OUT, "example-project.json"), `${JSON.stringify(exampleFiles.map((f) => f.replace(/^(docs\/.*)\.md$/, "$1.docx")))}\n`);

// ---------------------------------------------------------------------------------------
// 6. The prompts of the agent files page. For the server only, so not under public/.

const { loadPrompt } = await load("packages/llm/dist/prompts.js");
const prompt = (task) => (({ system, user }) => ({ system, user }))(loadPrompt(task, "v1"));
writeFileSync(join(WEB, ".generated/agent-prompts.json"), `${JSON.stringify({ find: prompt("agent-rules"), review: prompt("agent-rules-review"), harm: prompt("agent-rules-harm") })}\n`);

console.log(
  `prepare-assets: engine ${kb(eager.code.length)}, pdf chunk ${kb(deferred.code.length)}, ` +
    `worker ${kb(worker.length)}, typst.wasm ${kb(wasm.length)}, ${fonts.length} fonts, ${SAMPLES.length} samples, ` +
    `${Object.keys(FLAVORS).length} flavours, ${profiles.length} target profiles, ` +
    `${exampleFiles.length} files in the example project`,
);
