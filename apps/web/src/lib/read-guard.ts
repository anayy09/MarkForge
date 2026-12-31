/**
 * What /api/read checks before it spends anything on a request.
 *
 * It is the only part of the site that does work for a stranger, so it answers this site's own
 * page and nothing else, a few times a minute, for files of a size it can handle.
 */

/** Vercel refuses a request body above 4.5 MB before any of this runs. */
export const MAX_BODY_BYTES = 4 * 1024 * 1024;

/**
 * Browsers state where a request comes from and pages cannot change it. A request that says
 * nothing is from a script, not from our page.
 */
export function isSameOrigin(request: Request): boolean {
  const site = request.headers.get("sec-fetch-site");
  if (site) return site === "same-origin";
  const origin = request.headers.get("origin");
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  if (!origin || !host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

/** The body, or null as soon as it is longer than allowed, whatever its header claimed. */
export async function readBody(request: Request, limit = MAX_BODY_BYTES): Promise<Uint8Array | null> {
  if (Number(request.headers.get("content-length") ?? 0) > limit) return null;
  const reader = request.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.length;
    if (length > limit) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(length);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

const WINDOW_MS = 60_000;
const MAX_PER_WINDOW = 10;
const MAX_CLIENTS = 5_000;

/**
 * A count per address, in this process's memory. Another instance keeps its own, so this slows
 * a flood down and does not promise an exact number.
 */
export function createRateLimit(limit = MAX_PER_WINDOW, windowMs = WINDOW_MS) {
  const seen = new Map<string, { start: number; count: number }>();
  return (client: string, now: number): boolean => {
    const entry = seen.get(client);
    if (entry && now - entry.start < windowMs) {
      entry.count += 1;
      return entry.count <= limit;
    }
    if (seen.size >= MAX_CLIENTS) {
      for (const [key, e] of seen) if (now - e.start >= windowMs) seen.delete(key);
      // Still full: every one of them is recent, so this is the flood.
      if (seen.size >= MAX_CLIENTS) return false;
    }
    seen.set(client, { start: now, count: 1 });
    return true;
  };
}

export class TooSlow extends Error {}

export function withTimeLimit<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new TooSlow()), ms);
  });
  return Promise.race([work, limit]).finally(() => clearTimeout(timer));
}

/**
 * What to tell the user. The error itself stays here: it can hold paths, package names and
 * pieces of the document.
 */
export function readFailure(e: unknown): { status: number; error: string } {
  if (e instanceof TooSlow) {
    return { status: 504, error: "This file took too long to read. Try a shorter one, or only the pages you need." };
  }
  const message = e instanceof Error ? `${e.name} ${e.message}` : "";
  if (/password|encrypt/i.test(message)) {
    return { status: 422, error: "This file is protected with a password. Save a copy without the password, then try that." };
  }
  if (/no text layer|is a scan/i.test(message)) {
    return { status: 422, error: "This PDF holds pictures of pages and no text, usually because it was scanned. It needs text recognition first, which this page does not have." };
  }
  return { status: 422, error: "This file could not be read. It may be damaged. Open it in the program that made it, save it again, and try that." };
}
