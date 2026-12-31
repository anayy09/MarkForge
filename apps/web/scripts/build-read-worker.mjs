/**
 * The thread that reads PDF, PowerPoint and Excel files for /api/read, as one file.
 *
 * A thread, because reading never pauses: a time limit in the same thread as the work cannot
 * fire until the work is over. One file, because a thread starts from a file on disk, and what
 * Next leaves on disk is its own bundle and not the modules this needs.
 */
import { mkdirSync } from "node:fs";
import { dirname, relative } from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";

const WEB = fileURLToPath(new URL("..", import.meta.url));
const PDF_READER = fileURLToPath(new URL("../../../packages/adapters-pdf/", import.meta.url));

/** Where the site expects it. next.config.ts adds it to what is deployed. */
export const READ_WORKER = `${WEB}.generated/read-worker.mjs`;

export async function buildReadWorker(outfile = READ_WORKER) {
  mkdirSync(dirname(outfile), { recursive: true });
  const toReader = relative(dirname(outfile), PDF_READER).replaceAll("\\", "/");
  await esbuild.build({
    entryPoints: [`${WEB}src/server/read-worker.ts`],
    outfile,
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node22",
    logLevel: "error",
    // pdf.js stays outside: it loads a second file and its fonts from beside itself. The reader
    // finds it from its own address, so inside this file that address has to be stated.
    define: { "import.meta.url": "__readerUrl" },
    banner: {
      js: `import { createRequire as __createRequire } from "node:module";
const require = __createRequire(import.meta.url); // for packages inside that still use it
const __readerUrl = new URL("${toReader}/dist/index.js", import.meta.url).href;`,
    },
    plugins: [
      {
        name: "pdfjs-beside-the-reader",
        setup(build) {
          build.onResolve({ filter: /^pdfjs-dist\// }, ({ path }) => ({ path: `${toReader}/node_modules/${path}`, external: true }));
        },
      },
    ],
  });
}
