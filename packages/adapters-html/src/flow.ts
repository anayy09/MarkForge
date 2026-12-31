/**
 * Turning a stream of text and blocks into paragraphs.
 *
 * HTML lets blocks sit inside inline tags (`<b><h1>`, `<a><div>`) and spreads one sentence
 * over many of them, with white space that shows as a single space or not at all. So text is
 * collected as a flat run of pieces, each knowing the marks around it, and the nesting is
 * rebuilt when the paragraph ends. That is what makes the spaces right: whether a space shows
 * depends on its neighbour on the page, not on which tag it was typed in.
 */
import type { AnyNode } from "@markforge/ir";

/** A mark around text. Compared by identity, so neighbours sharing one object share one node. */
export interface Mark {
  type: string;
  attrs?: Record<string, unknown>;
}

interface Piece {
  node: AnyNode;
  marks: readonly Mark[];
}

const WS = "[ \\t\\r\\n\\f\\u00a0]";
const RUN = new RegExp(`${WS}+`, "g");

/** One no-break space is the author's. More than one, or one beside a space, is padding. */
export const collapse = (s: string): string => s.replace(RUN, (run) => (run === "\u00a0" ? run : " "));

const isSpace = (ch: string | undefined): boolean => ch === " " || ch === "\u00a0";

const valueOf = (p: Piece): string => p.node["value"] as string;
const isTextPiece = (p: Piece | undefined): p is Piece => p?.node.type === "text";

/** Applies the white space rules, and moves spaces out of marks: `<b>a </b>b` is **a** b. */
function tidy(run: Piece[]): Piece[] {
  const out: Piece[] = [];
  let afterSpace = true;
  for (const piece of run) {
    if (piece.node.type === "break") {
      trimEnd(out);
      out.push(piece);
      afterSpace = true;
      continue;
    }
    if (!isTextPiece(piece)) {
      out.push(piece);
      afterSpace = false;
      continue;
    }
    let value = collapse(valueOf(piece));
    if (afterSpace && isSpace(value[0])) value = value.slice(1);
    if (value === "") continue;
    out.push({ node: { type: "text", value }, marks: piece.marks });
    afterSpace = isSpace(value[value.length - 1]);
  }
  trimEnd(out);
  return out.flatMap((piece, i) => hoistSpaces(piece, out[i - 1], out[i + 1]));
}

function trimEnd(out: Piece[]): void {
  for (let last = out[out.length - 1]; isTextPiece(last); last = out[out.length - 1]) {
    const value = valueOf(last).replace(/[ \u00a0]+$/, "");
    if (value !== "") {
      last.node["value"] = value;
      return;
    }
    out.pop();
  }
}

function hoistSpaces(piece: Piece, before: Piece | undefined, after: Piece | undefined): Piece[] {
  if (!isTextPiece(piece) || piece.marks.length === 0) return [piece];
  let value = valueOf(piece);
  const space = (ch: string, other: Piece | undefined): Piece => ({ node: { type: "text", value: ch }, marks: shared(piece.marks, other?.marks ?? []) });
  const out: Piece[] = [];
  if (isSpace(value[0]) && shared(piece.marks, before?.marks ?? []).length < piece.marks.length) {
    out.push(space(value[0]!, before));
    value = value.slice(1);
  }
  const last = value[value.length - 1];
  const trailing = isSpace(last) && shared(piece.marks, after?.marks ?? []).length < piece.marks.length;
  if (trailing) value = value.slice(0, -1);
  if (value !== "") out.push({ node: { type: "text", value }, marks: piece.marks });
  if (trailing) out.push(space(last!, after));
  return out;
}

function shared(a: readonly Mark[], b: readonly Mark[]): readonly Mark[] {
  let n = 0;
  while (n < a.length && a[n] === b[n]) n++;
  return a.slice(0, n);
}

function nest(run: Piece[], level: number): AnyNode[] {
  const out: AnyNode[] = [];
  for (let i = 0; i < run.length; ) {
    const mark = run[i]!.marks[level];
    if (!mark) {
      out.push(run[i++]!.node);
      continue;
    }
    let end = i + 1;
    while (end < run.length && run[end]!.marks[level] === mark) end++;
    out.push({ type: mark.type, ...mark.attrs, children: nest(run.slice(i, end), level + 1) });
    i = end;
  }
  return out;
}

export class Flow {
  readonly blocks: AnyNode[] = [];
  private run: Piece[] = [];
  /** Lists being rebuilt from Word paragraphs, outermost first. Any other block ends them. */
  wordLists: { list: AnyNode; indent: number; next: number }[] = [];

  /** `inline` is for a heading, caption or term, which holds text only: a block ends in a space. */
  constructor(readonly inline = false) {}

  text(value: string, marks: readonly Mark[]): void {
    this.run.push({ node: { type: "text", value }, marks });
  }

  piece(node: AnyNode, marks: readonly Mark[]): void {
    this.run.push({ node, marks });
  }

  /** The edge of a block: what follows starts a new paragraph. */
  boundary(): void {
    if (!this.inline) this.flush();
    else if (this.run.length > 0) this.text(" ", []);
  }

  block(node: AnyNode): void {
    this.flush();
    this.wordLists = [];
    this.blocks.push(node);
  }

  append(nodes: AnyNode[]): void {
    this.flush();
    if (nodes.length > 0) this.wordLists = [];
    for (const n of nodes) this.blocks.push(n);
  }

  flush(): void {
    if (this.run.length === 0) return;
    const run = tidy(this.run);
    this.run = [];
    // A blank line typed as two line breaks is a paragraph break to everyone who sees it.
    let part: Piece[] = [];
    let breaks: Piece[] = [];
    const end = (): void => {
      if (part.length > 0) {
        this.wordLists = [];
        const only = part.length === 1 ? part[0]!.node : undefined;
        this.blocks.push(
          only?.type === "inlineMath" && only["display"] === true
            ? { type: "math", value: only["value"] }
            : { type: "paragraph", children: nest(part, 0) },
        );
      }
      part = [];
      breaks = [];
    };
    for (const piece of run) {
      if (piece.node.type === "break") {
        if (part.length > 0) breaks.push(piece);
        continue;
      }
      if (breaks.length > 1) end();
      part.push(...breaks, piece);
      breaks = [];
    }
    end();
  }

  /** The content as one line of text and marks. */
  phrasing(options: { breaks?: boolean } = {}): AnyNode[] {
    let run = this.run;
    if (options.breaks !== true) run = run.map((p) => (p.node.type === "break" ? { node: { type: "text", value: " " }, marks: [] } : p));
    const out = tidy(run);
    while (out[0]?.node.type === "break") out.shift();
    while (out[out.length - 1]?.node.type === "break") out.pop();
    return nest(out, 0);
  }
}
