import type { NextConfig } from "next";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const REPO = fileURLToPath(new URL("../../", import.meta.url));
const APP = fileURLToPath(new URL(".", import.meta.url));

/**
 * pdf.js, traced to the path the adapter will look in rather than the path it lives at.
 *
 * `packages/adapters-pdf/src/index.ts` computes `standardFontDataUrl` from
 * `createRequire(import.meta.url).resolve("pdfjs-dist/package.json")`, evaluated from
 * `packages/adapters-pdf/dist/index.js` inside the function. Node's resolver walks up from
 * there looking for `node_modules/pdfjs-dist`, so what has to exist in the deployed function
 * is `packages/adapters-pdf/node_modules/pdfjs-dist` and nothing else will do.
 *
 * An earlier version asked the resolver for the answer and traced that, which is the real
 * path under `node_modules/.pnpm/pdfjs-dist@<version>/`. The font data arrived and the
 * package was still unresolvable: `Cannot find module 'pdfjs-dist/package.json'`, because
 * the resolver never looks inside the pnpm store. Correct location, wrong question.
 *
 * Scoped to three entries rather than the whole package. `package.json` is what the resolve
 * call names, `standard_fonts` is the data whose absence drops glyphs silently, and
 * `legacy/build` is the DOM-free build the adapter imports.
 *
 * Globs are relative to this directory. An absolute path is not rejected, it is appended,
 * which produced `/vercel/path0/apps/web/vercel/path0/node_modules/...` on the first attempt.
 */
const PDFJS = "../../packages/adapters-pdf/node_modules/pdfjs-dist";

const pdfjsGlobs = existsSync(join(APP, PDFJS, "package.json"))
  ? [`${PDFJS}/package.json`, `${PDFJS}/standard_fonts/**`, `${PDFJS}/legacy/build/**`]
  : // A build without pdf.js is a build where /api/read cannot read a PDF anyway. Tracing
    // nothing beats failing the whole config, and the route already refuses by name.
    [];

/**
 * The hashed names prepare-assets.mjs gave the engine and the PDF files, compiled into the page.
 * Absent before the first build, which is also when nothing can be converted.
 */
const MANIFEST = join(APP, "public/markforge/assets.json");
const assets = existsSync(MANIFEST) ? readFileSync(MANIFEST, "utf8") : "{}";
const { version } = JSON.parse(readFileSync(join(APP, "package.json"), "utf8")) as { version: string };

const dev = process.env.NODE_ENV === "development";

/**
 * What the page may load.
 *
 * - `script-src 'unsafe-inline'`: Next writes its page data as inline scripts. A nonce would
 *   allow only those, and would also turn every static page into one rendered per request. What
 *   carries untrusted text here is the preview, and that lives in a sandboxed frame with a
 *   stricter policy of its own where no script runs at all (src/lib/preview.ts).
 * - `img-src https:`: that frame inherits this policy, and shows pictures from the web once the
 *   user has agreed to it. Until then its own policy refuses them.
 * - `connect-src 'self'`: the page itself has nowhere to send anything. The worker, which
 *   fetches those pictures for a Word file, has its own rule below.
 */
const PAGE_POLICY = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data:",
  `connect-src 'self'${dev ? " ws:" : ""}`,
  "worker-src 'self'",
  "frame-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

/**
 * A worker takes its policy from its own response, so this loosens nothing on the page.
 *
 * `unsafe-eval` is for the Typst compiler, which makes five fixed placeholder functions out of
 * text when it starts. The worker has no page to reach, and no document text gets there.
 */
const WORKER_POLICY = "default-src 'none'; script-src 'self' 'unsafe-eval'; connect-src 'self' https:";

/**
 * Next configuration, and the two things here that are load-bearing rather than taste.
 *
 * ## The engine is not bundled by Next, and that is the point
 *
 * There is deliberately no `transpilePackages`, no resolve alias for `@markforge/*`, and no
 * `conditions` override. `scripts/lib/browser-bundle.mjs:51` builds the browser bundle with
 * esbuild `conditions: ["worker"]`, because under `platform: "browser"` the package
 * `decode-named-character-reference` resolves to a DOM-based decoder that routes HTML entity
 * decoding through the host's HTML parser. That would make the page's output depend on the
 * browser, and `scripts/check-surface-parity.mjs` requires the browser and the CLI to produce
 * byte-identical bytes.
 *
 * Reproducing that condition here would mean matching Turbopack's resolver and webpack's
 * resolver to esbuild's, and keeping all three matched as Next changes. Instead
 * `scripts/prepare-assets.mjs` calls the same two exported functions the gates call and writes
 * the resulting IIFEs into `public/markforge/a/`, which a worker loads with importScripts. Next
 * never resolves the engine's dependency graph, so there is nothing here to get wrong.
 *
 * `@markforge/fidelity` IS imported normally, and that is safe rather than inconsistent: its
 * only dependency is `@markforge/ir`, which reaches `@noble/hashes` and `ajv` and no Markdown
 * parser at all. The hazard above lives in the parsing path, and fidelity is not on it.
 *
 * ## The PDF reader must stay outside the bundle
 *
 * `@markforge/adapters-pdf` computes pdf.js's `standardFontDataUrl` at runtime through
 * `createRequire(import.meta.url).resolve(...)` (packages/adapters-pdf/src/index.ts:155-160).
 * Bundled, `import.meta.url` becomes a bundle URL and the path is wrong, and the failure is
 * the silent kind: glyphs from the standard-14 fonts drop with no diagnostic. So it is
 * external, and the font directory is traced in explicitly because a runtime-computed path is
 * invisible to the tracer.
 */
const nextConfig: NextConfig = {
  // Tracing must be rooted at the repo, not at apps/web, or it cannot follow pnpm's symlinks
  // into the workspace store and every @markforge/* package comes up missing at runtime.
  outputFileTracingRoot: REPO,

  serverExternalPackages: ["pdfjs-dist", "@markforge/adapters-pdf"],

  // No optimiser, and therefore no `sharp` (denied in pnpm-workspace.yaml's allowBuilds).
  // This app ships no photography: everything it shows is an artifact the engine produced.
  images: { unoptimized: true },

  outputFileTracingIncludes: { "/api/read": pdfjsGlobs },

  env: {
    NEXT_PUBLIC_MARKFORGE_ASSETS: assets,
    NEXT_PUBLIC_MARKFORGE_VERSION: version,
  },

  poweredByHeader: false,

  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Content-Security-Policy", value: PAGE_POLICY },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()" },
        ],
      },
      {
        // Only names that carry a hash of their content may be kept for a year. The engine used
        // to be served this way under a fixed name, so a fix would not have reached anyone who
        // had visited before.
        source: "/markforge/a/:path*",
        headers: [
          { key: "Content-Security-Policy", value: WORKER_POLICY },
          { key: "Cache-Control", value: "public, max-age=31536000, immutable" },
        ],
      },
    ];
  },
};

export default nextConfig;
