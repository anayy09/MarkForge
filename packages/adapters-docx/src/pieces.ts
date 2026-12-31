/**
 * The inline content of a paragraph before it becomes a tree.
 *
 * Word formats runs, not spans: "bold **italic** bold" is three runs that each say bold.
 * Building the tree run by run gives three `strong` nodes whose edges fall wherever Word
 * happened to split, so the runs are first listed flat with the marks each one carries, and
 * the tree is then built from the longest stretches down.
 */
import type { AnyNode, StyleEvidence } from "@markforge/ir";

/** What each mark becomes, outermost first when two cover the same stretch. */
const MARK_NODES: Record<string, { type: string }> = {
  strong: { type: "strong" },
  emphasis: { type: "emphasis" },
  // Written `highlight:yellow`, so that two colours are two marks.
  highlight: { type: "highlight" },
  underline: { type: "underline" },
  delete: { type: "delete" },
  smallCaps: { type: "smallCaps" },
  subscript: { type: "subscript" },
  superscript: { type: "superscript" },
};
const MARK_ORDER = Object.keys(MARK_NODES);

export type Piece =
  | {
      kind: "text";
      value: string;
      marks: string[];
      /** Set in a typewriter face or a code style, so it is code wherever text around it is not. */
      code: boolean;
      /** In a style for code within a sentence. A paragraph of only this is still a sentence. */
      inlineCode?: true;
      font: NonNullable<StyleEvidence["font"]>;
      /** The run said something itself, as opposed to inheriting everything. */
      direct: boolean;
    }
  | { kind: "break"; marks: string[] }
  | { kind: "node"; node: AnyNode }
  /** A link, a tracked change or a comment around other content. */
  | { kind: "group"; node: AnyNode; children: Piece[]; marks: string[] }
  /**
   * Something that cannot sit in a sentence. `split` ends the paragraph where it stands, as a
   * page break does; `after` follows the paragraph, as a floating picture does.
   */
  | { kind: "block"; nodes: AnyNode[]; place: "split" | "after" };

export const isBlank = (p: Piece): boolean =>
  p.kind === "break" || (p.kind === "text" && p.value.trim() === "");

/** Every text piece, including those inside links and comments but not inside deletions. */
export function textPieces(pieces: Piece[]): Extract<Piece, { kind: "text" }>[] {
  const out: Extract<Piece, { kind: "text" }>[] = [];
  for (const p of pieces) {
    if (p.kind === "text") out.push(p);
    else if (p.kind === "group" && p.node.type !== "deletion") out.push(...textPieces(p.children));
  }
  return out;
}

/** The characters as typed: tabs, runs of spaces and line breaks included. */
export function verbatim(pieces: Piece[]): string {
  return pieces
    .map((p) => {
      if (p.kind === "text") return p.value;
      if (p.kind === "break") return "\n";
      return p.kind === "group" && p.node.type !== "deletion" ? verbatim(p.children) : "";
    })
    .join("");
}

/** Removes a mark that covers every visible character: a bold heading is not emphasis. */
export function dropWholeMarks(pieces: Piece[], marks: readonly string[]): void {
  const visible = textPieces(pieces).filter((p) => p.value.trim() !== "");
  if (visible.length === 0) return;
  for (const mark of marks) {
    if (!visible.every((p) => p.marks.includes(mark))) continue;
    const strip = (list: Piece[]): void => {
      for (const p of list) {
        if ("marks" in p) p.marks = p.marks.filter((m) => m !== mark);
        if (p.kind === "group") strip(p.children);
      }
    };
    strip(pieces);
  }
}

export interface BuildOptions {
  /** Called with each new text node, so its formatting can be kept as evidence. */
  onText?: (node: AnyNode, piece: Extract<Piece, { kind: "text" }>) => void;
}

/** Turns pieces into phrasing nodes. `block` pieces must have been taken out first. */
export function buildInline(pieces: Piece[], options: BuildOptions = {}): AnyNode[] {
  liftGroupMarks(pieces);
  bridgeGaps(pieces);
  return build(pieces, new Set(), options);
}

function build(pieces: Piece[], done: ReadonlySet<string>, options: BuildOptions): AnyNode[] {
  const out: AnyNode[] = [];
  let i = 0;
  while (i < pieces.length) {
    let best: string | undefined;
    let end = i + 1;
    for (const mark of openMarks(pieces[i]!, done)) {
      let j = i + 1;
      while (j < pieces.length && openMarks(pieces[j]!, done).includes(mark)) j += 1;
      if (best === undefined || j > end) {
        best = mark;
        end = j;
      }
    }
    if (best === undefined) {
      emit(out, pieces[i]!, options);
      i += 1;
      continue;
    }
    const children = build(pieces.slice(i, end), new Set([...done, best]), options);
    out.push(markNode(best, children));
    i = end;
  }
  return out;
}

/** Marks still to be opened for this piece, in nesting order. */
function openMarks(p: Piece, done: ReadonlySet<string>): string[] {
  if (!("marks" in p)) return [];
  return p.marks
    .filter((m) => !done.has(m))
    .sort((a, b) => MARK_ORDER.indexOf(a.split(":")[0]!) - MARK_ORDER.indexOf(b.split(":")[0]!));
}

function markNode(mark: string, children: AnyNode[]): AnyNode {
  const [name, color] = mark.split(":") as [string, string?];
  return { ...MARK_NODES[name]!, ...(color !== undefined ? { color } : {}), children };
}

function emit(out: AnyNode[], p: Piece, options: BuildOptions): void {
  const previous = out[out.length - 1];
  switch (p.kind) {
    case "text": {
      const type = p.code ? "inlineCode" : "text";
      if (previous?.type === type) {
        previous["value"] = String(previous["value"]) + p.value;
        return;
      }
      const node: AnyNode = { type, value: p.value };
      options.onText?.(node, p);
      out.push(node);
      return;
    }
    case "break":
      out.push({ type: "break" });
      return;
    case "node":
      out.push(p.node);
      return;
    case "group": {
      const children = buildInline(p.children, options);
      // Word splits one link into several when part of it is reformatted.
      if (previous?.type === "link" && p.node.type === "link" && previous["url"] === p.node["url"] && previous["title"] === p.node["title"]) {
        previous.children = [...(previous.children ?? []), ...children];
        return;
      }
      p.node.children = children;
      out.push(p.node);
      return;
    }
    case "block":
      throw new Error("adapters-docx: a block reached the inline builder. This is a bug in the paragraph splitter.");
  }
}

/** A mark shared by a whole link belongs around the link, where it can join its neighbours. */
function liftGroupMarks(pieces: Piece[]): void {
  for (const p of pieces) {
    if (p.kind !== "group") continue;
    liftGroupMarks(p.children);
    if (p.node.type !== "link") continue;
    const inner = p.children.filter((c) => !isBlank(c));
    const shared = inner.length === 0 ? [] : marksOf(inner[0]!).filter((m) => inner.every((c) => marksOf(c).includes(m)));
    if (shared.length === 0) continue;
    p.marks = [...new Set([...p.marks, ...shared])];
    for (const c of p.children) if ("marks" in c) c.marks = c.marks.filter((m) => !shared.includes(m));
  }
}

const marksOf = (p: Piece): string[] => ("marks" in p ? p.marks : []);

/**
 * Lets bold and italic run across a space between two words that both have them. Word often
 * leaves the space plain, which nobody can see and which would otherwise give `**a** **b**`.
 */
function bridgeGaps(pieces: Piece[]): void {
  for (const mark of ["strong", "emphasis"]) {
    let last = -1;
    for (let i = 0; i < pieces.length; i += 1) {
      const p = pieces[i]!;
      if (isBlank(p) && !marksOf(p).includes(mark)) continue;
      if (!marksOf(p).includes(mark)) {
        last = -1;
        continue;
      }
      if (last !== -1) for (let j = last + 1; j < i; j += 1) (pieces[j] as { marks: string[] }).marks.push(mark);
      last = i;
    }
  }
}
