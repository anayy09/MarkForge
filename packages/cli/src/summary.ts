/** What `convert` tells a person when it is done: what was converted, and what to check. */
import type { ConvertResult, Format } from "@markforge/core";
import { printable } from "@markforge/core/node";
import { DiagnosticCode, visit, type AnyNode, type Diagnostic } from "@markforge/ir";

const EXAMPLES = 3;

const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

/** Things worth counting, in the order they are listed. */
const COUNTED: readonly [types: readonly string[], one: string, many?: string][] = [
  [["heading"], "heading"],
  [["list"], "list"],
  [["table"], "table"],
  [["image"], "picture"],
  [["math", "inlineMath", "equationBlock"], "equation"],
  [["code"], "code block"],
  [["footnoteDefinition"], "footnote"],
];

function contents(result: ConvertResult): string {
  const counts = new Map<string, number>();
  visit(result.document.body as unknown as AnyNode, (n) => {
    counts.set(n.type, (counts.get(n.type) ?? 0) + 1);
  });
  const paragraphs = (result.document.body.children as { type: string }[]).filter((n) => n.type === "paragraph").length;
  const parts = COUNTED.flatMap(([types, one, many]) => {
    const n = types.reduce((sum, t) => sum + (counts.get(t) ?? 0), 0);
    return n > 0 ? [plural(n, one, many)] : [];
  });
  if (paragraphs > 0) parts.splice(counts.has("heading") ? 1 : 0, 0, plural(paragraphs, "paragraph"));
  return parts.length > 0 ? parts.join(", ") : "no text";
}

const LEFT_OUT = ["item changed or left out", "items changed or left out"] as const;
const PDF = ["note about the PDF", "notes about the PDF"] as const;
const PICTURES = ["picture left out", "pictures left out"] as const;
const TABLES = ["table simplified", "tables simplified"] as const;
const STYLES = ["style missing from the template", "styles missing from the template"] as const;
const HTML = ["piece of HTML simplified", "pieces of HTML simplified"] as const;
const HEADINGS = ["heading to check", "headings to check"] as const;
const OTHER = ["other change", "other changes"] as const;

const KINDS: Partial<Record<string, readonly [string, string]>> = {
  [DiagnosticCode.IMAGE_NOT_LOADED]: PICTURES,
  [DiagnosticCode.IMAGE_REMOTE_SKIPPED]: PICTURES,
  [DiagnosticCode.IMAGE_FORMAT_UNSUPPORTED]: PICTURES,
  [DiagnosticCode.RENDER_TIFF_UNSUPPORTED]: PICTURES,
  [DiagnosticCode.RENDER_EQUATION_AS_TEXT]: ["equation kept as text", "equations kept as text"],
  [DiagnosticCode.DOCX_EQUATION_PARTIAL]: ["equation to check", "equations to check"],
  [DiagnosticCode.RENDER_CONSTRUCT_DROPPED]: LEFT_OUT,
  [DiagnosticCode.DOCX_UNKNOWN_ELEMENT]: LEFT_OUT,
  [DiagnosticCode.DOCX_EMBEDDED_OBJECT]: LEFT_OUT,
  [DiagnosticCode.DOCX_COMMENT_OMITTED]: ["note about reviewer comments", "notes about reviewer comments"],
  [DiagnosticCode.DOCX_FURNITURE_OMITTED]: ["header or footer left out", "headers and footers left out"],
  [DiagnosticCode.RENDER_TABLE_SPANS_FLATTENED]: TABLES,
  [DiagnosticCode.RENDER_TABLE_AS_HTML]: TABLES,
  [DiagnosticCode.RENDER_TABLE_CLAMPED]: TABLES,
  [DiagnosticCode.OFFICE_TABLE_CLAMPED]: TABLES,
  [DiagnosticCode.RENDER_STYLE_MISSING]: STYLES,
  [DiagnosticCode.RENDER_STYLE_SYNTHESIZED]: STYLES,
  [DiagnosticCode.MD_HTML_UNSUPPORTED]: HTML,
  [DiagnosticCode.MD_RAW_HTML_PRESERVED]: HTML,
  [DiagnosticCode.PDF_TEXT_ONLY]: PDF,
  [DiagnosticCode.PDF_RUNNING_LINES_OMITTED]: PDF,
  [DiagnosticCode.PDF_NO_TEXT_LAYER]: PDF,
  [DiagnosticCode.INFER_AMBIGUOUS_HEADING]: HEADINGS,
  [DiagnosticCode.INFER_HEADING_LEVEL_SKIP]: HEADINGS,
};

/** The option that changes what a notice is about. The notice itself is the same on every surface. */
function optionFor(d: Diagnostic, to: Format): string | undefined {
  if (d.code === DiagnosticCode.IMAGE_REMOTE_SKIPPED) return "Add --allow-remote-images to download pictures from the web.";
  if (d.code === DiagnosticCode.DOCX_COMMENT_OMITTED && to === "md") return "Add --keep-comments to write the comments into the Markdown.";
  if (d.code === DiagnosticCode.LLM_DISABLED_AMBIGUITY_STANDS) return "Add --explain to see how each level was chosen.";
  if (/tracked changes/i.test(d.message) && (to === "md" || to === "docx")) return "Add --revisions all to show tracked changes.";
  return undefined;
}

/** Something a person should look at, as opposed to a record of ordinary work. */
const notable = (d: Diagnostic, to: Format): boolean =>
  d.lossy || d.degraded === true || d.severity !== "info" || optionFor(d, to) !== undefined;

export function describeConversion(
  input: string,
  output: string,
  result: ConvertResult,
  pictures: readonly string[],
  { to, verbose }: { to: Format; verbose: boolean },
): string {
  const lines = [`Converted ${printable(input)} to ${printable(output)}: ${contents(result)}.`];
  if (pictures.length > 0) {
    const folder = pictures[0]!.slice(0, pictures[0]!.lastIndexOf("/"));
    lines.push(`Wrote ${plural(pictures.length, "picture")} to ${folder || "the same folder"}.`);
  }

  const shown = result.diagnostics.filter((d) => verbose || notable(d, to));
  const groups = new Map<readonly [string, string], Diagnostic[]>();
  for (const d of shown) {
    const kind = KINDS[d.code] ?? OTHER;
    groups.set(kind, [...(groups.get(kind) ?? []), d]);
  }
  let hidden = false;
  if (shown.length > 0) lines.push(verbose ? "Everything that was noted:" : "Worth checking:");
  // "Other" last: it says the least.
  for (const [kind, items] of [...groups].sort(([a], [b]) => Number(a === OTHER) - Number(b === OTHER))) {
    lines.push(`  ${plural(items.length, ...kind)}`);
    const messages = [...new Set(items.map((d) => (verbose ? `${d.message} [${d.code}]` : d.message)))];
    const visible = verbose ? messages : messages.slice(0, EXAMPLES);
    for (const message of visible) lines.push(`    - ${printable(message)}`);
    if (visible.length < messages.length) {
      hidden = true;
      lines.push(`    - and ${messages.length - visible.length} more`);
    }
    for (const option of new Set(items.map((d) => optionFor(d, to)))) if (option !== undefined) lines.push(`    ${option}`);
  }
  if (hidden) lines.push("Add --verbose to see all of them.");
  return lines.join("\n");
}
