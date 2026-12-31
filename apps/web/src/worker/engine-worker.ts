import { unzipSync, zipSync, type Zippable } from "fflate";
import type {
  AssetUrls,
  ConvertRequest,
  ConvertResponse,
  EngineRequest,
  EngineResponses,
  FromWorker,
  Progress,
  ToWorker,
} from "@/lib/engine-protocol";
import { countsOf, findingsOf } from "@/lib/findings";
import { findPicture, freeFolder, isRemote } from "@/lib/pictures";
import { pdfRenderer } from "@/worker/pdf";
import { scope } from "@/worker/scope";

/**
 * The engine, off the page's own thread.
 *
 * A 400 KB document takes seconds, and on the page's thread those are seconds in which nothing
 * can be typed or clicked. Here the page stays live, and stopping a conversion is ending this
 * worker, which works however stuck it is.
 *
 * The engine is not bundled into this file. It is the same file the surface-parity gate
 * measured, loaded with `importScripts`, so the page cannot be running another build of it.
 */

let assets: AssetUrls | undefined;

scope.onmessage = (event) => {
  const message = event.data as ToWorker;
  if ("init" in message) {
    assets = message.init;
    try {
      scope.importScripts(assets.engine);
      scope.postMessage(scope.MarkForge ? { ready: true } : { failed: "The converter did not load." });
    } catch {
      scope.postMessage({ failed: "The converter could not be loaded. Check your connection and try again." });
    }
    return;
  }

  const { id, request } = message;
  const progress = (p: Progress) => scope.postMessage({ id, progress: p });
  handle(request, progress).then(
    (value) => reply({ id, value }),
    (e: unknown) => scope.postMessage({ id, error: e instanceof Error ? e.message : String(e) }),
  );
};

function reply(message: FromWorker): void {
  scope.postMessage(message);
}

async function handle(
  request: EngineRequest,
  progress: (p: Progress) => void,
): Promise<EngineResponses[keyof EngineResponses]> {
  switch (request.kind) {
    case "convert":
      return convert(request, progress);
    case "agentChoose":
      return engine().chooseAgentFiles(request.files, request.ignores);
    case "agentRead":
      return engine().readAgentProject(request.sources, request.tree, request.record);
    case "agentSettle":
      return engine().settleAgentRules(request.project, request.proposed, request.review);
    case "agentWrite":
      return engine().writeAgentFiles(request.rules, request.project, {
        // Resolved and checked against the schema by prepare-assets.mjs, and untouched since.
        profiles: request.profiles as Parameters<ReturnType<typeof engine>["writeAgentFiles"]>[2]["profiles"],
        without: request.without,
        ...(request.record !== undefined ? { record: request.record } : {}),
      });
    case "zip":
      return zip(request.files);
    case "unzip":
      return unzip(request.bytes);
  }
}

function engine(): NonNullable<typeof scope.MarkForge> {
  if (!scope.MarkForge) throw new Error("The converter did not load.");
  return scope.MarkForge;
}

async function convert(
  request: ConvertRequest,
  progress: (p: Progress) => void,
): Promise<ConvertResponse> {
  const mf = engine();
  const { options } = request;
  const all = {
    ...options,
    ...(request.output
      ? { markdown: { ...options?.markdown, imageDir: freeFolder(mf.imageFolderFor(request.output.path), request.output.takenFolders) } }
      : {}),
    to: request.to,
    path: request.path,
    images: { resolve: pictureResolver(request) },
    ...(request.to === "pdf" && assets
      ? { pdf: { render: await pdfRenderer(assets, progress), ...(request.design ? { design: request.design } : {}) } }
      : {}),
  };
  const result = request.document
    ? await mf.finishInBrowser(request.document, request.documentDiagnostics ?? [], all)
    : await mf.convertInBrowser(request.bytes, { ...all, from: request.from });
  return {
    bytes: result.bytes,
    assets: result.assets,
    findings: findingsOf(result.document, result.diagnostics),
    counts: countsOf(result.document),
    ...(request.includeDocument ? { document: result.document } : {}),
  };
}

/* ---------------------------------------------------------------------------------- pictures */

const MAX_REMOTE_BYTES = 20 * 1024 * 1024;
const REMOTE_TIMEOUT_MS = 10_000;

/** Kept between conversions, so editing one word does not download every picture again. */
const downloaded = new Map<string, Uint8Array>();

function pictureResolver(request: ConvertRequest) {
  return async (url: string): Promise<Uint8Array | undefined> => {
    const picture = findPicture(request.pictures ?? [], request.path, url);
    if (picture) return new Uint8Array(await picture.file.arrayBuffer());
    return request.remotePictures && isRemote(url) ? download(url) : undefined;
  };
}

async function download(address: string): Promise<Uint8Array | undefined> {
  const url = address.startsWith("//") ? `https:${address}` : address;
  const known = downloaded.get(url);
  if (known) return known;
  try {
    const response = await fetch(url, {
      credentials: "omit",
      referrerPolicy: "no-referrer",
      signal: AbortSignal.timeout(REMOTE_TIMEOUT_MS),
    });
    if (!response.ok || Number(response.headers.get("content-length") ?? 0) > MAX_REMOTE_BYTES) return undefined;
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.length > MAX_REMOTE_BYTES) return undefined;
    downloaded.set(url, bytes);
    return bytes;
  } catch {
    // Offline, too slow, or a site that does not let other pages read its pictures. The engine
    // reports the picture as not downloaded.
    return undefined;
  }
}

/* -------------------------------------------------------------------------------------- zip */

const MAX_UNZIPPED_BYTES = 200 * 1024 * 1024;
const MAX_ENTRIES = 2_000;

/** Fixed, so the same files always give the same archive. Zip has no date before 1980. */
const ZIP_DATE = new Date(1980, 0, 1);

function zip(files: Record<string, Uint8Array>): Uint8Array {
  const input: Zippable = {};
  for (const [path, bytes] of Object.entries(files)) {
    // A .docx and most pictures are already compressed.
    const packed = /\.(docx|png|jpe?g|gif|webp|pdf)$/i.test(path);
    input[path] = [bytes, { level: packed ? 0 : 6, mtime: ZIP_DATE }];
  }
  return zipSync(input);
}

/** `originalSize` is also the size of the buffer fflate fills, so it cannot be understated. */
function unzip(bytes: Uint8Array): EngineResponses["unzip"] {
  let total = 0;
  let entries = 0;
  let skipped = 0;
  const files = unzipSync(bytes, {
    filter: (f) => {
      if (f.name.endsWith("/")) return false;
      if (entries + 1 > MAX_ENTRIES || total + f.originalSize > MAX_UNZIPPED_BYTES) {
        skipped += 1;
        return false;
      }
      entries += 1;
      total += f.originalSize;
      return true;
    },
  });
  return { files, skipped };
}
