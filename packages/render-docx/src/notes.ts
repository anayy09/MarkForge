/** Footnotes and endnotes: which there are, and the parts that hold them. */
import { DiagnosticCode, visit, SKIP, type AnyNode } from "@markforge/ir";
import { attr, childElements, encodeEntities, serializeElement, type XmlElement } from "@markforge/ooxml";
import { closeWithParagraph, paragraph, renderBlocks, serialize, type Flow } from "./blocks.js";
import { report, type Notes, type RenderContext } from "./context.js";
import { ROOT_NAMESPACES, fragment, type DocxPackage } from "./package-parts.js";

/** Finds the notes, and counts how often the text cites each, before anything is written. */
export function indexNotes(body: AnyNode, pkg: DocxPackage): Notes {
  const definitions = new Map<string, AnyNode>();
  const citations = new Map<string, number>();
  visit(body, (node) => {
    const id = typeof node["identifier"] === "string" ? node["identifier"] : "";
    if (node.type === "footnoteDefinition") {
      if (!definitions.has(id)) definitions.set(id, node);
      return SKIP;
    }
    if (node.type === "footnoteReference") citations.set(id, (citations.get(id) ?? 0) + 1);
    return undefined;
  });
  // A citation inside a note repeats a number the text already has, and needs its mark too.
  for (const definition of definitions.values()) {
    visit(definition, (node) => {
      const id = typeof node["identifier"] === "string" ? node["identifier"] : "";
      if (node.type === "footnoteReference" && citations.has(id)) citations.set(id, citations.get(id)! + 1);
      return undefined;
    });
  }
  // A template's separators have numbers of their own, and ours start after them.
  const firstFree = (kind: string): number =>
    Math.max(0, ...separators(pkg, kind).map((el) => Number(attr(el, "id")) || 0)) + 1;
  return {
    definitions, citations, cited: new Map(), mentioned: new Set(), open: [],
    firstId: { footnote: firstFree("footnote"), endnote: firstFree("endnote") },
  };
}

/** The rules drawn above the notes, which Word keeps among them. */
function separators(pkg: DocxPackage, kind: string): XmlElement[] {
  const path = pkg.partOfKind(`${kind}s`);
  const root = path === undefined ? undefined : pkg.xml(path);
  return (root ? childElements(root) : []).filter((el) => (attr(el, "type") ?? "normal") !== "normal");
}

/** Writes the notes that were cited, and says which were not. */
export function writeNotes(ctx: RenderContext): void {
  const inText = [...ctx.notes.cited.entries()];
  for (const kind of ["footnote", "endnote"] as const) {
    const part = `${kind}s`;
    const existingPath = ctx.pkg.partOfKind(part);
    const existing = existingPath === undefined ? undefined : ctx.pkg.xml(existingPath);
    const cited = inText.filter(([, note]) => note.kind === kind);
    if (cited.length === 0 && !existing) continue;

    const path = existingPath ?? `word/${part}.xml`;
    // The rule above the notes is the template's; its notes belong to the document it was.
    const rules = existing
      ? separators(ctx.pkg, kind)
      : fragment(
          `<w:${kind} w:type="separator" w:id="-1"><w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="240" w:lineRule="auto"/></w:pPr><w:r><w:separator/></w:r></w:p></w:${kind}>` +
          `<w:${kind} w:type="continuationSeparator" w:id="0"><w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="240" w:lineRule="auto"/></w:pPr><w:r><w:continuationSeparator/></w:r></w:p></w:${kind}>`,
        );
    ctx.rels = ctx.pkg.relationshipsOf(path);
    if (!rules.some((el) => / r:\w+=/.test(serializeElement(el)))) ctx.rels.remove(() => true);
    const flow: Flow = { left: 0, right: ctx.area.width, role: `${kind}Text`, confined: true };
    const notes = cited.map(([id, note]) => {
      ctx.notes.open.push(id);
      const blocks = renderBlocks(note.node.children ?? [], flow, ctx);
      ctx.notes.open.pop();
      if (blocks[0]?.kind !== "paragraph" || blocks[0].flow !== flow || blocks[0].numbering) blocks.unshift(paragraph(flow.role, "", flow, ctx));
      const first = blocks[0]!;
      const style = ctx.styles.id(`${kind}Reference`);
      const rPr = style === undefined ? '<w:vertAlign w:val="superscript"/>' : `<w:rStyle w:val="${encodeEntities(style)}"/>`;
      if (first.kind === "paragraph") first.runs = `<w:r><w:rPr>${rPr}</w:rPr><w:${kind}Ref/></w:r><w:r><w:t xml:space="preserve"> </w:t></w:r>${first.runs}`;
      closeWithParagraph(blocks, ctx);
      return `<w:${kind} w:id="${note.id}">${blocks.map((b) => serialize(b, ctx)).join("")}</w:${kind}>`;
    });
    if (existing) {
      existing.children = [...rules, ...fragment(notes.join(""))];
      for (const [k, v] of Object.entries(ROOT_NAMESPACES)) existing.attrs[k] ??= v;
      ctx.pkg.setPart(part, path, existing);
    } else {
      const holder = { name: `w:${part}`, local: part, attrs: { ...ROOT_NAMESPACES }, children: [...rules, ...fragment(notes.join(""))] };
      ctx.pkg.setPart(part, path, holder);
    }
  }

  for (const [id, definition] of ctx.notes.definitions) {
    if (ctx.notes.cited.has(id) || ctx.notes.mentioned.has(id)) continue;
    report(ctx, definition, DiagnosticCode.MD_FOOTNOTE_UNUSED, `The footnote "${id}" is never cited, so it is not in the Word file. Cite it with [^${id}] where it belongs, or delete it.`);
  }
}
