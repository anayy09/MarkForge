import { parentPort, workerData } from "node:worker_threads";
import { parse, type Format } from "@markforge/core";
import { readPdf } from "@markforge/adapters-pdf";

/**
 * Reads one file and ends. Started by read-thread.ts, built by scripts/build-read-worker.mjs.
 *
 * Reading only: headings, pictures and writing happen in the browser, with the user's options, in
 * the engine that surface parity was measured on. No model and no text recognition, so a scanned
 * PDF is refused by name and not returned as an empty document.
 */
const { bytes, from } = workerData as { bytes: Uint8Array; from: Format };

// The file's own name is not sent, so it cannot end up in a server log.
parse(bytes, from, `document.${from}`, { readPdf }).then(
  ({ document, diagnostics }) => parentPort?.postMessage({ document, diagnostics: diagnostics.all() }),
  (e: unknown) => parentPort?.postMessage({ failed: e instanceof Error ? `${e.name} ${e.message}` : String(e) }),
);
