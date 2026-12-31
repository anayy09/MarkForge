/**
 * `@markforge/core/node`: what the command line, the HTTP server and the MCP server share and
 * a browser cannot have. The main entry never imports this file, so the browser build does not
 * see `node:fs` (ADR-0015).
 */
import { fork, type ChildProcess, type Serializable } from "node:child_process";
import { lookup as dnsLookup } from "node:dns";
import { lstatSync, realpathSync } from "node:fs";
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { request } from "node:https";
import { BlockList, isIP, type LookupFunction, type Socket } from "node:net";
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { formatMarkdownSync, type ImageResolver, type OutputAsset } from "./index.js";
import type { MarkdownRenderOptions } from "@markforge/render-md";
import type { Diagnostic } from "@markforge/ir";

// ------------------------------------------------------------------ staying inside a folder

const escapes = (root: string, full: string): boolean => {
  const rel = relative(root, full);
  return rel === ".." || rel.startsWith(".." + sep) || isAbsolute(rel);
};

/**
 * Where a path really leads, links followed. For a file that does not exist yet, the nearest
 * existing folder is followed instead. A link to nowhere throws: writing "through" it would
 * create its target.
 */
function realTarget(full: string): string {
  const missing: string[] = [];
  let at = full;
  while (lstatSync(at, { throwIfNoEntry: false }) === undefined) {
    const parent = dirname(at);
    if (parent === at) return full;
    missing.unshift(basename(at));
    at = parent;
  }
  return join(realpathSync(at), ...missing);
}

/** Resolves `candidate` against `root`, or returns `undefined` when it leads outside, links included. */
export function resolveInside(root: string, candidate: string): string | undefined {
  const base = resolve(root);
  const full = resolve(base, candidate);
  // Before any file is touched: on Windows, merely looking at \\host\share sends credentials.
  if (escapes(base, full)) return undefined;
  try {
    return escapes(realTarget(base), realTarget(full)) ? undefined : full;
  // degradation: caller-diagnoses: `undefined` means refused, and every caller says so.
  } catch {
    return undefined;
  }
}

/**
 * A path on another computer. On Windows, opening one sends the user's name and a proof of their
 * password there, so a path that a document or a settings file chose must not be one.
 */
export const isNetworkPath = (path: string): boolean => /^[\\/]{2}/.test(path);

/** A name as one harmless line: file names may hold line breaks and codes that steer a terminal. */
export const printable = (name: string): string =>
  name.replace(/[\p{Cc}\p{Zl}\p{Zp}\u202a-\u202e\u2066-\u2069]/gu, "?");

// ------------------------------------------------------------------ reading

/** Reads a file the user named, with a plain sentence for each ordinary way that goes wrong. */
async function readNamed(path: string, name: string): Promise<Uint8Array> {
  try {
    return new Uint8Array(await readFile(path));
  // degradation: rethrows
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT") throw new Error(`no such file: ${name}`);
    if (code === "EISDIR") throw new Error(`${name} is a folder, not a file.`);
    if (code === "EBUSY" || code === "EPERM" || code === "EACCES") {
      throw new Error(`${name} could not be opened. It may be open in another program. Close it and try again.`);
    }
    throw error;
  }
}

/** The bytes of a document to convert. An empty file is an error: it holds nothing to convert. */
export async function readDocument(path: string, name: string): Promise<Uint8Array> {
  const bytes = await readNamed(path, name);
  if (bytes.length === 0) throw new Error(`${name} is empty, so there is nothing to convert.`);
  return bytes;
}

// ------------------------------------------------------------------ writing

let temporaryFiles = 0;

/**
 * Writes a file so that a crash or a full disk leaves either the old content or the new, never
 * half. Without `overwrite`, an existing file is an error.
 */
export async function writeFileSafely(
  path: string,
  data: Uint8Array | string,
  options: { overwrite: boolean },
): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  if (!options.overwrite) {
    await writeFile(path, data, { flag: "wx" });
    return;
  }
  // Replacing a link would turn it into a plain file and leave the real document stale.
  const target = realTarget(path);
  const mode = (await stat(target).catch(() => undefined))?.mode;
  const temporary = join(dirname(target), `.${basename(target)}.${process.pid}-${temporaryFiles++}.tmp`);
  try {
    await writeFile(temporary, data, { flag: "wx", ...(mode !== undefined ? { mode } : {}) });
    await rename(temporary, target);
  // degradation: rethrows
  } catch (error) {
    await rm(temporary, { force: true });
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "EPERM" || code === "EBUSY" || code === "EACCES") {
      throw new Error(`${basename(path)} could not be written. It may be open in another program, or read-only. Close it and try again.`);
    }
    throw error;
  }
}

/**
 * Writes a converted document and the pictures it links to, checking every path first so that a
 * refusal leaves nothing half done. Returns the picture paths written.
 */
export async function writeConversion(
  output: string,
  result: { bytes: Uint8Array; assets: readonly OutputAsset[] },
  options: {
    /** The folder pictures must stay inside. */
    assetRoot: string;
    overwriteOutput: boolean;
    overwriteAssets: boolean;
    /** How the user asks for overwriting on this surface, named in the refusal. */
    overwriteHint: string;
  },
): Promise<string[]> {
  if (!options.overwriteOutput && exists(output)) {
    throw new Error(`${basename(output)} already exists and was not changed. ${options.overwriteHint}`);
  }
  const pending: { path: string; asset: OutputAsset }[] = [];
  for (const asset of result.assets) {
    const path = resolve(dirname(output), asset.path);
    if (resolveInside(options.assetRoot, path) === undefined) {
      throw new Error(`The picture ${asset.path} would be written outside the output folder, so nothing was written.`);
    }
    if (exists(path)) {
      if (Buffer.from(await readFile(path)).equals(Buffer.from(asset.bytes))) continue;
      if (!options.overwriteAssets) {
        throw new Error(`${asset.path} already exists with different content, so nothing was written. ${options.overwriteHint}`);
      }
    }
    pending.push({ path, asset });
  }
  await writeFileSafely(output, result.bytes, { overwrite: options.overwriteOutput });
  for (const { path, asset } of pending) {
    await writeFileSafely(path, asset.bytes, { overwrite: options.overwriteAssets });
  }
  return pending.map((p) => p.asset.path);
}

const exists = (path: string): boolean => lstatSync(path, { throwIfNoEntry: false }) !== undefined;

// ------------------------------------------------------------------ formatting in place

/**
 * Formats one Markdown file in place. Throws, with the file untouched, for anything that is not
 * plainly Markdown text: this overwrites the user's own source, so a guess is not good enough.
 */
export async function formatFile(
  path: string,
  options: { check?: boolean; forceType?: boolean; markdown?: MarkdownRenderOptions } = {},
): Promise<{ changed: boolean; diagnostics: Diagnostic[] }> {
  const name = basename(path);
  const extension = extname(path).toLowerCase();
  if (extension === ".mdx") {
    throw new Error(`${name} was left alone. MDX files hold program code as well as Markdown, and formatting would break the code.`);
  }
  if (extension !== ".md" && extension !== ".markdown" && options.forceType !== true) {
    throw new Error(`${name} was left alone. Only .md and .markdown files are formatted. If this one is Markdown, pass --force-type.`);
  }
  const bytes = await readNamed(path, name);
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  // degradation: rethrows
  } catch {
    throw new Error(`${name} was left alone. It is not UTF-8 text. Save it as UTF-8 in your editor and try again.`);
  }
  if (text.includes("\0")) {
    throw new Error(`${name} was left alone. It holds binary data or UTF-16 text. Save it as UTF-8 in your editor and try again.`);
  }

  const mark = text.startsWith("\uFEFF") ? "\uFEFF" : "";
  const crlf = (text.match(/\r\n/g) ?? []).length;
  const lf = (text.match(/\n/g) ?? []).length - crlf;
  const source = text.slice(mark.length).replace(/\r\n/g, "\n");
  const { markdown, diagnostics } = formatMarkdownSync(source, options.markdown ?? {});
  const formatted = markdown.replace(/\r\n/g, "\n");
  if (formatted === source) return { changed: false, diagnostics };
  if (options.check !== true) {
    await writeFileSafely(path, mark + (crlf > lf ? formatted.replace(/\n/g, "\r\n") : formatted), { overwrite: true });
  }
  return { changed: true, diagnostics };
}

// ------------------------------------------------------------------ pictures

const MAX_IMAGE_BYTES = 25 * 1024 * 1024;
const REMOTE_TIMEOUT_MS = 15_000;

/**
 * Reads the pictures a document names. Messages complete the sentence "could not be added: ...".
 *
 * A document can come from anyone, so what it may name is limited: files under `boundary`, and
 * public https addresses only when the user agreed to downloads.
 */
export function createImageResolver(options: {
  /** The folder the document is in. */
  folder: string;
  /** Pictures must be inside this folder. `null` allows any local folder. */
  boundary: string | null;
  outsideHint: string;
  allowRemote?: boolean;
  maxBytes?: number;
}): ImageResolver {
  const maxBytes = options.maxBytes ?? MAX_IMAGE_BYTES;
  return async (url) => {
    if (/^(https?:)?\/\//i.test(url)) {
      if (options.allowRemote !== true) return undefined;
      return fetchPublicImage(url.startsWith("//") ? `https:${url}` : url, { maxBytes });
    }
    const path = localPath(url, options.folder);
    if (isNetworkPath(path) && !isNetworkPath(resolve(options.folder))) {
      throw new Error("it is on a network share");
    }
    if (options.boundary !== null && resolveInside(options.boundary, path) === undefined) {
      throw new Error(`it is outside the document's folder. ${options.outsideHint}`);
    }
    return readCapped(path, maxBytes);
  };
}

function localPath(url: string, folder: string): string {
  if (/^file:/i.test(url)) return fileURLToPath(url);
  // Two letters or more, so that C:\pictures is a path and not an address.
  if (/^[a-z][a-z0-9+.-]+:/i.test(url)) throw new Error("its address is not a file");
  const bare = url.replace(/[?#].*$/s, "");
  let decoded = bare;
  try {
    decoded = decodeURIComponent(bare);
  // degradation: benign: a stray % means the name was never encoded, so it is used as written.
  } catch {}
  return resolve(folder, decoded);
}

async function readCapped(path: string, maxBytes: number): Promise<Uint8Array> {
  const info = await stat(path).catch(() => undefined);
  if (info === undefined) throw new Error("there is no such file");
  if (!info.isFile()) throw new Error("it is not a file");
  if (info.size > maxBytes) throw new Error(tooLarge(maxBytes));
  return new Uint8Array(await readFile(path));
}

const tooLarge = (maxBytes: number): string => `it is larger than ${Math.round(maxBytes / 1024 / 1024)} MB`;

const PRIVATE = new BlockList();
for (const [net, bits] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16],
  ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15],
  ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 3],
] as const) PRIVATE.addSubnet(net, bits, "ipv4");
// Inside the public range, but they carry an IPv4 address or belong to nobody.
for (const [net, bits] of [["2001::", 32], ["2001:db8::", 32], ["2002::", 16]] as const) PRIVATE.addSubnet(net, bits, "ipv6");
const PUBLIC_V6 = new BlockList();
PUBLIC_V6.addSubnet("2000::", 3, "ipv6");

/** Whether an address is on the public internet, as opposed to this machine or its network. */
export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return !PRIVATE.check(address, "ipv4");
  if (family === 6) return PUBLIC_V6.check(address, "ipv6") && !PRIVATE.check(address, "ipv6");
  return false;
}

/** Checks the address actually connected to, so a name cannot change its answer in between. */
const publicLookup: LookupFunction = (hostname, options, callback) => {
  dnsLookup(hostname, { ...options, all: true }, (error, addresses) => {
    if (error) return callback(error, "", 4);
    const bad = addresses.find((a) => !isPublicAddress(a.address));
    if (bad || addresses.length === 0) return callback(new Error("its address is on a private network"), "", 4);
    if (options.all === true) return callback(null, addresses);
    return callback(null, addresses[0]!.address, addresses[0]!.family);
  });
};

export interface Hop {
  location?: string;
  body?: Uint8Array;
}
type Get = (url: URL, maxBytes: number) => Promise<Hop>;

/** Downloads a picture over https from a public address, re-checking every redirect. */
export async function fetchPublicImage(
  address: string,
  options: { maxBytes: number },
  get: Get = httpsGet,
): Promise<Uint8Array> {
  let url = new URL(address);
  for (let hops = 0; hops < 5; hops++) {
    if (url.protocol !== "https:") throw new Error("only https addresses are downloaded");
    const host = url.hostname.replace(/^\[|\]$/g, "");
    if (isIP(host) !== 0 && !isPublicAddress(host)) throw new Error("its address is on a private network");
    const answer = await get(url, options.maxBytes);
    if (answer.body) return answer.body;
    url = new URL(answer.location ?? "", url);
  }
  throw new Error("its address redirects too many times");
}

const httpsGet: Get = (url, maxBytes) =>
  new Promise((done, fail) => {
    const req = request(
      url,
      { lookup: publicLookup, signal: AbortSignal.timeout(REMOTE_TIMEOUT_MS), headers: { accept: "image/*", "user-agent": "markforge" } },
      (res) => {
        const status = res.statusCode ?? 0;
        if (status >= 300 && status < 400 && res.headers.location) {
          res.destroy();
          return done({ location: res.headers.location });
        }
        if (status !== 200) {
          res.destroy();
          return fail(new Error(`the server answered ${status}`));
        }
        const chunks: Buffer[] = [];
        let total = 0;
        res.on("data", (chunk: Buffer) => {
          total += chunk.length;
          if (total > maxBytes) return res.destroy(new Error(tooLarge(maxBytes)));
          chunks.push(chunk);
        });
        res.on("end", () => done({ body: new Uint8Array(Buffer.concat(chunks)) }));
        res.on("error", fail);
      },
    );
    req.on("error", fail);
    req.end();
  });

// ------------------------------------------------------------------ conversion with limits

export interface WorkLimits {
  timeoutMs: number;
  maxMemoryMb: number;
}

export const DEFAULT_LIMITS: WorkLimits = { timeoutMs: 60_000, maxMemoryMb: 1024 };

/** The work was stopped because it hit a limit, as opposed to failing by itself. */
export class LimitError extends Error {
  constructor(readonly limit: "time" | "memory", message: string) {
    super(message);
  }
}

type Reply = { ok: true; value: unknown } | { ok: false; message: string };

/**
 * Runs jobs in processes of their own, so a hostile or huge document cannot stall or take down
 * the server. A process and not a thread, because the PDF compiler is native code: a thread
 * cannot be stopped while inside it, and a crash there ends every thread.
 *
 * A process that finished its job is kept for the next one, since starting one takes most of a
 * second. One that hit a limit is killed, and its job fails only once it is really gone, so a
 * caller that counts running jobs never counts too few.
 */
export function createWorkerPool(
  file: URL,
  limits: WorkLimits = DEFAULT_LIMITS,
): <T>(data: unknown, signal?: AbortSignal) => Promise<T> {
  const idle: ChildProcess[] = [];

  const start = (): ChildProcess => {
    const child = fork(file, [], {
      execArgv: [`--max-old-space-size=${limits.maxMemoryMb}`],
      // Plain JSON would turn the document's bytes into a list of numbers.
      serialization: "advanced",
      // Never stdout: on the MCP server that is the protocol.
      stdio: ["ignore", "ignore", "pipe", "ipc"],
      // Passed on to `spawn`, which the types leave out.
      ...({ windowsHide: true } as object),
    });
    child.once("exit", () => {
      const at = idle.indexOf(child);
      if (at >= 0) idle.splice(at, 1);
    });
    return child;
  };

  return <T>(data: unknown, signal?: AbortSignal) =>
    new Promise<T>((done, fail) => {
      if (signal?.aborted) return fail(new Error("the request was cancelled"));
      const child = idle.pop() ?? start();
      hold(child, true);

      let reason: Error | undefined;
      let complaint = "";
      let isOutOfMemory = false;
      const stop = (why: Error): void => {
        reason ??= why;
        // One that never started has no end to wait for.
        if (child.pid === undefined) onClose();
        else child.kill("SIGKILL");
      };
      const release = (): void => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
        child.off("message", onMessage).off("error", stop).off("close", onClose);
        child.stderr?.off("data", onComplaint);
      };
      const onMessage = (reply: Serializable): void => {
        // Too late: it is already being stopped, and `close` answers.
        if (reason !== undefined) return;
        release();
        // An idle process must not keep this one alive.
        hold(child, false);
        idle.push(child);
        const { ok, ...rest } = reply as unknown as Reply;
        if (ok) done((rest as { value: T }).value);
        else fail(new Error((rest as { message: string }).message));
      };
      // Not at `exit`: what the process said last can still be on its way then, and it says why it ended.
      const onClose = (): void => {
        release();
        fail(
          reason ??
            (isOutOfMemory
              ? new LimitError("memory", "This document needs more memory than is allowed, so it was stopped. Try a smaller document.")
              : new Error("The conversion stopped unexpectedly. Something in this document could not be handled.")),
        );
      };
      const onComplaint = (chunk: Buffer): void => {
        complaint = (complaint + chunk.toString("utf8")).slice(-4000);
        // Looked for at once, because a long list of addresses follows it.
        isOutOfMemory ||= /heap out of memory|allocation failed/i.test(complaint);
      };
      const onAbort = (): void => stop(new Error("the request was cancelled"));
      const timer = setTimeout(
        () => stop(new LimitError("time", `This took longer than ${Math.max(1, Math.round(limits.timeoutMs / 1000))} seconds, so it was stopped. Try a smaller document.`)),
        limits.timeoutMs,
      );

      child.on("message", onMessage).on("error", stop).on("close", onClose);
      child.stderr?.on("data", onComplaint);
      signal?.addEventListener("abort", onAbort);
      child.send(data as Serializable, (error) => {
        if (error) stop(error);
      });
    });
}

/** Whether a child process keeps this one running. */
function hold(child: ChildProcess, active: boolean): void {
  const pipe = child.stderr as Socket | null;
  if (active) {
    child.ref();
    child.channel?.ref();
    pipe?.ref();
  } else {
    child.unref();
    child.channel?.unref();
    pipe?.unref();
  }
}

/** The other half of `createWorkerPool`: what a worker file calls. */
export function answerJobs<T>(work: (data: T) => Promise<unknown>): void {
  const reply = (answer: Reply): void => void process.send?.(answer);
  process.on("message", (data) => {
    work(data as T).then(
      (value) => reply({ ok: true, value }),
      (error: unknown) => reply({ ok: false, message: error instanceof Error ? error.message : String(error) }),
    );
  });
  // The server is gone, so nobody is waiting for an answer.
  process.once("disconnect", () => process.exit());
}
