/**
 * @markforge/http — the stateless HTTP API of SPEC §8.
 *
 * ## Statelessness is the product, not a detail
 *
 * SPEC §8 says "stateless, no document retention", and ADR-0015 rejected a server-side
 * fallback for the browser's heavy paths on the grounds that silently transmitting a
 * user's document inverts ADR-0009. Both are privacy claims, and a privacy claim that
 * is merely asserted is worth nothing — so this module is written to make the claim
 * *checkable* rather than to make it true by intention:
 *
 * - **`ROUTES` is exported.** The whole route table is one array, so a gate can assert
 *   there is no `GET /:id` — no route that could address a previous request's content.
 *   A retention bug that added one would have to add it here, in public.
 * - **Nothing is written and nothing is kept.** No cache, no temp file, no request log
 *   holding bodies. `scripts/check-http-retention.mjs` hashes the entire filesystem tree
 *   under the server's working directory before and after a batch of requests and fails
 *   on any delta, with a negative control that deliberately caches.
 * - **No id is minted.** A response carries no handle that could be exchanged for the
 *   document later, because there is nothing to exchange it for.
 *
 * ## No LLM, and not by default — at all
 *
 * `--no-llm` is the default on every surface. Here it is stronger than a default: this
 * package does not depend on `@markforge/llm` and has no code path that reaches a model.
 * A hosted converter that could phone a model on a user's document is the thing ADR-0009
 * exists to prevent, and the dependency rule in SPEC §11 is what stops this surface
 * becoming the loophole. `convert()` from `@markforge/core` takes an optional `assist`,
 * and this module never populates it.
 *
 * ## One request cannot take the server down
 *
 * Conversions run in separate threads with a time and memory limit, and only a few run at
 * once. A document that hits a limit gets an answer (408, 413 or 503) and the rest carry on.
 *
 * ## No framework
 *
 * `node:http` only. A router for two routes would be a dependency bought with a one-line
 * justification nobody could write.
 */
import { createServer as createNodeServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { Server } from "node:http";
import { availableParallelism } from "node:os";
import { isIP } from "node:net";
import {
  OUTPUT_FORMATS,
  formatFromPath,
  isOutputFormat,
  unknownFormatHelp,
  type Format,
  type OutputAsset,
} from "@markforge/core";
import { DEFAULT_LIMITS, LimitError, createWorkerPool, type WorkLimits } from "@markforge/core/node";
import type { Diagnostic } from "@markforge/ir";
import type { Job } from "./worker.js";

/**
 * The complete route table.
 *
 * Exported so the no-retention gate can assert on it rather than on prose. Two entries,
 * both of which take everything they need from the request: there is deliberately no
 * route shaped `GET /something/:id`, because such a route could only exist if something
 * had been kept.
 */
export const ROUTES = [
  { method: "POST", path: "/convert", description: "Convert a document. Body is the input bytes." },
  { method: "GET", path: "/health", description: "Liveness and the formats this build supports." },
] as const;

/** Default cap on a request body. Refused before it is read into memory, not after. */
export const DEFAULT_MAX_BODY_BYTES = 32 * 1024 * 1024;

export interface ServerOptions {
  /** Cap on request body size. A larger body is refused with 413. */
  maxBodyBytes?: number;
  /**
   * Origins permitted by CORS. Empty (the default) sends no CORS headers at all, which
   * is what a local `markforge serve` wants: a browser page on another origin should not
   * be able to post a user's document to a server running on their machine.
   */
  allowedOrigins?: readonly string[];
  /**
   * Names this server may be reached by, besides `localhost` and plain IP addresses. A request
   * with any other `Host` is refused: a web page can point its own name at 127.0.0.1 and so
   * talk to a local server as if it were its own (DNS rebinding).
   */
  allowedHosts?: readonly string[];
  /** Time and memory for one conversion. */
  limits?: Partial<WorkLimits>;
  /** Conversions running at once. One more is refused with 503. */
  maxConcurrent?: number;
}

const CONTENT_TYPES: Record<string, string> = {
  md: "text/markdown; charset=utf-8",
  html: "text/html; charset=utf-8",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  pdf: "application/pdf",
};

/** A PDF needs a reader this surface does not carry, so it is not offered here. */
const INPUT_FORMATS: readonly Format[] = ["md", "docx", "html", "pptx", "xlsx"];

const IMAGE_MODES = ["files", "embed", "omit"] as const;

/** From `src` in a test and from `dist` when installed, the thread always runs the built file. */
const WORKER = new URL("../dist/worker.js", import.meta.url);

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/**
 * Reads the request body with the cap enforced *during* the read.
 *
 * Checking `content-length` alone would be a cap a client controls: a chunked request
 * can omit the header, and a lying header is not a promise. The running total is what
 * actually bounds memory, and the header check just fails the obvious case earlier.
 */
async function readBody(req: IncomingMessage, max: number): Promise<Uint8Array> {
  const declared = Number(req.headers["content-length"] ?? NaN);
  if (Number.isFinite(declared) && declared > max) {
    throw new HttpError(413, `The file is too large: ${declared} bytes, and the limit is ${max}.`);
  }
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = chunk as Buffer;
    total += buf.length;
    if (total > max) throw new HttpError(413, `The file is too large. The limit is ${max} bytes.`);
    chunks.push(buf);
  }
  return new Uint8Array(Buffer.concat(chunks));
}

function parseFormat(value: string, what: string, known: readonly string[]): Format {
  if (known.includes(value)) return value as Format;
  if (value === "pdf") throw new HttpError(400, "PDF files can be read by the markforge command line tool, not by this server.");
  if (what === "to" && (INPUT_FORMATS as readonly string[]).includes(value)) {
    throw new HttpError(400, `${value} is an input format only. MarkForge reads it but does not write it.`);
  }
  throw new HttpError(400, `unknown \`${what}\` "${value}". Expected one of ${known.join(", ")}.`);
}

function parseRequest(url: URL): Omit<Job, "bytes"> {
  // The name is used to tell the format and to name the picture folder. It is never opened:
  // this surface reads no files, which is what keeps a crafted `../` harmless.
  const filename = url.searchParams.get("filename");
  const fromParam = url.searchParams.get("from") ?? (filename ? formatFromPath(filename) : undefined);
  if (!fromParam) {
    throw new HttpError(400, filename ? unknownFormatHelp(filename) : "missing `from`, or a `filename` to infer it from");
  }
  const from = parseFormat(fromParam, "from", INPUT_FORMATS);
  const toParam = url.searchParams.get("to");
  if (!toParam) throw new HttpError(400, "missing `to`");
  const to = parseFormat(toParam, "to", OUTPUT_FORMATS);
  const images = url.searchParams.get("images");
  if (images !== null && !(IMAGE_MODES as readonly string[]).includes(images)) {
    throw new HttpError(400, `unknown \`images\` "${images}". Expected one of ${IMAGE_MODES.join(", ")}.`);
  }
  return {
    from,
    to,
    ...(filename ? { path: filename } : {}),
    ...(images !== null ? { images: images as (typeof IMAGE_MODES)[number] } : {}),
  };
}

interface Converted {
  bytes: Uint8Array;
  diagnostics: Diagnostic[];
  assets: OutputAsset[];
}

/** `Host` without its port, or `undefined` when it is not a host at all. */
function hostName(header: string | undefined): string | undefined {
  const m = /^(\[[0-9a-f:.]+\]|[a-z0-9._-]+)(?::\d+)?$/i.exec(header ?? "");
  return m?.[1]?.replace(/^\[|\]$/g, "").toLowerCase();
}

/**
 * Creates the server. Does not listen: the caller decides the port, so tests can bind
 * to an ephemeral one and `markforge serve` can report what it got.
 */
export function createServer(options: ServerOptions = {}): Server {
  const maxBodyBytes = options.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES;
  const allowedOrigins = options.allowedOrigins ?? [];
  const allowedHosts = new Set(["localhost", ...(options.allowedHosts ?? []).map((h) => h.toLowerCase())]);
  const limits: WorkLimits = { ...DEFAULT_LIMITS, ...options.limits };
  const maxConcurrent = options.maxConcurrent ?? Math.max(1, Math.min(4, availableParallelism() - 1));
  const convertInThread = createWorkerPool(WORKER, limits);
  let running = 0;

  async function handleConvert(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
    const job = parseRequest(url);
    if (running >= maxConcurrent) {
      res.setHeader("Retry-After", "2");
      throw new HttpError(503, "The server is busy with other conversions. Try again in a moment.");
    }
    running++;
    // A client that hangs up should not keep a thread busy.
    const gone = new AbortController();
    res.once("close", () => gone.abort());
    try {
      const bytes = await readBody(req, maxBodyBytes);
      if (bytes.length === 0) throw new HttpError(400, "The file is empty, so there is nothing to convert.");
      const result = await convertInThread<Converted>({ ...job, bytes } satisfies Job, gone.signal);
      respond(res, url, job, result);
    // degradation: rethrows
    } catch (e) {
      if (e instanceof HttpError) throw e;
      if (e instanceof LimitError) throw new HttpError(e.limit === "time" ? 408 : 413, e.message);
      throw new HttpError(422, e instanceof Error ? e.message : String(e));
    } finally {
      running--;
    }
  }

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const host = hostName(req.headers.host);
    if (host === undefined) throw new HttpError(400, "malformed Host header");
    if (isIP(host) === 0 && !allowedHosts.has(host)) {
      throw new HttpError(403, `This server does not answer to the name "${host}". Start it with --allow-host ${host} if it should.`);
    }
    const origin = req.headers.origin;
    if (origin && allowedOrigins.includes(origin)) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Vary", "Origin");
      // A page posting a .docx is asked about first; without an answer the browser never sends it.
      if (req.method === "OPTIONS") {
        res.setHeader("Access-Control-Allow-Methods", "GET, POST");
        res.setHeader("Access-Control-Allow-Headers", "Content-Type");
        res.writeHead(204).end();
        return;
      }
    }

    let url: URL;
    try {
      url = new URL(req.url ?? "/", "http://localhost");
    // degradation: rethrows
    } catch {
      throw new HttpError(400, "malformed request address");
    }

    if (req.method === "GET" && url.pathname === "/health") {
      return sendJson(res, 200, {
        ok: true,
        // Stated in the payload rather than only in documentation, so a client can
        // see that this deployment retains nothing without taking anyone's word.
        stateless: true,
        documentRetention: "none",
        llm: "unavailable on this surface",
        inputFormats: INPUT_FORMATS,
        outputFormats: OUTPUT_FORMATS,
        routes: ROUTES,
      });
    }
    if (req.method === "POST" && url.pathname === "/convert") return handleConvert(req, res, url);

    // Unknown route. The message lists the whole table, because the table being
    // short is the point.
    throw new HttpError(
      404,
      `no route ${req.method} ${url.pathname}. This API has exactly two: ` +
        ROUTES.map((r) => `${r.method} ${r.path}`).join(", "),
    );
  }

  const server = createNodeServer((req: IncomingMessage, res: ServerResponse) => {
    handle(req, res).catch((e: unknown) => {
      const status = e instanceof HttpError ? e.status : 500;
      sendJson(res, status, { error: e instanceof Error ? e.message : String(e), status });
    });
  });
  // A body sent one byte a minute would otherwise hold a conversion slot for five minutes.
  server.requestTimeout = limits.timeoutMs;
  return server;
}

function respond(res: ServerResponse, url: URL, job: Omit<Job, "bytes">, result: Converted): void {
  const lossy = result.diagnostics.some((d) => d.severity === "error" || d.lossy);

  // Diagnostics ride in headers so the body stays exactly the bytes the CLI would
  // have written: that is what makes four-surface byte parity checkable at all.
  // `?json=1` returns the envelope instead, for a client that wants both.
  if (url.searchParams.get("json") === "1") {
    return sendJson(res, 200, {
      from: job.from,
      to: job.to,
      bytes: Buffer.from(result.bytes).toString("base64"),
      assets: result.assets.map((a) => ({ path: a.path, mediaType: a.mediaType, bytes: Buffer.from(a.bytes).toString("base64") })),
      diagnostics: result.diagnostics,
      lossy,
    });
  }

  res.setHeader("X-MarkForge-Diagnostics", String(result.diagnostics.length));
  res.setHeader("X-MarkForge-Lossy", String(lossy));
  if (result.assets.length > 0) {
    res.setHeader(
      "X-MarkForge-Warning",
      `${result.assets.length} linked picture(s) are not in this response; use images=embed to include them, or json=1 to receive them as files`,
    );
  }
  send(res, 200, CONTENT_TYPES[job.to] ?? "application/octet-stream", Buffer.from(result.bytes));
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  send(res, status, "application/json; charset=utf-8", Buffer.from(JSON.stringify(body)));
}

function send(res: ServerResponse, status: number, contentType: string, body: Buffer): void {
  if (res.destroyed) return;
  res.statusCode = status;
  res.setHeader("Content-Type", contentType);
  res.setHeader("Content-Length", String(body.length));
  // Nothing here is cacheable by anyone: the response is derived from a body we do not
  // keep, and an intermediary storing it would reintroduce the retention this surface
  // exists without.
  res.setHeader("Cache-Control", "no-store");
  res.end(body);
}
