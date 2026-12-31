import { findMissed, findRules, reviewRules, type SentFile } from "@markforge/llm/agent-rules";
import { createRateLimit, isSameOrigin, readBody } from "@/lib/read-guard";
import { agentCaller, isModelSetUp } from "@/server/ask-model";

/**
 * Finding the rules in a project, one step for each request, so that the page can say truly how far
 * it is. Writes nothing and keeps nothing. What the model says is checked on the visitor's device.
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** Three steps for a project, so about twelve projects in ten minutes. */
const allowed = createRateLimit(36, 10 * 60_000);
/** For everyone together, in this process. */
const DAY_MS = 24 * 60 * 60_000;
const allowedToday = createRateLimit(1500, DAY_MS);

const MAX_FILES = 150;
/** More than a project is cut down to on the visitor's side. */
const MAX_TEXT = 200_000;
const MAX_LINES = 250;
const MAX_LINE = 600;

const answer = (status: number, body: object) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
const fail = (status: number, error: string) => answer(status, { error });

export function GET(): Response {
  return answer(200, { available: isModelSetUp() });
}

export async function POST(request: Request): Promise<Response> {
  if (!isSameOrigin(request)) return fail(403, "This address only answers the MarkForge page.");
  if (!isModelSetUp()) return fail(503, "The language model is not set up on this site.");
  const client = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
  if (!allowed(client, Date.now())) return fail(429, "That was a lot of projects in a short time. Wait ten minutes, or go on without the model.");
  if (!allowedToday("everyone", Date.now())) return fail(429, "The language model has done all it can today. Try again tomorrow, or go on without it.");

  const body = await readBody(request, 1_500_000);
  const input = body && parse(body);
  if (!input) return fail(400, "This request could not be read.");

  try {
    // Before the host ends the function, so that the visitor gets a sentence and not a broken page.
    const caller = agentCaller(AbortSignal.any([request.signal, AbortSignal.timeout(280_000)]));
    switch (input.step) {
      case "find":
        return answer(200, await findRules(caller, input));
      case "missed":
        return answer(200, await findMissed(caller, { ...input, found: input.lines }));
      case "review":
        return answer(200, await reviewRules(caller, { files: input.files, statements: input.lines, writer: input.writer }));
    }
  } catch (e) {
    // The kind only. A message can hold what was sent.
    console.error(`agents ${input.step} failed: ${e instanceof Error ? e.name : typeof e}`);
    return fail(502, "The language model did not answer. Try again in a minute, or go on without it.");
  }
}

interface Input {
  step: "find" | "missed" | "review";
  files: SentFile[];
  already: string[];
  lines: string[];
  writer: string;
}

/** Only the shape we send ourselves, and never more of it than a project needs. */
function parse(bytes: Uint8Array): Input | null {
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown>;
  } catch {
    return null;
  }
  const { step, files, already = [], lines = [], writer = "" } = raw ?? {};
  if (step !== "find" && step !== "missed" && step !== "review") return null;
  if (!Array.isArray(files) || files.length === 0 || files.length > MAX_FILES || !files.every(isFile)) return null;
  if (files.reduce((n, f) => n + f.text.length + f.path.length, 0) > MAX_TEXT) return null;
  if (!isLines(already) || !isLines(lines) || typeof writer !== "string") return null;
  return { step, files: files.map(({ path, text, kind }) => ({ path, text, kind: kind ?? "document" })), already, lines, writer };
}

const isFile = (f: unknown): f is SentFile => {
  const { path, text, kind } = (f ?? {}) as Record<string, unknown>;
  return typeof path === "string" && typeof text === "string" && (kind === undefined || kind === "document" || kind === "settings");
};
const isLines = (l: unknown): l is string[] => Array.isArray(l) && l.length <= MAX_LINES && l.every((x) => typeof x === "string" && x.length <= MAX_LINE);
