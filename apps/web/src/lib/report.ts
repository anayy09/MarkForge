import type { Finding } from "@/lib/engine-protocol";
import { FORMATS, type Format, type OutputFormat } from "@/lib/formats";
import { REPO_URL } from "@/lib/links";

export interface ReportInput {
  from: Format | null;
  to: OutputFormat;
  findings: readonly Pick<Finding, "code" | "count">[];
  failed: boolean;
}

/**
 * The text of a problem report, and all of it.
 *
 * Codes and counts only. A message can quote the document, an error can name the file, and a
 * GitHub issue is public, so neither is ever put in here.
 */
export function reportBody({ from, to, findings, failed }: ReportInput): string {
  const codes = findings.map((f) => (f.count > 1 ? `${f.code} (${f.count} times)` : f.code));
  return [
    "**What went wrong**",
    "",
    "(Please describe what you expected and what you got. Do not paste anything private: this page is public.)",
    "",
    "**Details**",
    "",
    `- MarkForge web ${process.env.NEXT_PUBLIC_MARKFORGE_VERSION ?? "unknown"}`,
    `- Conversion: ${from ? FORMATS[from].label : "none"} to ${FORMATS[to].label}`,
    `- Result: ${failed ? "the conversion failed" : "a file was made"}`,
    `- Notices: ${codes.length ? codes.join(", ") : "none"}`,
  ].join("\n");
}

export function reportUrl(input: ReportInput): string {
  const title = `Problem converting ${input.from ? FORMATS[input.from].label : "a document"} to ${FORMATS[input.to].label}`;
  return `${REPO_URL}/issues/new?${new URLSearchParams({ title, body: reportBody(input) }).toString()}`;
}
