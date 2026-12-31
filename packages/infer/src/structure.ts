/**
 * Structure other than headings: lists typed by hand, captions, definition lists, table
 * headers, and links that point inside the document.
 *
 * Each pass acts only on nodes that carry style evidence. Evidence means the source was a
 * laid-out document; a Markdown file has none, and there `1\. text` was escaped on purpose.
 */
import {
  DiagnosticBag,
  DiagnosticCode,
  createSlugger,
  textContent,
  visit,
  type AnyNode,
  type MarkForgeDocument,
  type StyleEvidence,
} from "@markforge/ir";

export interface PassResult {
  /** Number of nodes changed. */
  changed: number;
}

const evidenceOf = (doc: MarkForgeDocument, node: AnyNode): StyleEvidence | undefined =>
  typeof node.id === "string" ? doc.sidecar[node.id] : undefined;

/** Rewrites every child list, innermost first. */
function rewriteChildren(node: AnyNode, rewrite: (kids: AnyNode[], parent: AnyNode) => AnyNode[]): void {
  if (!Array.isArray(node.children)) return;
  for (const child of node.children) rewriteChildren(child, rewrite);
  node.children = rewrite(node.children, node);
}

// --- Lists typed by hand ----------------------------------------------------

type Marker =
  | { family: "bullet"; length: number }
  | { family: "task"; checked: boolean; length: number }
  /** One label can be read two ways: `i)` is the ninth letter or the numeral one. */
  | { family: "number"; readings: { style: string; value: number }[]; length: number };

function markerOf(text: string): Marker | undefined {
  const task = /^\s*([\u2610\u2611\u2612])\s*/.exec(text);
  if (task) return { family: "task", checked: task[1] !== "\u2610", length: task[0].length };
  const bullet = /^\s*[\u2022\u25e6\u25aa\u25ab\u2023\u2043\u25cf\u25cb\u25a0\u25a1\u00b7\u2013*-]\s+(?=\S)/.exec(text);
  if (bullet) return { family: "bullet", length: bullet[0].length };
  const number = /^\s*(\(?)(\d{1,3}|[ivxlcdm]{1,7}|[a-z])([.)])\s+(?=\S)/i.exec(text);
  if (!number) return undefined;
  const [all, open, label, close] = number as unknown as [string, string, string, string];
  const shape = `${open}${close}`;
  const readings: { style: string; value: number }[] = [];
  if (/^\d/.test(label)) readings.push({ style: `1${shape}`, value: Number(label) });
  else {
    const upper = label === label.toUpperCase();
    if (!upper && label !== label.toLowerCase()) return undefined;
    const roman = romanValue(label.toLowerCase());
    if (roman !== undefined) readings.push({ style: `${upper ? "I" : "i"}${shape}`, value: roman });
    if (label.length === 1) readings.push({ style: `${upper ? "A" : "a"}${shape}`, value: label.toLowerCase().charCodeAt(0) - 96 });
  }
  return readings.length === 0 ? undefined : { family: "number", readings, length: all.length };
}

function romanValue(s: string): number | undefined {
  if (!/^m{0,3}(cm|cd|d?c{0,3})(xc|xl|l?x{0,3})(ix|iv|v?i{0,3})$/.test(s)) return undefined;
  const value: Record<string, number> = { i: 1, v: 5, x: 10, l: 50, c: 100, d: 500, m: 1000 };
  return [...s].reduce((n, ch, i) => n + (value[ch]! < (value[s[i + 1] ?? ""] ?? 0) ? -value[ch]! : value[ch]!), 0);
}

/** The marker of `next` if it carries on the list `previous` is in, with what they agree on. */
function continues(previous: Marker, next: Marker): Marker | undefined {
  if (previous.family !== next.family) return undefined;
  if (previous.family !== "number" || next.family !== "number") return next;
  const readings = next.readings.filter((r) => previous.readings.some((p) => p.style === r.style && p.value + 1 === r.value));
  return readings.length > 0 ? { ...next, readings } : undefined;
}

/**
 * Turns runs of paragraphs that begin with a typed bullet or number into a list.
 *
 * Two in a row at least, and numbers must count up. One line on its own proves nothing: "2. of
 * the four sections were revised" is the end of a sentence.
 */
export function inferTypedLists(doc: MarkForgeDocument, diagnostics: DiagnosticBag): PassResult {
  let lists = 0;
  let items = 0;
  const relabelled: string[] = [];

  rewriteChildren(doc.body as unknown as AnyNode, (kids) => {
    const markers = kids.map((k) => (k.type === "paragraph" && evidenceOf(doc, k) ? markerOf(leadingText(k)) : undefined));
    const out: AnyNode[] = [];
    for (let i = 0; i < kids.length; ) {
      const first = markers[i];
      let last = first;
      let end = i + 1;
      while (last && end < kids.length && markers[end]) {
        const next = continues(last, markers[end]!);
        if (!next) break;
        last = next;
        end += 1;
      }
      if (!first || end - i < 2) {
        out.push(kids[i]!);
        i += 1;
        continue;
      }
      const list: AnyNode = { type: "list", ordered: first.family === "number", spread: false, children: [] };
      if (last!.family === "number") {
        const reading = last!.readings[0]!;
        list["start"] = reading.value - (end - i - 1);
        // `1.` and `1)` are Markdown's own. Any other label is one the text may refer to.
        if (!/^1[.)]$/.test(reading.style)) relabelled.push(leadingText(kids[i]!).trim().split(/\s/)[0]!);
      }
      for (let k = i; k < end; k += 1) {
        const marker = markers[k]!;
        dropLeading(kids[k]!, marker.length);
        const item: AnyNode = { type: "listItem", spread: false, children: [kids[k]!] };
        if (marker.family === "task") item["checked"] = marker.checked;
        (list.children as AnyNode[]).push(item);
      }
      out.push(list);
      lists += 1;
      items += end - i;
      i = end;
    }
    return out;
  });

  if (lists > 0) {
    diagnostics.info(
      DiagnosticCode.INFER_LIST_KIND_FROM_NUMBERING,
      `${lists === 1 ? "A list" : `${lists} lists`} with typed bullets or numbers became ${lists === 1 ? "a real list" : "real lists"} (${items} items).`,
    );
  }
  if (relabelled.length > 0) {
    const shown = [...new Set(relabelled)].slice(0, 3).map((l) => `"${l}"`).join(", ");
    diagnostics.degraded(
      DiagnosticCode.DOCX_NUMBERING_AS_LIST,
      "paragraph",
      `Items labelled by hand (starting at ${shown}) are now numbered 1, 2, 3, because Markdown has no other numbering. Check any text that refers to an item by its label.`,
    );
  }
  return { changed: items };
}

/** Marks and review wrappers, which text can start inside of. */
const SEE_THROUGH = new Set(["paragraph", "strong", "emphasis", "underline", "highlight", "delete", "smallCaps", "insertion", "comment"]);

/**
 * The text a paragraph starts with. Whatever comes first that is not text (code, a link, an
 * equation) counts as one character: an item may well begin with it.
 */
function leadingText(paragraph: AnyNode): string {
  let out = "";
  const walk = (n: AnyNode): boolean => {
    if (n.type === "text") {
      out += String(n["value"]);
      return true;
    }
    if (SEE_THROUGH.has(n.type)) return (n.children ?? []).every(walk);
    out += "\ufffc";
    return false;
  };
  walk(paragraph);
  return out;
}

/** Removes the first `count` characters, across as many text nodes as they take up. */
function dropLeading(paragraph: AnyNode, count: number): void {
  let left = count;
  const walk = (n: AnyNode): void => {
    if (left <= 0) return;
    if (n.type !== "text" && !SEE_THROUGH.has(n.type)) return;
    if (n.type === "text") {
      const value = String(n["value"]);
      n["value"] = value.slice(left);
      left -= value.length;
      return;
    }
    for (const c of n.children ?? []) walk(c);
    // A marker in bold leaves an empty mark behind.
    n.children = (n.children ?? []).filter((c) => !(c.type === "text" ? c["value"] === "" : c.type !== "comment" && SEE_THROUGH.has(c.type) && c.children?.length === 0));
  };
  walk(paragraph);
  const first = paragraph.children?.[0];
  if (first?.type === "text") first["value"] = String(first["value"]).trimStart();
}

// --- Captions and definition lists ------------------------------------------

const styleOf = (doc: MarkForgeDocument, node: AnyNode): string =>
  node.type === "paragraph" ? (evidenceOf(doc, node)?.sourceStyleName ?? "").toLowerCase().replace(/[\s_-]+/g, "") : "";

/** How a caption for a table begins, in the languages Word's caption dialog is most used in. */
const TABLE_WORD = /^\s*(table|tabelle|tableau|tabla|tabela|tabella|tabel|tabell|taulukko|таблица|表)/i;

/**
 * Reads the caption and definition styles, and binds each caption to what it describes.
 *
 * Word has no element for either. Captions of pictures usually come after and captions of
 * tables before, so the caption's own first word decides when there is one of each.
 */
export function inferCaptionsAndDefinitions(doc: MarkForgeDocument): PassResult {
  let changed = 0;

  rewriteChildren(doc.body as unknown as AnyNode, (kids, parent) => {
    if (parent.type === "figure") return kids;
    const out: AnyNode[] = [];
    for (const child of kids) {
      const style = styleOf(doc, child);
      if (style === "definitionterm" || style === "definition") {
        const type = style === "definition" ? "descriptionDetails" : "descriptionTerm";
        const node: AnyNode = { type, children: type === "descriptionTerm" ? child.children ?? [] : [child] };
        const list = out[out.length - 1];
        if (list?.type === "descriptionList") (list.children as AnyNode[]).push(node);
        else out.push({ type: "descriptionList", children: [node] });
        changed += 1;
        continue;
      }
      if (style === "caption" || style === "tablecaption" || style === "imagecaption") {
        const forTable = style === "tablecaption" || (style === "caption" && TABLE_WORD.test(textContent(child)));
        const caption: AnyNode = { type: "caption", for: forTable ? "table" : "figure", children: child.children ?? [] };
        carryId(caption, child);
        changed += 1;
        const previous = out[out.length - 1];
        if (previous && canCarry(previous, forTable) && !nextIs(kids, child, forTable ? "table" : undefined)) {
          out[out.length - 1] = { type: "figure", children: [previous, caption] };
        } else out.push(caption);
        continue;
      }
      const above = out[out.length - 1];
      if (above?.type === "caption" && canCarry(child, above["for"] === "table")) {
        out[out.length - 1] = { type: "figure", children: [above, child] };
        continue;
      }
      out.push(child);
    }
    return out;
  });
  return { changed };
}

function carryId(to: AnyNode, from: AnyNode): void {
  if (typeof from.id === "string") to.id = from.id;
}

const canCarry = (node: AnyNode, forTable: boolean): boolean =>
  forTable ? node.type === "table" : node.type === "paragraph" && isPicture(node);

/** A table caption between two tables belongs to the one below. */
function nextIs(kids: AnyNode[], child: AnyNode, type: string | undefined): boolean {
  return type !== undefined && kids[kids.indexOf(child) + 1]?.type === type;
}

function isPicture(node: AnyNode): boolean {
  const kids = (node.children ?? []).filter((c) => !(c.type === "text" && String(c["value"]).trim() === ""));
  return kids.length > 0 && kids.every((c) => c.type === "image" || (c.type === "link" && isPicture(c)));
}

// --- Table headers ----------------------------------------------------------

/**
 * Treats the first row of a table as its header when it reads like one.
 *
 * Word marks a header row only when the author asked for it to repeat on every page, which
 * few do. Markdown has no table without a header, so the alternative is an empty one.
 */
export function inferTableHeaders(doc: MarkForgeDocument): PassResult {
  let changed = 0;
  visit(doc.body as unknown as AnyNode, (table) => {
    if (table.type !== "table" || !evidenceOf(doc, table)) return;
    const rows = table.children ?? [];
    const cells = rows[0]?.children ?? [];
    if (table["headerRowCount"] === undefined && rows.length > 1 && cells.length > 1 && readsAsHeader(cells)) {
      table["headerRowCount"] = 1;
      for (const cell of cells) cell["isHeader"] = true;
      changed += 1;
    }
    if (table["headerRowCount"] === undefined) return;
    // Bold on every header cell is how the header was drawn. Kept, it would be bold twice.
    const filled = cells.filter((c) => textContent(c).trim() !== "");
    if (filled.length > 0 && filled.every((c) => c.children?.length === 1 && c.children[0]!.type === "strong")) {
      for (const cell of filled) cell.children = cell.children![0]!.children ?? [];
      changed += 1;
    }
  });
  return { changed };
}

function readsAsHeader(cells: AnyNode[]): boolean {
  return cells.every((cell, i) => {
    if (Number(cell["rowSpan"] ?? 1) > 1) return false;
    const text = textContent(cell).trim();
    // The corner above a column of row names is often left blank.
    if (text === "") return i === 0;
    const inline = (cell.children ?? []).every((c) => !["list", "table", "code", "paragraph"].includes(c.type));
    return inline && text.length <= 60 && /\p{L}/u.test(text);
  });
}

// --- Links inside the document ----------------------------------------------

/**
 * Settles every `crossReference` whose target is known.
 *
 * Run last, when all headings are found. A target that is a heading becomes a link to it;
 * nothing else in a Markdown or HTML file can be linked to, so the rest become plain words.
 */
export function resolveCrossReferences(doc: MarkForgeDocument, diagnostics: DiagnosticBag): PassResult {
  const root = doc.body as unknown as AnyNode;
  const slugs = new Map<string, string>();
  const references: AnyNode[] = [];
  const slug = createSlugger();
  visit(root, (n) => {
    if (n.type === "heading") {
      const s = slug(textContent(n));
      if (typeof n.id === "string") slugs.set(n.id, s);
    } else if (n.type === "crossReference" && typeof n["targetId"] === "string") references.push(n);
  });

  let plain = 0;
  for (const node of references) {
    const target = slugs.get(node["targetId"] as string);
    const label = String(node["label"] ?? "");
    for (const key of ["targetId", "targetKey", "kind", "label"]) delete node[key];
    if (target !== undefined) {
      Object.assign(node, { type: "link", url: `#${target}`, children: [{ type: "text", value: label }] });
    } else {
      Object.assign(node, { type: "text", value: label });
      plain += 1;
    }
  }
  if (plain > 0) {
    diagnostics.degraded(
      DiagnosticCode.DOCX_FIELD_AS_TEXT,
      "w:hyperlink",
      `${plain === 1 ? "A reference" : `${plain} references`} to a figure, table or paragraph elsewhere in the document ${plain === 1 ? "is" : "are"} now plain text. ` +
        `Only headings can be linked to.`,
    );
  }
  return { changed: references.length };
}

/** The address each heading has now: the `#fragment` a viewer will make from its text. */
export function headingAddresses(doc: MarkForgeDocument): Map<AnyNode, string> {
  const out = new Map<AnyNode, string>();
  const slug = createSlugger();
  visit(doc.body as unknown as AnyNode, (n) => {
    if (n.type === "heading") out.set(n, slug(textContent(n)));
  });
  return out;
}

/**
 * Points links at the headings they pointed at before.
 *
 * Two headings called Overview are `#overview` and `#overview-1`, in order. A paragraph above
 * them that turns out to be a third moves both along, and a link left alone would open the
 * wrong one.
 */
export function followHeadings(doc: MarkForgeDocument, before: ReadonlyMap<AnyNode, string>): PassResult {
  const after = headingAddresses(doc);
  const moved = new Map<string, string | undefined>();
  for (const [node, address] of before) if (after.get(node) !== address) moved.set(`#${address}`, after.get(node));
  let changed = 0;
  if (moved.size === 0) return { changed };
  visit(doc.body as unknown as AnyNode, (n) => {
    if (n.type !== "link" || !moved.has(String(n["url"]))) return;
    const address = moved.get(String(n["url"]));
    if (address === undefined) return;
    n["url"] = `#${address}`;
    changed += 1;
  });
  return { changed };
}
