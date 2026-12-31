import { createRateLimit, isSameOrigin, readBody, readFailure } from "@/lib/read-guard";
import { readInProcess } from "@/server/read-process";

/**
 * The one thing the browser cannot do: read a PDF, a PPTX or an XLSX.
 *
 * `@markforge/browser` refuses all three by name. PDF because the pdf.js adapter still
 * reaches for `node:module`, `node:path` and `node:zlib`; PPTX and XLSX because ADR-0015
 * keeps them out of the eager chunk on size grounds, which is a decision recorded in one
 * array rather than an accident of bundling.
 *
 * ## Why this returns the document and not a finished file
 *
 * `convert` in `@markforge/core` is reading, then everything after it. This route does the
 * reading and hands the document back, and the page finishes it with `finishConversion` from the
 * bundle that surface parity was measured on. Writing here would introduce another writer
 * nothing measures, and it could not produce a PDF at all without the Typst binding this app
 * deliberately does not carry.
 *
 * ## What this route does not do
 *
 * It writes nothing, keeps nothing, and mints no id. There is no route that could return a
 * previous request's document, because there is nothing to return. That is the same property
 * `@markforge/http` makes checkable by exporting its whole route table, and it holds here for
 * the same reason: this file is the whole server.
 *
 * It also has no `assist`. No model, no OCR. A scanned PDF therefore refuses by name rather
 * than returning an empty document that would score as a perfect conversion of nothing.
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const SERVER_ONLY: readonly string[] = ["pdf", "pptx", "xlsx"];

/** Under the platform's own limit, so that the user gets a sentence and not a blank error. */
const TIME_LIMIT_MS = 45_000;

const allowed = createRateLimit();

const fail = (status: number, error: string) =>
  Response.json({ error }, { status, headers: { "Cache-Control": "no-store" } });

export async function POST(request: Request): Promise<Response> {
  // Everything that can be refused is refused before the body is read.
  if (!isSameOrigin(request)) return fail(403, "This address only answers the MarkForge page.");

  const client = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
  if (!allowed(client, Date.now())) {
    return fail(429, "That was a lot of files in a short time. Wait a minute, then try again.");
  }

  const from = new URL(request.url).searchParams.get("from") ?? "";
  if (!SERVER_ONLY.includes(from)) {
    return fail(400, "This kind of file is read on your own device and does not need the server.");
  }

  const body = await readBody(request);
  if (body === null) return fail(413, "This file is over 4 MB, which is more than the server accepts.");
  if (body.length === 0) return fail(400, "This file is empty.");

  try {
    return Response.json(await readInProcess(body, from, TIME_LIMIT_MS), {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (e) {
    // The kind of error only. Its message can quote the document.
    console.error(`read ${from} failed: ${e instanceof Error ? e.name : typeof e}`);
    const { status, error } = readFailure(e);
    return fail(status, error);
  }
}
