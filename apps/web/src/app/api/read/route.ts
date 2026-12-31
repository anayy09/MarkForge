import { parse, type Format } from "@markforge/core";
import { inferAll } from "@markforge/infer";
import {
  DiagnosticBag,
  DiagnosticCode,
  type Diagnostic,
  type MarkForgeDocument,
} from "@markforge/ir";
import {
  createRateLimit,
  isSameOrigin,
  readBody,
  readFailure,
  withTimeLimit,
} from "@/lib/read-guard";

/**
 * The one thing the browser cannot do: read a PDF, a PPTX or an XLSX.
 *
 * `@markforge/browser` refuses all three by name. PDF because the pdf.js adapter still
 * reaches for `node:module`, `node:path` and `node:zlib`; PPTX and XLSX because ADR-0015
 * keeps them out of the eager chunk on size grounds, which is a decision recorded in one
 * array rather than an accident of bundling.
 *
 * ## Why this returns the IR and not rendered bytes
 *
 * `convert` in `@markforge/core` is parse, then infer, then render. This route does the
 * first two and hands the document back, so the client can call `render` from the bundle
 * that surface parity was measured on. Rendering here would introduce a fourth renderer
 * nothing measures, and it could not produce a PDF at all without the Typst NAPI binding
 * this app deliberately does not carry.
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

const SERVER_ONLY: readonly Format[] = ["pdf", "pptx", "xlsx"];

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
  if (!(SERVER_ONLY as readonly string[]).includes(from)) {
    return fail(400, "This kind of file is read on your own device and does not need the server.");
  }

  const body = await readBody(request);
  if (body === null) return fail(413, "This file is over 4 MB, which is more than the server accepts.");
  if (body.length === 0) return fail(400, "This file is empty.");

  try {
    return Response.json(await withTimeLimit(read(body, from as Format), TIME_LIMIT_MS), {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (e) {
    // The kind of error only. Its message can quote the document.
    console.error(`read ${from} failed: ${e instanceof Error ? e.name : typeof e}`);
    const { status, error } = readFailure(e);
    return fail(status, error);
  }
}

async function read(
  body: Uint8Array,
  from: Format,
): Promise<{ document: MarkForgeDocument; diagnostics: Diagnostic[] }> {
  // The reader is a platform capability rather than an opt-in, which is the same reasoning
  // the CLI records for its own. Imported dynamically so a PPTX request never loads pdf.js.
  const assist =
    from === "pdf"
      ? {
          readPdf: async (bytes: Uint8Array, options: { path?: string }) =>
            (await import("@markforge/adapters-pdf")).readPdf(bytes, options),
        }
      : undefined;

  // The file's own name is not sent, so it cannot end up in a server log.
  const parsed = await parse(body, from, `document.${from}`, assist);
  const inferred = inferAll(parsed.document, {});

  const diagnostics: Diagnostic[] = [
    ...parsed.diagnostics.all(),
    ...inferred.diagnostics.all(),
    ...ambiguityNotice(inferred.ambiguous.length),
  ];
  parsed.document.diagnostics = diagnostics;
  return { document: parsed.document, diagnostics };
}

/**
 * The diagnostic `convert` emits when headings were too close to call and nothing broke the tie.
 *
 * Reproduced here rather than skipped. Leaving it out would mean a PDF read on the server
 * carried one fewer diagnostic than the same document read anywhere else, which is a
 * difference in what the tool tells you about your document, not an implementation detail.
 */
function ambiguityNotice(count: number): Diagnostic[] {
  if (count === 0) return [];
  const bag = new DiagnosticBag({ kind: "rule", name: "@markforge/web", version: "0.1.0" });
  bag.info(
    DiagnosticCode.LLM_DISABLED_AMBIGUITY_STANDS,
    `${count} line${count === 1 ? "" : "s"} could have been a heading at more than one level. The ` +
      `most likely level was used, so check the headings in the result.`,
  );
  return bag.all();
}
