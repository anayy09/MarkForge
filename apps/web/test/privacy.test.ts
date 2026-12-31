/** What the page may send, show and store (ADR-0026). */
import { describe, expect, it } from "vitest";
import type { Diagnostic, MarkForgeDocument } from "@markforge/ir";
import { isRichPaste } from "@/lib/clipboard";
import { countsOf, findingsOf, isChange } from "@/lib/findings";
import { createRateLimit, isSameOrigin, readBody, readFailure, withTimeLimit } from "@/lib/read-guard";
import { reportBody, reportUrl } from "@/lib/report";
import nextConfig from "../next.config";

const document = {
  body: { type: "root", children: [
    { type: "heading", id: "h", children: [{ type: "text", value: "Secret plan" }] },
    { type: "inlineMath", value: "x" },
    { type: "math", value: "y" },
  ] },
  provenance: { m: { locator: { kind: "markdown", line: 12, column: 1, offset: 0 } } },
} as unknown as MarkForgeDocument;
const diagnostic = (over: Partial<Diagnostic>) =>
  ({ code: "MF-X-0001", severity: "warning", lossy: true, message: "Secret plan changed", ...over }) as Diagnostic;

describe("the summary", () => {
  it("groups repeats and says where", () => {
    const [first] = findingsOf(document, [
      diagnostic({ nodeId: "m" as never }), diagnostic({ nodeId: "h" as never }),
    ]);
    expect(first).toMatchObject({ count: 2, places: ["line 12", 'near "Secret plan"'] });
  });
  it("counts a skipped step as a change, so it never says nothing was lost", () => {
    expect(isChange({ lossy: false, severity: "warning", degraded: true })).toBe(true);
    expect(isChange({ lossy: false, severity: "info", degraded: false })).toBe(false);
  });
  it("counts equations together", () => {
    expect(countsOf(document)).toContainEqual({ label: "equations", count: 2 });
  });
});

describe("a problem report", () => {
  it("holds codes and formats and nothing from the document", () => {
    const findings = findingsOf(document, [diagnostic({ nodeId: "h" as never })]);
    const input = { from: "md", to: "docx", findings, failed: false } as const;
    expect(reportBody(input)).toContain("MF-X-0001");
    expect(decodeURIComponent(reportUrl(input))).not.toMatch(/Secret/);
  });
});

describe("pasting", () => {
  it("converts formatted text and leaves code and Markdown alone", () => {
    expect(isRichPaste("<p>a <b>b</b></p>", "a b")).toBe(true);
    expect(isRichPaste("<h2>A</h2>", "## A")).toBe(false);
    expect(isRichPaste('<div style="font-family: Consolas, monospace;white-space: pre;"><b>let</b> x</div>', "let x")).toBe(false);
    expect(isRichPaste("", "a")).toBe(false);
  });
});

describe("/api/read refuses before it works", () => {
  const post = (headers: Record<string, string>, body = "x") =>
    new Request("https://markforge.app/api/read", { method: "POST", headers, body });

  it("answers only its own page", () => {
    expect(isSameOrigin(post({ "sec-fetch-site": "same-origin" }))).toBe(true);
    expect(isSameOrigin(post({ "sec-fetch-site": "cross-site" }))).toBe(false);
    expect(isSameOrigin(post({ origin: "https://evil.example", host: "markforge.app" }))).toBe(false);
    expect(isSameOrigin(post({}))).toBe(false);
  });
  it("stops reading at the limit, whatever the header says", async () => {
    expect(await readBody(post({}, "123456"), 5)).toBeNull();
    expect((await readBody(post({}, "12345"), 5))?.length).toBe(5);
  });
  it("limits one address and not another, then lets it back in", () => {
    const allowed = createRateLimit(2, 1000);
    expect([allowed("a", 0), allowed("a", 1), allowed("a", 2), allowed("b", 3), allowed("a", 1500)]).toEqual([true, true, false, true, true]);
  });
  it("never repeats the internal error", async () => {
    expect(readFailure(new Error("ENOENT /var/task/secret.js")).error).not.toMatch(/ENOENT|var/);
    expect(readFailure(new Error("no text layer")).error).toMatch(/scanned/);
    const slow = await withTimeLimit(new Promise(() => {}), 5).catch((e: unknown) => readFailure(e));
    expect(slow).toMatchObject({ status: 504 });
  });
});

it("keeps only hashed files for a year, and sets the security headers", async () => {
  const rules = (await nextConfig.headers?.()) ?? [];
  const kept = rules.filter((r) => r.headers.some((h) => /immutable/.test(h.value))).map((r) => r.source);
  expect(kept).toEqual(["/markforge/a/:path*"]);
  const page = Object.fromEntries((rules[0]?.headers ?? []).map((h) => [h.key, h.value]));
  expect(page["Content-Security-Policy"]).toMatch(/frame-ancestors 'none'/);
  expect(page["Content-Security-Policy"]).not.toMatch(/unsafe-eval/);
  expect(page["X-Content-Type-Options"]).toBe("nosniff");
});
