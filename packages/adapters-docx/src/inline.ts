/** Everything between `<w:p>` and `</w:p>`, as pieces in reading order. */
import { DiagnosticCode, type AnyNode } from "@markforge/ir";
import { attr, childElements, childNamed, descendantsNamed, textOf, type XmlElement } from "@markforge/ooxml";
import { chosenBranch } from "./drawing.js";
import { mathNode } from "./equations.js";
import { fieldKind, type OpenField } from "./fields.js";
import { textPieces, verbatim, type Piece } from "./pieces.js";
import { checkboxState, commentNode, runPieces, type RunContext } from "./runs.js";
import type { ParseState } from "./state.js";

/** Elements that mark a position or describe the paragraph. None of them is content. */
const NOT_CONTENT = new Set([
  "pPr", "rPr", "sdtPr", "sdtEndPr", "smartTagPr", "customXmlPr", "proofErr", "permStart", "permEnd",
  "lastRenderedPageBreak",
  "moveFromRangeStart", "moveFromRangeEnd", "moveToRangeStart", "moveToRangeEnd",
  "customXmlInsRangeStart", "customXmlInsRangeEnd", "customXmlDelRangeStart", "customXmlDelRangeEnd",
  "customXmlMoveFromRangeStart", "customXmlMoveFromRangeEnd", "customXmlMoveToRangeStart", "customXmlMoveToRangeEnd",
]);

export interface ParagraphPieces {
  pieces: Piece[];
  /** Bookmarks that start in this paragraph. */
  bookmarks: string[];
  /** The paragraph sits inside a generated table of contents and holds nothing else. */
  generated: boolean;
}

export function paragraphPieces(p: XmlElement, base: Omit<RunContext, "inLink" | "deleted">): ParagraphPieces {
  const { state } = base;
  const pieces: Piece[] = [];
  const bookmarks: string[] = [];
  /** Open bookmark ids, to find the ones that surround a note reference. */
  const open = new Map<string, string>();
  let suppressedAny = suppressed(state);

  // A link that began in an earlier paragraph goes on in this one.
  for (const f of state.fields) {
    f.target = pieces;
    f.from = 0;
  }

  const add = (target: Piece[], found: Piece[]): void => {
    for (const piece of found) {
      if (piece.kind === "node" && piece.node.type === "footnoteReference") {
        for (const name of open.values()) state.noteBookmarks.set(name, String(piece.node["identifier"]));
      }
      target.push(piece);
    }
  };

  const run = (r: XmlElement, target: Piece[], ctx: RunContext): void => {
    const children = childElements(r);
    if (!children.some((c) => c.local === "fldChar" || c.local === "instrText")) {
      if (!suppressed(state)) add(target, runPieces(r, ctx));
      return;
    }
    const rPr = childNamed(r, "rPr");
    for (const child of children) {
      if (child.local === "instrText") {
        const field = state.fields.at(-1);
        if (field && !field.inResult) field.instruction += textOf(child);
      } else if (child.local === "fldChar") {
        fieldChar(child, target);
      } else if (child !== rPr && !suppressed(state)) {
        add(target, runPieces({ ...r, children: rPr ? [rPr, child] : [child] }, ctx));
      }
    }
  };

  const fieldChar = (el: XmlElement, target: Piece[]): void => {
    switch (attr(el, "fldCharType")) {
      case "begin": {
        const box = descendantsNamed(el, "checkBox")[0];
        if (box && !suppressed(state)) {
          const checked = checkboxState({ ...el, children: [{ ...box, local: "checkbox" }] }) === true;
          target.push(plain(checked ? "\u2612" : "\u2610"));
        }
        state.fields.push({ instruction: "", inResult: false, target, from: target.length });
        break;
      }
      case "separate": {
        const field = state.fields.at(-1);
        if (!field) break;
        startResult(field, target);
        break;
      }
      case "end": {
        const field = state.fields.at(-1);
        if (!field) break;
        if (!field.inResult) startResult(field, target);
        state.fields.pop();
        if (field.target === target) finishField(field, state);
        break;
      }
      default:
        break;
    }
  };

  const startResult = (field: OpenField, target: Piece[]): void => {
    field.inResult = true;
    field.target = target;
    field.from = target.length;
    state.fields.pop();
    if (!suppressed(state)) announceField(field, target, state);
    state.fields.push(field);
    if (suppressed(state)) suppressedAny = true;
  };

  const walk = (el: XmlElement, target: Piece[], ctx: RunContext): void => {
    const comments = new Map<string, number>();
    const closeComment = (id: string): void => {
      const from = comments.get(id);
      if (from === undefined) return;
      comments.delete(id);
      const node = commentNode(state, id);
      if (node) target.push({ kind: "group", node, children: target.splice(from), marks: [] });
    };

    for (const child of childElements(el)) {
      if (NOT_CONTENT.has(child.local)) continue;
      switch (child.local) {
        case "r":
          run(child, target, ctx);
          break;
        case "hyperlink": {
          if (suppressed(state)) {
            walk(child, target, ctx); // for the field characters inside it
            break;
          }
          const inner: Piece[] = [];
          walk(child, inner, { ...ctx, inLink: true });
          const rel = state.relationship(attr(child, "id"));
          target.push(...link(inner, rel?.target ?? "", attr(child, "anchor"), attr(child, "tooltip"), state));
          break;
        }
        case "ins":
        case "del": {
          const inner: Piece[] = [];
          walk(child, inner, { ...ctx, deleted: child.local === "del" });
          if (inner.length === 0) break;
          const node: AnyNode = { type: child.local === "ins" ? "insertion" : "deletion" };
          const author = attr(child, "author");
          const date = attr(child, "date");
          if (author) node["author"] = author;
          if (date) node["date"] = date;
          target.push({ kind: "group", node, children: inner, marks: [] });
          break;
        }
        // Word keeps moved text in both places until the change is accepted.
        case "moveFrom":
          reportMoved(state);
          break;
        case "commentRangeStart": {
          const id = attr(child, "id");
          if (id === undefined) break;
          state.anchoredComments.add(id);
          comments.set(id, target.length);
          break;
        }
        case "commentRangeEnd":
          closeComment(attr(child, "id") ?? "");
          break;
        case "bookmarkStart": {
          const name = attr(child, "name");
          if (name === undefined) break;
          bookmarks.push(name);
          open.set(attr(child, "id") ?? name, name);
          break;
        }
        // Left open, it would take in every later note of the paragraph as well.
        case "bookmarkEnd":
          open.delete(attr(child, "id") ?? "");
          break;
        case "sdt": {
          const properties = childNamed(child, "sdtPr");
          const checked = checkboxState(properties);
          if (checked !== undefined) {
            if (!suppressed(state)) target.push(plain(checked ? "\u2612" : "\u2610"));
            break;
          }
          if (properties && childNamed(properties, "showingPlcHdr")) {
            reportPlaceholder(state);
            break;
          }
          const content = childNamed(child, "sdtContent");
          if (content) walk(content, target, ctx);
          break;
        }
        case "fldSimple": {
          if (suppressed(state)) break;
          const field: OpenField = { instruction: attr(child, "instr") ?? "", inResult: true, target, from: target.length };
          announceField(field, target, state);
          field.from = target.length;
          state.fields.push(field);
          walk(child, target, ctx);
          state.fields.pop();
          finishField(field, state);
          break;
        }
        case "oMath":
        case "oMathPara":
          if (!suppressed(state)) target.push(mathNode(child, state, child.local === "oMathPara"));
          break;
        case "AlternateContent": {
          const branch = chosenBranch(child);
          if (branch) walk(branch, target, ctx);
          break;
        }
        case "ruby":
          add(target, runPieces({ ...child, name: "w:r", local: "r", attrs: {}, children: [child] }, ctx));
          break;
        // Wrappers that say something about their content without being content.
        case "smartTag":
        case "customXml":
        case "dir":
        case "bdo":
        case "moveTo":
          walk(child, target, ctx);
          break;
        default: {
          // Adapter rule A6: what is not understood is kept if it has words, and named either way.
          const words = textOf(child).trim() !== "";
          state.tally(DiagnosticCode.DOCX_UNKNOWN_ELEMENT, child.name, true, (n) =>
            `${n === 1 ? "A part" : `${n} parts`} of the text (${child.name}) ${n === 1 ? "is" : "are"} of a kind MarkForge does not know. ` +
            (words ? "The words were kept without their formatting." : "There were no words in it to keep."));
          if (!words) break;
          const before = target.length;
          walk(child, target, ctx);
          if (textPieces(target.slice(before)).length === 0) target.push(plain(textOf(child)));
          break;
        }
      }
    }

    // A range that ends in a later paragraph covers this paragraph up to its end.
    for (const id of [...comments.keys()].reverse()) closeComment(id);
  };

  walk(p, pieces, { ...base, inLink: false, deleted: false });
  for (const f of [...state.fields].reverse()) {
    if (f.inResult && f.target === pieces && fieldKind(f.instruction).type === "link") finishField(f, state);
  }
  return { pieces, bookmarks, generated: suppressedAny && pieces.length === 0 };
}

const plain = (value: string): Piece => ({ kind: "text", value, marks: [], code: false, font: {}, direct: false });

/** True while the current text is a field's instruction, or a list Word generated. */
function suppressed(state: ParseState): boolean {
  return state.fields.some((f) => {
    if (!f.inResult) return true;
    const { type } = fieldKind(f.instruction);
    return type === "contents" || type === "captionList";
  });
}

function announceField(field: OpenField, target: Piece[], state: ParseState): void {
  const kind = fieldKind(field.instruction);
  if (kind.type === "contents") {
    const node: AnyNode = { type: "tableOfContents" };
    if (kind.minLevel !== undefined) node["minLevel"] = kind.minLevel;
    if (kind.maxLevel !== undefined) node["maxLevel"] = kind.maxLevel;
    target.push({ kind: "block", nodes: [node], place: "split" });
  } else if (kind.type === "captionList") {
    state.tally(DiagnosticCode.DOCX_UNSUPPORTED_FIELD, "TOC", true, () =>
      "A generated list of figures or tables was left out, because its page numbers and links only work in Word.");
  } else if (kind.type === "snapshot") {
    state.tally(DiagnosticCode.DOCX_FIELD_AS_TEXT, "w:fldChar", true, () =>
      "Page numbers, dates or file names that Word fills in by itself were kept as they were when the file was last saved. They will not update.");
  }
}

/** Wraps a field's result in what the field stands for. */
function finishField(field: OpenField, state: ParseState): void {
  const kind = fieldKind(field.instruction);
  if (kind.type !== "link" && kind.type !== "reference" && kind.type !== "noteReference") return;
  const result = field.target.splice(field.from);
  if (result.length === 0) return;
  if (kind.type === "link") {
    field.target.push(...link(result, kind.url, kind.anchor, kind.title, state));
  } else if (kind.type === "reference") {
    field.target.push(...link(result, "", kind.bookmark, undefined, state));
  } else {
    const node: AnyNode = { type: "footnoteReference", identifier: "", label: "" };
    state.pendingTargets.push({ node, name: kind.bookmark, text: verbatim(result) });
    field.target.push({ kind: "node", node });
  }
}

/** A link around `children`. A target inside the document is settled once all of it is read. */
function link(children: Piece[], target: string, anchor: string | undefined, title: string | undefined, state: ParseState): Piece[] {
  if (children.length === 0) return [];
  // Links cannot nest, in Markdown or in HTML. Word allows it when a field sits in a hyperlink.
  if (children.some((c) => c.kind === "group" && c.node.type === "link")) return children;
  for (const c of textPieces(children)) c.marks = c.marks.filter((m) => m !== "underline");
  const outside = target !== "" && !target.startsWith("#");
  const name = anchor || (target.startsWith("#") ? target.slice(1) : "");
  if (!outside && name === "") return children;
  const node: AnyNode = {
    type: "link",
    url: outside && name !== "" && !target.includes("#") ? `${target}#${name}` : outside ? target : `#${name}`,
  };
  if (title !== undefined && title.trim() !== "") node["title"] = title;
  // Word's name for the start of the document, which every browser knows as `#top`.
  if (!outside && name === "_top") node["url"] = "#top";
  else if (!outside) state.pendingTargets.push({ node, name, text: verbatim(children) });
  return [{ kind: "group", node, children, marks: [] }];
}

export function reportMoved(state: ParseState): void {
  state.tally(DiagnosticCode.DOCX_UNKNOWN_ELEMENT, "w:moveFrom", false, () =>
    "Text that was moved with Track Changes on is shown only at its new place.");
}

export function reportPlaceholder(state: ParseState): void {
  state.tally(DiagnosticCode.DOCX_UNKNOWN_ELEMENT, "w:showingPlcHdr", false, (n) =>
    `${n === 1 ? "An empty form field was" : `${n} empty form fields were`} left out, along with the prompt Word shows in ${n === 1 ? "it" : "them"}.`);
}
