import type { chooseAgentFiles, convertInBrowser, finishInBrowser, imageFolderFor, readAgentProject, settleAgentRules, writeAgentFiles } from "@markforge/browser";
import type { loadPdfRenderer } from "@markforge/browser/pdf";
import type { FromWorker } from "@/lib/engine-protocol";

/**
 * The worker's globals. TypeScript's `dom` and `webworker` libraries cannot be loaded together,
 * so the few members used here are described by hand.
 */
export interface EngineScope {
  importScripts(...urls: string[]): void;
  postMessage(message: FromWorker, transfer?: Transferable[]): void;
  onmessage: ((event: MessageEvent) => void) | null;
  MarkForge?: {
    convertInBrowser: typeof convertInBrowser;
    chooseAgentFiles: typeof chooseAgentFiles;
    readAgentProject: typeof readAgentProject;
    settleAgentRules: typeof settleAgentRules;
    writeAgentFiles: typeof writeAgentFiles;
    finishInBrowser: typeof finishInBrowser;
    imageFolderFor: typeof imageFolderFor;
  };
  MarkForgePdf?: { loadPdfRenderer: typeof loadPdfRenderer };
  MarkForgeTypst?: object;
}

export const scope = globalThis as unknown as EngineScope;
