import type { BrowserPdfRenderer } from "@markforge/browser";
import type { loadPdfRenderer } from "@markforge/browser/pdf";
import type { AssetUrls, Progress } from "@/lib/engine-protocol";
import { scope } from "@/worker/scope";

/**
 * The PDF writer: a 29 MB download, so nothing here runs until someone asks for a PDF.
 *
 * The fonts are not optional. Compiling without them gives a valid PDF with no readable text and
 * throws nothing.
 */
let renderer: Promise<BrowserPdfRenderer> | undefined;

export function pdfRenderer(
  assets: AssetUrls,
  onProgress: (p: Progress) => void,
): Promise<BrowserPdfRenderer> {
  renderer ??= load(assets, onProgress).catch((e: unknown) => {
    // Not remembered as a permanent failure: a large download can fail for reasons that go away.
    renderer = undefined;
    throw e;
  });
  return renderer;
}

async function load(
  assets: AssetUrls,
  onProgress: (p: Progress) => void,
): Promise<BrowserPdfRenderer> {
  scope.importScripts(assets.pdf, assets.typst);
  const pdf = scope.MarkForgePdf;
  const compilerModule = scope.MarkForgeTypst;
  if (!pdf || !compilerModule) throw new Error("The PDF part did not load. Reload the page and try again.");

  const wasm = await download(assets.wasm, (received) =>
    onProgress({ received, total: assets.pdfBytes }),
  );
  const fonts = await Promise.all(
    assets.fonts.map(async ({ family, url }) => ({ family, bytes: await download(url) })),
  );

  type Args = Parameters<typeof loadPdfRenderer>[0];
  const { render } = await pdf.loadPdfRenderer({
    wasm,
    fonts,
    // `TypstCompilerModule` describes the three calls the loader makes. The binding's own types
    // are narrower than that description in both directions, and every call is within them.
    compilerModule: compilerModule as unknown as Args["compilerModule"],
  });
  return render;
}

/**
 * Tries once more past the browser's cache. A private window has a small one, and a file this
 * size can fail for no other reason than not fitting in it.
 */
async function download(url: string, onBytes?: (received: number) => void): Promise<Uint8Array> {
  return fetchBytes(url, "default", onBytes).catch(() => fetchBytes(url, "no-store", onBytes));
}

async function fetchBytes(url: string, cache: RequestCache, onBytes?: (received: number) => void): Promise<Uint8Array> {
  const response = await fetch(url, { cache });
  if (!response.ok) throw new Error("The PDF part could not be downloaded. Check your connection and try again.");
  // Asking for the reader locks the body, so only when it will be used.
  const reader = onBytes ? response.body?.getReader() : undefined;
  if (!reader || !onBytes) return new Uint8Array(await response.arrayBuffer());

  const chunks: Uint8Array[] = [];
  let received = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    received += value.length;
    onBytes(received);
  }
  const out = new Uint8Array(received);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}
