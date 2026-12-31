/**
 * Pictures, text boxes, charts and everything else Word draws.
 *
 * Modern files wrap a drawing in `mc:AlternateContent` with an old copy as the fallback. Only
 * one of the two is read, or every text box would appear twice.
 */
import { DiagnosticCode, type AnyNode } from "@markforge/ir";
import {
  attr,
  childElements,
  childNamed,
  childrenNamed,
  descendantsNamed,
  isElement,
  textOf,
  type XmlElement,
} from "@markforge/ooxml";
import type { Piece } from "./pieces.js";
import type { RunContext } from "./runs.js";

/** English Metric Units per CSS pixel: 914400 per inch over 96 per inch. */
const EMU_PER_PX = 9525;

/** `mc:Choice` when it holds something, otherwise the fallback written for older programs. */
export function chosenBranch(el: XmlElement): XmlElement | undefined {
  const choice = childrenNamed(el, "Choice").find((c) => childElements(c).length > 0);
  return choice ?? childNamed(el, "Fallback");
}

export function drawingPieces(el: XmlElement, ctx: RunContext): Piece[] {
  switch (el.local) {
    case "AlternateContent": {
      const branch = chosenBranch(el);
      return branch ? childElements(branch).flatMap((c) => drawingPieces(c, ctx)) : [];
    }
    case "drawing":
      return childElements(el).flatMap((frame) => framePieces(frame, ctx));
    case "pict":
      return legacyPieces(el, ctx);
    case "object":
      return objectPieces(el, ctx);
    default:
      return [];
  }
}

/** `wp:inline` sits in the text like a character; `wp:anchor` floats beside it. */
function framePieces(frame: XmlElement, ctx: RunContext): Piece[] {
  if (frame.local !== "inline" && frame.local !== "anchor") return [];
  const floating = frame.local === "anchor";
  const found = drawnThings(frame);
  const docPr = childNamed(frame, "docPr");
  const extent = childNamed(frame, "extent");
  const out: Piece[] = [];

  for (const thing of found) {
    if (thing.local === "pic") {
      // In a group each picture has its own size; alone, the frame's size is the one shown.
      const own = found.length > 1 ? descendantsNamed(thing, "ext").find((e) => attr(e, "cx") !== undefined) : extent;
      const image = picture(thing, own, docPr, ctx);
      if (!image) continue;
      if (!floating) out.push(image);
      else out.push({ kind: "block", nodes: [{ type: "paragraph", children: [builtImage(image)] }], place: "after" });
    } else if (thing.local === "txbxContent") {
      out.push(...textBox(thing, ctx));
    } else if (thing.local === "relIds") {
      out.push(...smartArt(thing, ctx));
    } else {
      ctx.state.tally(DiagnosticCode.DOCX_UNKNOWN_ELEMENT, "c:chart", true, (n) =>
        `${n === 1 ? "A chart" : `${n} charts`} could not be converted and ${n === 1 ? "was" : "were"} left out. ` +
        `To keep one, copy it in Word and paste it back as a picture.`);
    }
  }
  if (found.length === 0) shapeWithoutText(ctx);
  return out;
}

/** Pictures, text and charts in drawing order. Does not look inside a text box. */
function drawnThings(el: XmlElement): XmlElement[] {
  const out: XmlElement[] = [];
  const walk = (e: XmlElement): void => {
    for (const c of e.children) {
      if (!isElement(c)) continue;
      if (c.local === "AlternateContent") {
        const branch = chosenBranch(c);
        if (branch) walk(branch);
      } else if (c.local === "pic" || c.local === "relIds" || c.local === "chart") out.push(c);
      else if (c.local === "txbxContent") {
        if (textOf(c).trim() !== "" || descendantsNamed(c, "drawing").length > 0) out.push(c);
      } else walk(c);
    }
  };
  walk(el);
  return out;
}

function picture(
  pic: XmlElement,
  size: XmlElement | undefined,
  docPr: XmlElement | undefined,
  ctx: RunContext,
): Piece | undefined {
  const blip = descendantsNamed(pic, "blip")[0];
  const node: AnyNode = { type: "image" };
  const resourceId = blip ? ctx.state.resource(attr(blip, "embed")) : undefined;
  const linked = blip ? ctx.state.relationship(attr(blip, "link")) : undefined;
  if (resourceId !== undefined) node["resourceId"] = resourceId;
  else if (linked) node["url"] = linked.target;
  else {
    missingPicture(ctx);
    return undefined;
  }
  const own = descendantsNamed(pic, "cNvPr")[0];
  describe(node, attr(docPr ?? pic, "descr") || (own ? attr(own, "descr") : undefined), attr(docPr ?? pic, "title"));
  const px = (name: string): number => Math.round(Number.parseInt((size ? attr(size, name) : undefined) ?? "0", 10) / EMU_PER_PX);
  setSize(node, px("cx"), px("cy"));

  const click = [docPr, own].flatMap((e) => (e ? childrenNamed(e, "hlinkClick") : []))[0];
  const target = click ? ctx.state.relationship(attr(click, "id")) : undefined;
  if (target && !ctx.inLink) {
    return { kind: "group", node: { type: "link", url: target.target }, children: [{ kind: "node", node }], marks: [] };
  }
  return { kind: "node", node };
}

const builtImage = (p: Piece): AnyNode => {
  if (p.kind === "group") return { ...p.node, children: p.children.map(builtImage) };
  return p.kind === "node" ? p.node : { type: "text", value: "" };
};

/** Absent alt text stays absent: empty means "decorative", which nobody said. */
function describe(node: AnyNode, alt: string | undefined, title: string | undefined): void {
  const text = (alt || title || "")
    // Word appends this to descriptions it wrote itself.
    .replace(/\s*(Description automatically generated|AI-generated content may be incorrect\.?)\s*/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (text !== "") node["alt"] = text;
  if (alt && title && title !== alt) node["title"] = title.trim();
}

function setSize(node: AnyNode, width: number, height: number): void {
  if (width > 0 && height > 0) {
    node["widthPx"] = width;
    node["heightPx"] = height;
  }
}

function textBox(content: XmlElement, ctx: RunContext): Piece[] {
  const children = ctx.blocks(content);
  if (children.length === 0) return [];
  ctx.state.tally(DiagnosticCode.DOCX_TEXTBOX_FLATTENED, "w:txbxContent", false, (n) =>
    `The text of ${n === 1 ? "a text box or shape" : `${n} text boxes or shapes`} was placed after the paragraph it is attached to.`);
  return [{ kind: "block", nodes: [{ type: "textBox", anchor: "floating", children }], place: "after" }];
}

/** The words of a diagram. Their arrangement is a picture Word draws and nobody else can. */
function smartArt(relIds: XmlElement, ctx: RunContext): Piece[] {
  const data = ctx.state.relatedXml(attr(relIds, "dm"));
  const words = (data ? descendantsNamed(data, "pt") : [])
    .map((pt) => {
      const t = childNamed(pt, "t");
      return t ? descendantsNamed(t, "p").map(textOf).join(" ").replace(/\s+/g, " ").trim() : "";
    })
    .filter((t) => t !== "");
  ctx.state.tally(DiagnosticCode.DOCX_UNKNOWN_ELEMENT, "dgm:relIds", true, (n) =>
    `${n === 1 ? "A SmartArt diagram was" : `${n} SmartArt diagrams were`} turned into a list of the words in it. ` +
    `To keep the drawing, copy it in Word and paste it back as a picture.`);
  if (words.length === 0) return [];
  const items = words.map((value) => ({
    type: "listItem",
    spread: false,
    children: [{ type: "paragraph", children: [{ type: "text", value }] }],
  }));
  return [{ kind: "block", nodes: [{ type: "list", ordered: false, spread: false, children: items }], place: "after" }];
}

/** `w:pict`: how Word drew before 2007, and how it still writes its horizontal line. */
function legacyPieces(el: XmlElement, ctx: RunContext): Piece[] {
  const out: Piece[] = [];
  let found = false;
  const walk = (e: XmlElement): void => {
    for (const c of childElements(e)) {
      if (c.local === "shapetype") continue;
      if (/^(1|t|true)$/.test(attr(c, "hr") ?? "")) {
        found = true;
        out.push({ kind: "block", nodes: [{ type: "thematicBreak" }], place: "split" });
        continue;
      }
      if (c.local === "imagedata") {
        found = true;
        const image = legacyPicture(c, e, ctx);
        if (image) out.push(image);
      } else if (c.local === "txbxContent") {
        found = true;
        out.push(...textBox(c, ctx));
      } else if (c.local === "textpath" && (attr(c, "string") ?? "").trim() !== "") {
        found = true;
        const value = attr(c, "string")!.replace(/\s+/g, " ").trim();
        out.push({
          kind: "block",
          nodes: [{ type: "textBox", anchor: "floating", children: [{ type: "paragraph", children: [{ type: "text", value }] }] }],
          place: "after",
        });
        ctx.state.tally(DiagnosticCode.DOCX_LEGACY_DRAWING, "v:textpath", false, (n) =>
          `The words of ${n === 1 ? "a piece" : `${n} pieces`} of WordArt were kept as ordinary text.`);
      } else walk(c);
    }
  };
  walk(el);
  if (!found) shapeWithoutText(ctx);
  return out;
}

function legacyPicture(imagedata: XmlElement, shape: XmlElement, ctx: RunContext): Piece | undefined {
  const resourceId = ctx.state.resource(attr(imagedata, "id"));
  if (resourceId === undefined) {
    missingPicture(ctx);
    return undefined;
  }
  const node: AnyNode = { type: "image", resourceId };
  describe(node, attr(shape, "alt"), attr(imagedata, "title"));
  const style = attr(shape, "style") ?? "";
  const side = (name: string): number => {
    const m = new RegExp(`(?:^|;)\\s*${name}:\\s*([\\d.]+)(pt|in|px)`).exec(style);
    return m ? Math.round(Number(m[1]) * { pt: 4 / 3, in: 96, px: 1 }[m[2] as "pt" | "in" | "px"]) : 0;
  };
  setSize(node, side("width"), side("height"));
  return { kind: "node", node };
}

/** An embedded object: an old equation, a spreadsheet. Word stores a picture of it alongside. */
function objectPieces(el: XmlElement, ctx: RunContext): Piece[] {
  const program = attr(descendantsNamed(el, "OLEObject")[0] ?? el, "ProgID") ?? "";
  const equation = /^(equation|mathtype)/i.test(program);
  const image = descendantsNamed(el, "imagedata")[0];
  const shape = image ? childElements(el).find((c) => childElements(c).includes(image)) : undefined;
  const piece = image ? legacyPicture(image, shape ?? el, ctx) : undefined;
  const what = equation ? "an equation made with MathType or the old Equation Editor" : `an embedded object${program ? ` (${program})` : ""}`;
  if (piece?.kind === "node") {
    if (equation && piece.node["alt"] === undefined) piece.node["alt"] = "equation";
    ctx.state.tally(DiagnosticCode.DOCX_EMBEDDED_OBJECT, "w:object", true, (n) =>
      `${n === 1 ? `The file holds ${what}` : `${n} times the file holds ${what}`}; the picture of it was kept. ` +
      (equation ? "To get real equations, convert them in Word first (double-click, or MathType's Convert Equations)." : "Its contents were not read."), program);
    return [piece];
  }
  ctx.state.tally(DiagnosticCode.DOCX_EMBEDDED_OBJECT, "w:object", true, (n) =>
    `${n === 1 ? `The file holds ${what}` : `${n} times the file holds ${what}`}, with no picture of it, so it was left out.`, program);
  return [];
}

function shapeWithoutText(ctx: RunContext): void {
  ctx.state.tally(DiagnosticCode.DOCX_LEGACY_DRAWING, "w:drawing", true, (n) =>
    `${n === 1 ? "A drawn shape without text, such as a line or an arrow, was" : `${n} drawn shapes without text, such as lines or arrows, were`} left out.`);
}

function missingPicture(ctx: RunContext): void {
  ctx.state.tally(DiagnosticCode.IMAGE_NOT_LOADED, "image", true, (n) =>
    `${n === 1 ? "A picture is" : `${n} pictures are`} missing from the Word file itself and could not be kept.`);
}
