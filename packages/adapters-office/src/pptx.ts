/**
 * PPTX to IR.
 *
 * A slide is a set of boxes at coordinates, and most of what a box means is not in the slide:
 * whether its lines have bullets, and often where it stands, is stated in the layout or the
 * master the slide is based on. So both are followed.
 *
 * Reading order is the one inference: the title first, then rows of boxes from the top, each
 * row from the left.
 */
import { DiagnosticBag, DiagnosticCode, emptyDocument, tableCell as makeCell, type AnyNode, type MarkForgeDocument } from "@markforge/ir";
import { OpcPackage, attr, childElements, childNamed, childrenNamed, descendantsNamed, firstByPath, textOf, type XmlElement } from "@markforge/ooxml";
import { ADAPTER, MAX_CELLS, describeSource, externalLink, finish, phrasing, pictureOf, plural, relationships, reportComments, titleOf, type Rels, type TextRun } from "./office.js";

/** EMU per point. PowerPoint stores geometry in English Metric Units. */
const EMU_PER_POINT = 12700;

/**
 * Two boxes whose tops are within this many points stand in one row. About two lines of body
 * text: less, and the halves of a two column slide read as separate rows; more, and boxes that
 * are stacked read as one.
 */
const ROW_TOLERANCE_PT = 20;

export interface PptxParseOptions {
  path?: string;
  normalize?: boolean;
}

/** The text of a layout or master, and the boxes a slide's own boxes are based on. */
interface Base {
  placeholders: { type: string; idx: string | undefined; shape: XmlElement }[];
  /** `titleStyle`, `bodyStyle` and `otherStyle` of the master. */
  styles?: XmlElement | undefined;
}

interface Deck {
  pkg: OpcPackage;
  doc: MarkForgeDocument;
  diagnostics: DiagnosticBag;
  bases: Map<string, Base[]>;
  cells: number;
  furniture: boolean;
  comments: number;
  equations: number;
  clamped: boolean;
}

interface Slide {
  deck: Deck;
  rels: Rels;
  /** The layout, then the master. */
  bases: Base[];
  number: number;
}

export function parsePptx(
  bytes: Uint8Array,
  options: PptxParseOptions = {},
): { document: MarkForgeDocument; diagnostics: DiagnosticBag } {
  const diagnostics = new DiagnosticBag(ADAPTER);
  const pkg = OpcPackage.open(bytes);
  const doc = emptyDocument();
  const paths = slidePaths(pkg);
  if (paths.length === 0) {
    throw new Error(
      "adapters-office: no ppt/slides/*.xml. The file is a ZIP but not a PresentationML " +
        "document; a DOCX renamed to .pptx would look like this.",
    );
  }
  describeSource(doc, bytes, options.path ?? "presentation.pptx", "application/vnd.openxmlformats-officedocument.presentationml.presentation");

  const deck: Deck = { pkg, doc, diagnostics, bases: new Map(), cells: 0, furniture: false, comments: 0, equations: 0, clamped: false };
  const hidden: number[] = [];
  const slides: AnyNode[] = [];
  paths.forEach((path, index) => {
    const xml = pkg.xml(path);
    if (!xml) return;
    const number = index + 1;
    if (/^(?:0|false)$/.test(attr(xml, "show") ?? "")) { hidden.push(number); return; }
    const rels = relationships(pkg, path);
    const slide: Slide = { deck, rels, bases: basesOf(deck, rels.first("slideLayout")), number };
    const { title, content } = readShapes(firstByPath(xml, "cSld", "spTree"), slide);

    const children: AnyNode[] = [];
    if (title.length > 0) {
      // The first slide's centred title names the whole presentation.
      const depth = slides.length === 0 && isCentred(xml) ? 1 : 2;
      children.push({ type: "heading", depth, resolvedLevel: depth, children: title });
    } else if (slides.length > 0 && content.length > 0) {
      // Without a title nothing else would show that a new slide began.
      children.push({ type: "thematicBreak" });
    }
    children.push(...content);

    // Notes are often half of what the speaker had to say. They are found through the slide's own
    // relationships: the file numbers of slides and notes have nothing to do with each other.
    const notes = readNotes(rels.first("notesSlide"), slide);
    if (notes.length > 0) children.push({ type: "admonition", kind: "note", title: "Speaker notes", children: notes });
    if (rels.has("comments")) deck.comments++;

    slides.push({ type: "slide", slideNumber: number, children });
  });

  if (hidden.length > 0) {
    diagnostics.info(DiagnosticCode.OFFICE_HIDDEN_CONTENT_SKIPPED, `Left out ${plural(hidden.length, "slide")} hidden in PowerPoint (${hidden.slice(0, 10).join(", ")}${hidden.length > 10 ? ", ..." : ""}). Unhide it there and convert again to include it.`);
  }
  if (deck.furniture) diagnostics.info(DiagnosticCode.DOCX_FURNITURE_OMITTED, "Slide numbers, dates and footers were left out.");
  if (deck.equations > 0) {
    diagnostics.degraded(DiagnosticCode.DOCX_EQUATION_PARTIAL, "equation", `${plural(deck.equations, "equation")} became plain letters, because equations in PowerPoint cannot be converted yet. Check them against the slides.`);
  }
  if (deck.clamped) {
    diagnostics.degraded(DiagnosticCode.OFFICE_TABLE_CLAMPED, "table", `The tables have more than ${MAX_CELLS.toLocaleString("en-US")} cells together, so the rest was left out.`);
  }
  reportComments(deck.comments, diagnostics);

  const name = titleOf(pkg);
  if (name !== undefined) doc.metadata = { title: name };
  let at = 1;
  finish(doc, slides, diagnostics, options, (n) => {
    if (n.type === "slide") at = n["slideNumber"] as number;
    return { kind: "slide", slideNumber: at };
  });
  return { document: doc, diagnostics };
}

/** The slides in the order they are shown, which only `presentation.xml` knows. */
function slidePaths(pkg: OpcPackage): string[] {
  const presentation = pkg.xml("ppt/presentation.xml");
  const list = presentation && childNamed(presentation, "sldIdLst");
  if (list) {
    const rels = relationships(pkg, "ppt/presentation.xml");
    const paths = childrenNamed(list, "sldId").map((s) => rels.part(Object.entries(s.attrs).find(([name]) => name.endsWith(":id"))?.[1])).filter((p): p is string => p !== undefined);
    if (paths.length > 0) return paths;
  }
  const number = (path: string): number => Number(/(\d+)\.xml$/.exec(path)?.[1] ?? 0);
  return pkg.pathsUnder("ppt/slides/").filter((p) => /^ppt\/slides\/slide\d+\.xml$/.test(p)).sort((a, b) => number(a) - number(b));
}

// --- Layouts and masters ---------------------------------------------------------------------------

function basesOf(deck: Deck, layout: string | undefined): Base[] {
  if (layout === undefined) return [];
  const known = deck.bases.get(layout);
  if (known) return known;
  const read = (path: string | undefined): Base | undefined => {
    const xml = path === undefined ? undefined : deck.pkg.xml(path);
    if (!xml) return undefined;
    const placeholders = descendantsNamed(xml, "sp").flatMap((shape) => {
      const ph = placeholderOf(shape);
      return ph ? [{ ...ph, shape }] : [];
    });
    return { placeholders, styles: childNamed(xml, "txStyles") };
  };
  const bases = [read(layout), read(relationships(deck.pkg, layout).first("slideMaster"))].filter((b): b is Base => b !== undefined);
  deck.bases.set(layout, bases);
  return bases;
}

interface Placeholder { type: string; idx: string | undefined }

function placeholderOf(shape: XmlElement): Placeholder | undefined {
  for (const c of childElements(shape)) {
    if (!/^nv\w*Pr$/.test(c.local)) continue;
    const ph = firstByPath(c, "nvPr", "ph");
    // A placeholder that does not say what it holds takes anything, and lays it out as body text.
    if (ph) return { type: attr(ph, "type") ?? "obj", idx: attr(ph, "idx") };
  }
  return undefined;
}

const TITLES = new Set(["title", "ctrTitle"]);
const FURNITURE = new Set(["dt", "ftr", "sldNum", "hdr"]);

/** `ctrTitle` rests on `title` and the rest on `body`, as PowerPoint pairs them. */
const familyOf = (type: string): string => (TITLES.has(type) ? "title" : FURNITURE.has(type) ? type : "body");

/** The boxes this one inherits from, nearest first. */
function inherited(ph: Placeholder | undefined, slide: Slide): XmlElement[] {
  if (!ph) return [];
  return slide.bases.flatMap((base) => {
    const found =
      (ph.idx === undefined ? undefined : base.placeholders.find((p) => p.idx === ph.idx)) ??
      base.placeholders.find((p) => p.type === ph.type) ??
      base.placeholders.find((p) => familyOf(p.type) === familyOf(ph.type));
    return found ? [found.shape] : [];
  });
}

const isCentred = (slide: XmlElement): boolean => descendantsNamed(slide, "ph").some((p) => attr(p, "type") === "ctrTitle");

// --- Shapes ------------------------------------------------------------------------------------------

interface Placed {
  top: number;
  left: number;
  nodes: AnyNode[];
}

/** Title text, and everything else in reading order. */
function readShapes(tree: XmlElement | undefined, slide: Slide): { title: AnyNode[]; content: AnyNode[] } {
  let title: AnyNode[] = [];
  const placed: Placed[] = [];
  for (const shape of tree ? shapesIn(tree) : []) {
    const ph = placeholderOf(shape);
    if (ph && FURNITURE.has(ph.type)) {
      if (descendantsNamed(shape, "t").some((t) => textOf(t).trim() !== "")) slide.deck.furniture = true;
      continue;
    }
    if (ph && TITLES.has(ph.type) && title.length === 0) {
      const body = childNamed(shape, "txBody");
      const lines = body ? childrenNamed(body, "p").map((p) => runsOf(p, slide)) : [];
      // One heading, whatever line breaks the slide needed to fit it.
      const runs = lines.flatMap((line, i): TextRun[] => (i > 0 && line.length > 0 ? [{ text: " ", marks: [] }, ...line] : line));
      title = phrasing(runs.map((r) => ({ ...r, text: r.text.replace(/\n|_x000B_|\u000b/g, " "), marks: r.marks.filter((m) => m !== "strong") })));
      continue;
    }
    const nodes = readShape(shape, ph, slide);
    if (nodes.length > 0) placed.push({ ...positionOf(shape, ph, slide), nodes });
  }

  placed.sort((a, b) => a.top - b.top);
  const rows: Placed[][] = [];
  for (const p of placed) {
    const row = rows[rows.length - 1];
    if (row && p.top - row[0]!.top <= ROW_TOLERANCE_PT) row.push(p);
    else rows.push([p]);
  }
  return { title, content: rows.flatMap((row) => row.sort((a, b) => a.left - b.left).flatMap((p) => p.nodes)) };
}

/** The shapes of a slide or group. Newer kinds come with an older stand-in, and one of the two is read. */
function shapesIn(tree: XmlElement): XmlElement[] {
  return childElements(tree).flatMap((el): XmlElement[] => {
    if (el.local !== "AlternateContent") return [el];
    const choice = childNamed(el, "Choice");
    const fallback = childNamed(el, "Fallback");
    const known = choice && childElements(choice).some((c) => c.local === "sp" || c.local === "grpSp");
    return childElements((known ? choice : fallback ?? choice) ?? el);
  });
}

function readShape(shape: XmlElement, ph: Placeholder | undefined, slide: Slide): AnyNode[] {
  const { deck } = slide;
  switch (shape.local) {
    case "sp": {
      const body = childNamed(shape, "txBody");
      return body ? readText(body, slide, ph, inherited(ph, slide)) : [];
    }
    case "grpSp":
      // A group is one thing on the slide, so its parts stay together, in their own order.
      return readShapes(shape, slide).content;
    case "pic": {
      const image = pictureOf(shape, deck.pkg, slide.rels, deck.doc);
      return image ? [{ type: "paragraph", children: [image] }] : [];
    }
    case "graphicFrame": {
      const table = descendantsNamed(shape, "tbl")[0];
      if (table) return readTable(table, slide);
      const diagram = descendantsNamed(shape, "relIds")[0];
      if (diagram) {
        const list = readDiagram(slide.rels.part(attr(diagram, "dm")), slide);
        if (list) return [list];
      }
      // An embedded object comes with the picture PowerPoint shows for it.
      const picture = descendantsNamed(shape, "pic")[0];
      const image = picture && pictureOf(picture, deck.pkg, slide.rels, deck.doc);
      if (image) return [{ type: "paragraph", children: [image] }];
      deck.diagnostics.lost(DiagnosticCode.DOCX_EMBEDDED_OBJECT, "p:graphicFrame", `Slide ${slide.number} has a chart or other object that cannot be converted, so it was left out. Save it as a picture in PowerPoint to keep it.`);
      return [];
    }
    default:
      return [];
  }
}

function positionOf(shape: XmlElement, ph: Placeholder | undefined, slide: Slide): { top: number; left: number } {
  for (const s of [shape, ...inherited(ph, slide)]) {
    const frame = childNamed(s, "xfrm") ?? childElements(s).filter((c) => c.local === "spPr" || c.local === "grpSpPr").map((c) => childNamed(c, "xfrm"))[0];
    const off = frame && childNamed(frame, "off");
    if (off) return { top: Number(attr(off, "y") ?? 0) / EMU_PER_POINT, left: Number(attr(off, "x") ?? 0) / EMU_PER_POINT };
  }
  return { top: 0, left: 0 };
}

// --- Text ---------------------------------------------------------------------------------------------

type Bullet = { ordered: boolean; start?: number } | undefined;

/**
 * The mark in front of a paragraph. The paragraph may say, or its box, or the box it is based on
 * in the layout or master, or the master's text styles. The nearest one that says anything decides.
 */
function bulletOf(pPr: XmlElement | undefined, level: number, ph: Placeholder | undefined, chain: XmlElement[], slide: Slide): Bullet {
  const name = `lvl${level + 1}pPr`;
  const styles = slide.bases[slide.bases.length - 1]?.styles;
  const style = ph && styles ? childNamed(styles, TITLES.has(ph.type) ? "titleStyle" : "bodyStyle") : undefined;
  const sources = [pPr, ...chain.map((s) => firstByPath(s, "lstStyle", name) ?? firstByPath(s, "txBody", "lstStyle", name)), style && childNamed(style, name)];
  for (const el of sources) {
    if (!el) continue;
    if (childNamed(el, "buNone")) return undefined;
    const number = childNamed(el, "buAutoNum");
    if (number) {
      const start = Number(attr(number, "startAt") ?? 1);
      return start > 1 ? { ordered: true, start } : { ordered: true };
    }
    if (childNamed(el, "buChar") || childNamed(el, "buBlip")) return { ordered: false };
  }
  // Nothing anywhere: a body placeholder has bullets, a subtitle or a box someone drew has none.
  return ph !== undefined && ph.type !== "subTitle" && familyOf(ph.type) === "body" ? { ordered: false } : undefined;
}

function readText(body: XmlElement, slide: Slide, ph: Placeholder | undefined, chain: XmlElement[]): AnyNode[] {
  const out: AnyNode[] = [];
  let open: { level: number; list: AnyNode }[] = [];
  for (const p of childrenNamed(body, "p")) {
    const children = phrasing(runsOf(p, slide));
    // An empty line between bullets is spacing. It does not end the list.
    if (children.length === 0) continue;
    const pPr = childNamed(p, "pPr");
    const level = Math.min(8, Math.max(0, Number((pPr && attr(pPr, "lvl")) ?? 0) || 0));
    const bullet = bulletOf(pPr, level, ph, [body, ...chain], slide);
    const paragraph: AnyNode = { type: "paragraph", children };
    if (!bullet) {
      open = [];
      out.push(paragraph);
      continue;
    }
    const item: AnyNode = { type: "listItem", spread: false, children: [paragraph] };
    while (open.length > 0 && open[open.length - 1]!.level > level) open.pop();
    const top = open[open.length - 1];
    if (top?.level === level && top.list["ordered"] === bullet.ordered) {
      top.list.children!.push(item);
      continue;
    }
    if (top?.level === level) open.pop();
    const list: AnyNode = { type: "list", ordered: bullet.ordered, spread: false, children: [item] };
    if (bullet.start !== undefined) list["start"] = bullet.start;
    const parent = open[open.length - 1]?.list.children!.slice(-1)[0];
    if (parent) parent.children!.push(list);
    else out.push(list);
    open.push({ level, list });
  }
  return out;
}

function runsOf(p: XmlElement, slide: Slide): TextRun[] {
  const out: TextRun[] = [];
  const read = (parent: XmlElement): void => {
    for (const child of childElements(parent)) {
      if (child.local === "br") out.push({ text: "\n", marks: [] });
      else if (child.local === "r" || child.local === "fld") {
        const t = childNamed(child, "t");
        if (t) out.push({ text: textOf(t), ...formatOf(childNamed(child, "rPr"), slide) });
      } else if (child.local === "AlternateContent") {
        const choice = childNamed(child, "Choice") ?? childNamed(child, "Fallback");
        if (choice) read(choice);
      } else if (child.local === "m") {
        slide.deck.equations++;
        out.push({ text: descendantsNamed(child, "t").map(textOf).join(""), marks: [] });
      }
    }
  };
  read(p);
  return out;
}

/** DrawingML writes run formatting as attributes, where WordprocessingML uses elements. */
function formatOf(rPr: XmlElement | undefined, slide: Slide): { marks: string[]; url?: string | undefined } {
  if (!rPr) return { marks: [] };
  const on = (name: string): boolean => /^(?:1|true)$/.test(attr(rPr, name) ?? "");
  const underline = attr(rPr, "u") ?? "none";
  const strike = attr(rPr, "strike") ?? "noStrike";
  const baseline = Number.parseFloat(attr(rPr, "baseline") ?? "0");
  const click = childNamed(rPr, "hlinkClick");
  return {
    marks: [
      ...(on("b") ? ["strong"] : []),
      ...(on("i") ? ["emphasis"] : []),
      ...(strike !== "noStrike" ? ["delete"] : []),
      ...(underline !== "none" ? ["underline"] : []),
      ...(baseline > 0 ? ["superscript"] : baseline < 0 ? ["subscript"] : []),
    ],
    url: click && externalLink(slide.rels, attr(click, "id")),
  };
}

function readNotes(path: string | undefined, slide: Slide): AnyNode[] {
  const xml = path === undefined ? undefined : slide.deck.pkg.xml(path);
  const tree = xml && firstByPath(xml, "cSld", "spTree");
  if (!tree || path === undefined) return [];
  // The page also holds a picture of the slide, a number and a header. Only the text box is notes.
  const own: Slide = { ...slide, rels: relationships(slide.deck.pkg, path), bases: [] };
  return shapesIn(tree).flatMap((shape) => {
    const type = placeholderOf(shape)?.type;
    const body = type === "body" ? childNamed(shape, "txBody") : undefined;
    return body ? readText(body, own, undefined, []) : [];
  });
}

// --- Tables and diagrams ----------------------------------------------------------------------------------

function readTable(tbl: XmlElement, slide: Slide): AnyNode[] {
  const { deck } = slide;
  const properties = childNamed(tbl, "tblPr");
  const headerRows = properties && /^(?:1|true)$/.test(attr(properties, "firstRow") ?? "") ? 1 : 0;
  const rowEls = childrenNamed(tbl, "tr");
  const width = Math.max(1, ...rowEls.slice(0, 1000).map((tr) => childrenNamed(tr, "tc").length));
  const align: Set<string | null>[] = Array.from({ length: width }, () => new Set());
  const rows: AnyNode[] = [];
  for (const [r, tr] of rowEls.entries()) {
    deck.cells += width;
    if (deck.cells > MAX_CELLS) { deck.clamped = true; break; }
    const cells: AnyNode[] = [];
    childrenNamed(tr, "tc").forEach((tc, column) => {
      // Every position has a cell. The ones a merge covers say so, and the first one has the size.
      if (/^(?:1|true)$/.test(attr(tc, "vMerge") ?? "") || /^(?:1|true)$/.test(attr(tc, "hMerge") ?? "")) return;
      const colSpan = clamp(attr(tc, "gridSpan"), width - column);
      const cell = makeCell([], { colSpan, rowSpan: clamp(attr(tc, "rowSpan"), rowEls.length - r), isHeader: r < headerRows });
      const body = childNamed(tc, "txBody");
      cell.children = body ? readText(body, slide, undefined, []) : [];
      cells.push(cell);
      if (body && cell.children.length > 0 && colSpan === 1 && r >= headerRows) {
        for (const p of childrenNamed(body, "p")) {
          const side = attr(childNamed(p, "pPr") ?? p, "algn");
          align[column]?.add(side === "r" ? "right" : side === "ctr" ? "center" : null);
        }
      }
    });
    if (cells.length > 0) rows.push({ type: "tableRow", children: cells });
  }
  if (rows.length === 0) return [];
  const table: AnyNode = { type: "table", children: rows };
  if (headerRows > 0) table["headerRowCount"] = headerRows;
  const sides = align.map((seen) => (seen.size === 1 ? [...seen][0]! : null));
  if (sides.some((s) => s !== null)) table["align"] = sides;
  return [table];
}

const clamp = (value: string | undefined, most: number): number => {
  const n = Number.parseInt(value ?? "1", 10);
  return Number.isFinite(n) ? Math.max(1, Math.min(n, most)) : 1;
};

/** SmartArt as the nested list its author typed into the text pane. */
function readDiagram(path: string | undefined, slide: Slide): AnyNode | undefined {
  const xml = path === undefined ? undefined : slide.deck.pkg.xml(path);
  const points = xml && childNamed(xml, "ptLst");
  if (!xml || !points) return undefined;
  const text = new Map<string, AnyNode[]>();
  let root: string | undefined;
  for (const pt of childrenNamed(points, "pt")) {
    const id = attr(pt, "modelId") ?? "";
    const type = attr(pt, "type") ?? "node";
    if (type === "doc") root = id;
    if (type !== "node" && type !== "asst") continue;
    const t = childNamed(pt, "t");
    const lines = t ? childrenNamed(t, "p").map((p) => runsOf(p, slide)) : [];
    text.set(id, phrasing(lines.flatMap((line, i): TextRun[] => (i > 0 ? [{ text: "\n", marks: [] }, ...line] : line))));
  }
  const under = new Map<string, { id: string; order: number }[]>();
  for (const cxn of descendantsNamed(childNamed(xml, "cxnLst") ?? points, "cxn")) {
    if ((attr(cxn, "type") ?? "parOf") !== "parOf") continue;
    const from = attr(cxn, "srcId") ?? "";
    under.set(from, [...(under.get(from) ?? []), { id: attr(cxn, "destId") ?? "", order: Number(attr(cxn, "srcOrd") ?? 0) }]);
  }
  const seen = new Set<string>();
  const list = (parent: string): AnyNode | undefined => {
    const items = (under.get(parent) ?? []).sort((a, b) => a.order - b.order).flatMap(({ id }): AnyNode[] => {
      if (seen.has(id) || !text.has(id)) return [];
      seen.add(id);
      const inner = seen.size > 2000 ? undefined : list(id);
      const own = text.get(id)!;
      const children = [...(own.length > 0 ? [{ type: "paragraph", children: own }] : []), ...(inner ? [inner] : [])];
      return children.length > 0 ? [{ type: "listItem", spread: false, children }] : [];
    });
    return items.length > 0 ? { type: "list", ordered: false, spread: false, children: items } : undefined;
  };
  const found = root === undefined ? undefined : list(root);
  if (found) slide.deck.diagnostics.degraded(DiagnosticCode.DOCX_EMBEDDED_OBJECT, "smartArt", `The SmartArt on slide ${slide.number} became a plain list. Its text is all there, its drawing is not.`);
  return found;
}
