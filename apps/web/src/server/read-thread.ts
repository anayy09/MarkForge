import { join } from "node:path";
import { Worker } from "node:worker_threads";
import type { Diagnostic, MarkForgeDocument } from "@markforge/ir";
import { TooSlow } from "@/lib/read-guard";

export interface ReadDocument {
  document: MarkForgeDocument;
  diagnostics: Diagnostic[];
}

/** Written before the site is built. Both `next` and Vercel run from the app's own folder. */
const builtWorker = (): string => join(process.cwd(), ".generated", "read-worker.mjs");

/** Below what the function itself may use, so that a hostile file ends its thread and not the server. */
const MAX_MEMORY_MB = 1024;

/** Reads a file in a thread of its own, and ends the thread when the time is up. */
export function readInThread(bytes: Uint8Array, from: string, ms: number, file = builtWorker()): Promise<ReadDocument> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(file, {
      workerData: { bytes, from },
      resourceLimits: { maxOldGenerationSizeMb: MAX_MEMORY_MB },
    });
    const timer = setTimeout(() => finish(() => reject(new TooSlow())), ms);
    const finish = (settle: () => void) => {
      clearTimeout(timer);
      worker.removeAllListeners();
      // Ending it can raise one more error, which nobody is waiting for.
      worker.on("error", () => {});
      void worker.terminate().then(settle, settle);
    };
    worker.on("message", (answer: ReadDocument | { failed: string }) =>
      finish(() => ("failed" in answer ? reject(new Error(answer.failed)) : resolve(answer))));
    worker.on("error", (e: NodeJS.ErrnoException) =>
      finish(() => reject(e.code === "ERR_WORKER_OUT_OF_MEMORY" ? new TooSlow() : e)));
    worker.on("exit", () => finish(() => reject(new Error("the reader stopped"))));
  });
}
