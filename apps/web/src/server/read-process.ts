import { fork } from "node:child_process";
import { join } from "node:path";
import type { Diagnostic, MarkForgeDocument } from "@markforge/ir";
import { TooSlow } from "@/lib/read-guard";

export interface ReadDocument {
  document: MarkForgeDocument;
  diagnostics: Diagnostic[];
}

/** Written before the site is built. Both `next` and Vercel run from the app's own folder. */
const builtWorker = (): string => join(process.cwd(), ".generated", "read-worker.mjs");

/** Below what the function itself may use, so that a hostile file ends its reader and not the server. */
const MAX_MEMORY_MB = 1024;

/**
 * Reads a file in a process of its own, and ends the process when the time is up.
 *
 * Not a thread: pdf.js loads native code, and ending a thread at the wrong moment there crashes
 * the whole server, with everyone else's files.
 */
export function readInProcess(bytes: Uint8Array, from: string, ms: number, file = builtWorker()): Promise<ReadDocument> {
  return new Promise((resolve, reject) => {
    const child = fork(file, [], {
      execArgv: [`--max-old-space-size=${MAX_MEMORY_MB}`],
      // Plain JSON would turn the file's bytes into a list of numbers.
      serialization: "advanced",
      // What it prints can quote the document, so it is looked at here and never logged.
      stdio: ["ignore", "ignore", "pipe", "ipc"],
      ...({ windowsHide: true } as object),
    });
    let complaint = "";
    let settle = (): void => reject(/heap out of memory|allocation failed/i.test(complaint) ? new TooSlow() : new Error("the reader stopped"));
    const stop = (answer: () => void): void => {
      settle = answer;
      child.kill("SIGKILL");
    };
    const timer = setTimeout(() => stop(() => reject(new TooSlow())), ms);

    child.stderr?.on("data", (chunk: Buffer) => (complaint = (complaint + chunk.toString("utf8")).slice(-4000)));
    child.once("message", (answer: unknown) => {
      const { failed, ...read } = answer as ReadDocument & { failed?: string };
      stop(() => (failed === undefined ? resolve(read) : reject(new Error(failed))));
    });
    // Answered only once it is really gone, so that readers never pile up behind the requests.
    child.once("exit", () => {
      clearTimeout(timer);
      settle();
    });
    child.on("error", (e) => {
      // One that never started has no end to wait for.
      if (child.pid !== undefined) return;
      clearTimeout(timer);
      reject(e);
    });
    // A reader that is gone before it was asked says so through `exit`.
    child.send({ bytes, from }, () => {});
  });
}
