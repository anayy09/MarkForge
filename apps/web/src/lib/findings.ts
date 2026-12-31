import type { Diagnostic, MarkForgeDocument } from "@markforge/ir";
import type { Finding } from "@/lib/engine-protocol";
import type { OutputFormat } from "@/lib/formats";

/** Turning what the engine recorded into what a person reads after a conversion. */

interface AnyNode {
  type: string;
  id?: string;
  value?: unknown;
  children?: AnyNode[];
}

const SEVERITY = { error: 0, warning: 1, info: 2 } as const;
const MAX_PLACES = 5;

/** Groups repeats of one message and says where each happened. */
export function findingsOf(document: MarkForgeDocument, diagnostics: readonly Diagnostic[]): Finding[] {
  const nodes = new Map<string, AnyNode>();
  const wanted = new Set(diagnostics.flatMap((d) => (d.nodeId ? [d.nodeId as string] : [])));
  if (wanted.size > 0) {
    walk(document.body as unknown as AnyNode, (n) => {
      if (n.id && wanted.has(n.id)) nodes.set(n.id, n);
    });
  }

  const groups = new Map<string, Finding>();
  for (const d of diagnostics) {
    const key = `${d.code}\n${d.message}`;
    let group = groups.get(key);
    if (!group) {
      group = {
        code: d.code, severity: d.severity, lossy: d.lossy, degraded: d.degraded === true,
        message: d.message, places: [], count: 0,
      };
      groups.set(key, group);
    }
    group.count += 1;
    const place = placeOf(document, d, d.nodeId ? nodes.get(d.nodeId as string) : undefined);
    if (place && group.places.length < MAX_PLACES && !group.places.includes(place)) {
      group.places.push(place);
    }
  }

  return [...groups.values()].sort(
    (a, b) =>
      Number(isChange(b)) - Number(isChange(a)) ||
      SEVERITY[a.severity] - SEVERITY[b.severity] ||
      a.code.localeCompare(b.code),
  );
}

/** Something in the result is missing or different, as opposed to a remark. */
export const isChange = (f: Pick<Finding, "lossy" | "severity" | "degraded">): boolean =>
  f.lossy || f.degraded || f.severity === "error";

/** The option on this page that changes what a notice is about. The notice names none, because every surface shows it. */
export function optionFor(f: Pick<Finding, "code" | "message">, to: OutputFormat): string | undefined {
  if (f.code === "MF-DOCX-0083" && to === "md") return 'To include them, switch on "Keep reviewer comments" under More options.';
  if (/tracked changes/i.test(f.message) && (to === "md" || to === "docx")) return 'To see them, change "Tracked changes" under More options.';
  return undefined;
}

function placeOf(document: MarkForgeDocument, d: Diagnostic, node: AnyNode | undefined): string | undefined {
  const provenance = document.provenance as unknown as
    | Record<string, { locator?: Diagnostic["locator"] }>
    | undefined;
  const locator = d.locator ?? (d.nodeId ? provenance?.[d.nodeId as string]?.locator : undefined);
  switch (locator?.kind) {
    case "markdown":
      return `line ${locator.line}`;
    case "page":
      return `page ${locator.pageNumber}`;
    case "slide":
      return `slide ${locator.slideNumber}`;
    case "cell":
      return `${locator.sheet} ${locator.ref}`;
  }
  // A Word file has no line numbers, so the words themselves are the only address a person
  // can search for.
  const text = node ? textOf(node).replace(/\s+/g, " ").trim() : "";
  return text ? `near "${text.length > 48 ? `${text.slice(0, 45)}...` : text}"` : undefined;
}

function textOf(node: AnyNode): string {
  if (typeof node.value === "string") return node.value;
  let out = "";
  for (const c of node.children ?? []) {
    out += textOf(c);
    if (out.length > 200) break;
  }
  return out;
}

const COUNTED: [singular: string, plural: string, types: readonly string[]][] = [
  ["heading", "headings", ["heading"]],
  ["paragraph", "paragraphs", ["paragraph"]],
  ["list", "lists", ["list"]],
  ["table", "tables", ["table"]],
  ["picture", "pictures", ["image"]],
  ["equation", "equations", ["math", "inlineMath", "equationBlock"]],
  ["code block", "code blocks", ["code"]],
  ["footnote", "footnotes", ["footnoteDefinition"]],
];

export function countsOf(document: MarkForgeDocument): { label: string; count: number }[] {
  const byType = new Map<string, number>();
  walk(document.body as unknown as AnyNode, (n) => byType.set(n.type, (byType.get(n.type) ?? 0) + 1));
  return COUNTED.flatMap(([one, many, types]) => {
    const count = types.reduce((sum, t) => sum + (byType.get(t) ?? 0), 0);
    return count > 0 ? [{ label: count === 1 ? one : many, count }] : [];
  });
}

/** Iterative: a document can be nested deeper than the stack of a worker allows. */
function walk(root: AnyNode, visit: (n: AnyNode) => void): void {
  const stack = [root];
  for (let n = stack.pop(); n; n = stack.pop()) {
    visit(n);
    if (n.children) for (const c of n.children) stack.push(c);
  }
}
