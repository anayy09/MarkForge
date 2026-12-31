/**
 * Pages, as Word would break them.
 *
 * Where a line ends and a page is full is only known once the document has been laid out, so this
 * works on a laid-out copy. Positions are read first, all of them, and only then is anything
 * moved: mixing the two would make the browser lay a long document out again for every page.
 */
import { formatNumber } from "@/lib/word-preview-numbers";
import type { Section } from "@/lib/word-preview-source";

export interface Plan {
  sections: readonly Section[];
  stock: readonly { part: "header" | "footer"; id: string }[];
  measure: readonly { variable: string; family: string }[];
  defaultTab: number;
  hasEvenPages: boolean;
  hasCambria: boolean;
}

const PX = 96 / 72;
/** Rounding may put a line a hair below the edge. */
const SLACK = 1.5;
/** The short line above the notes, with the space round it. */
const SEPARATOR = 14;

export function layOut(doc: Document, plan: Plan): void {
  measureFonts(doc, plan);
  if (plan.hasCambria) spaceCambria(doc);
  const drawn = Array.from(doc.querySelectorAll<HTMLElement>(".docx-wrapper > section"));
  const stock = new Map(plan.stock.map((s, i) => [s.id, drawn[i]?.querySelector<HTMLElement>(s.part)]));
  const real = drawn.slice(plan.stock.length);
  const notes = numberNotes(real);
  setTabs(doc, plan.defaultTab);
  new Pages(doc, plan, stock, notes).build(real);
  for (const s of drawn) s.remove();
  doc.getElementById("flow")?.remove();
}

function measureFonts(doc: Document, plan: Plan): void {
  const probes = plan.measure.map(({ family }) => {
    const probe = doc.createElement("div");
    probe.style.cssText = `position:absolute;visibility:hidden;line-height:normal;font-size:100px;font-family:${family}`;
    probe.textContent = "x";
    doc.body.append(probe);
    return probe;
  });
  const heights = probes.map((p) => p.getBoundingClientRect().height / 100);
  probes.forEach((probe, i) => {
    if (heights[i]! > 0.8 && heights[i]! < 3) doc.documentElement.style.setProperty(plan.measure[i]!.variable, String(heights[i]));
    probe.remove();
  });
}

/**
 * Cambria carries letter widths rounded for a few screen sizes, and Windows browsers use them:
 * at 11.5 pt a line comes out 5% shorter than in Word. The difference is given back as spacing.
 */
function spaceCambria(doc: Document): void {
  const sample = "The harbour wall was built in three parts, and each was paid for by a council.";
  const sizes = new Map<string, { probes: HTMLElement[]; used: { el: HTMLElement; spacing: number }[] }>();
  for (const el of Array.from(doc.querySelectorAll<HTMLElement>("p span"))) {
    const style = getComputedStyle(el);
    if (!/^"?cambria"?,/i.test(style.fontFamily)) continue;
    const key = `${style.fontStyle} ${style.fontWeight} ${style.fontSize}`;
    let entry = sizes.get(key);
    if (!entry) {
      const probes = [1, 10].map((times) => {
        const probe = doc.createElement("div");
        probe.style.cssText = `position:absolute;visibility:hidden;white-space:pre;font:${style.fontStyle} ${style.fontWeight} ${Number.parseFloat(style.fontSize) * times}px Cambria;font-kerning:none;font-variant-ligatures:none`;
        probe.textContent = sample;
        return probe;
      });
      sizes.set(key, (entry = { probes, used: [] }));
    }
    entry.used.push({ el, spacing: Number.parseFloat(style.letterSpacing) || 0 });
  }
  for (const { probes } of sizes.values()) doc.body.append(...probes);
  const gaps = [...sizes.values()].map(({ probes: [real, large] }) => (large!.getBoundingClientRect().width / 10 - real!.getBoundingClientRect().width) / sample.length);
  [...sizes.values()].forEach(({ probes, used }, i) => {
    for (const probe of probes) probe.remove();
    if (Math.abs(gaps[i]!) > 0.01) for (const { el, spacing } of used) el.style.letterSpacing = `${(spacing + gaps[i]!).toFixed(3)}px`;
  });
}

// Tabs

interface Stop { at: number; kind: string; leader: string }

function setTabs(doc: Document, defaultTab: number): void {
  const lines = Array.from(doc.querySelectorAll<HTMLElement>("p[data-stops]"), (p) => {
    const style = getComputedStyle(p);
    const pixels = (name: string): number => (Number.parseFloat(style.getPropertyValue(name)) || 0) * PX;
    const isBackwards = style.direction === "rtl";
    const stops = (p.dataset["stops"] ?? "").split(" ").filter(Boolean).map((s): Stop => {
      const [at, kind, leader] = s.split(":");
      return { at: Number(at) * PX, kind: kind!, leader: leader! };
    });
    return {
      p, stops, isBackwards, indent: pixels("--il"),
      padding: Number.parseFloat(style.paddingInlineStart) + Number.parseFloat(style.borderInlineStartWidth),
      tabs: Array.from(p.querySelectorAll<HTMLElement>(".tab")),
    };
  });
  for (const { p } of lines) delete p.dataset["stops"];

  // The first tab of every paragraph, then the second: each one moves only what comes after it.
  const most = Math.min(40, Math.max(0, ...lines.map((l) => l.tabs.length)));
  for (let k = 0; k < most; k++) {
    const widths = lines.map((line) => {
      const tab = line.tabs[k];
      if (!tab) return undefined;
      const box = line.p.getBoundingClientRect();
      const at = tab.getBoundingClientRect();
      const origin = line.isBackwards ? box.right - line.padding + line.indent : box.left + line.padding - line.indent;
      const x = line.isBackwards ? origin - at.right : at.left - origin;
      const stop = nextStop(line.stops, x, line.indent, defaultTab * PX);
      let width = stop.at - x;
      if (stop.kind !== "left") {
        const range = doc.createRange();
        range.setStartAfter(tab);
        const next = line.tabs[k + 1];
        if (next) range.setEndBefore(next);
        else range.setEnd(line.p, line.p.childNodes.length);
        width -= range.getBoundingClientRect().width / (stop.kind === "center" ? 2 : 1);
      }
      return { tab, width: Math.max(0, width - 0.05), leader: stop.leader };
    });
    for (const w of widths) {
      if (!w) continue;
      w.tab.style.width = `${w.width.toFixed(2)}px`;
      if (/^(dot|middleDot|hyphen|underscore|heavy)$/.test(w.leader)) w.tab.classList.add({ dot: "dot", middleDot: "dot", hyphen: "hyphen" }[w.leader] ?? "underscore");
    }
  }
}

function nextStop(stops: readonly Stop[], x: number, indent: number, step: number): Stop {
  const set = stops.find((s) => s.at > x + 0.5);
  // The hanging indent is a stop of its own: it is what lines up the text beside a number.
  if (x < indent - 0.5 && (!set || set.at > indent)) return { at: indent, kind: "left", leader: "none" };
  return set ?? { at: (Math.floor((x + 0.5) / step) + 1) * step, kind: "left", leader: "none" };
}

// Notes

interface NoteItem { mark: HTMLElement; item: HTMLElement }

/** Numbers footnotes through the document, and takes their text out of the flow. */
function numberNotes(sections: readonly HTMLElement[]): Map<HTMLElement, NoteItem[]> {
  const footnotes = new Map<HTMLElement, NoteItem[]>();
  let [feet, ends] = [0, 0];
  for (const section of sections) {
    const lists = Array.from(section.children).filter((c): c is HTMLElement => c.localName === "ol");
    const items = lists.flatMap((l) => Array.from(l.children) as HTMLElement[]);
    const marks = [...Array.from(section.querySelectorAll<HTMLElement>(".footnote")), ...(section === sections.at(-1) ? sections.flatMap((s) => Array.from(s.querySelectorAll<HTMLElement>(".endnote"))) : [])];
    const article = section.querySelector<HTMLElement>("article");
    const found: NoteItem[] = [];
    marks.slice(0, items.length).forEach((mark, i) => {
      const item = items[i]!;
      const isFoot = mark.classList.contains("footnote");
      const number = isFoot ? String(++feet) : formatNumber(++ends, "lowerRoman");
      setNumber(mark, number);
      for (const place of Array.from(item.querySelectorAll<HTMLElement>(".note-number"))) setNumber(place, number);
      const holder = section.ownerDocument.createElement("div");
      holder.append(...Array.from(item.childNodes));
      if (isFoot) found.push({ mark, item: holder });
      else {
        if (ends === 1) article?.append(separator(section.ownerDocument));
        article?.append(...Array.from(holder.childNodes));
      }
    });
    for (const l of lists) l.remove();
    // Laid out below the text at its width, to be measured there.
    for (const n of found) section.append(n.item);
    footnotes.set(section, found);
  }
  return footnotes;
}

function setNumber(holder: HTMLElement, number: string): void {
  const sup = holder.querySelector("sup") ?? holder.appendChild(holder.ownerDocument.createElement("sup"));
  sup.textContent = number;
}

function separator(doc: Document): HTMLElement {
  const line = doc.createElement("div");
  line.className = "separator";
  return line;
}

// Pages

/** A place in the text: the start of a block, a row of a table, or a letter in a paragraph. */
interface Cut { block: number; row?: number; point?: { node: Text; offset: number; isJustified: boolean } }
interface CutAt { cut: Cut; y: number }
interface Line { top: number; bottom: number }
/** What goes in one column of one page. */
interface Slot { from: Cut; notes: NoteItem[]; height: number; isEmpty?: boolean }

class Pages {
  private page: { body: HTMLElement; notes: HTMLElement; used: number; section: Section } | undefined;
  private count = 0;
  private number = 0;
  private readonly heights = new Map<string, number>();
  private readonly made: { page: HTMLElement; number: string }[] = [];

  constructor(
    private readonly doc: Document,
    private readonly plan: Plan,
    private readonly stock: Map<string, HTMLElement | null | undefined>,
    private readonly footnotes: Map<HTMLElement, NoteItem[]>,
  ) {}

  build(drawn: readonly HTMLElement[]): void {
    const wrapper = drawn[0]?.parentElement;
    if (!wrapper) return;
    for (const [id, el] of this.stock) this.heights.set(id, el?.getBoundingClientRect().height ?? 0);
    // How full the last page of one section is decides where a continuous one goes on.
    let used = 0;
    const plans = drawn.map((el, i) => {
      const section = this.plan.sections[Math.min(i, this.plan.sections.length - 1)]!;
      const before = this.plan.sections[i - 1];
      const joins = i > 0 && section.isContinuous && before?.width === section.width && before.height === section.height;
      const room = this.room(section);
      const flow = new Flow(el, section.columns, this.footnotes.get(el) ?? [], room, joins ? used : 0);
      const slots = flow.slots();
      used = flow.used;
      return { section, joins, slots, flow, room };
    });
    plans.forEach(({ section, joins, slots, flow, room }, i) => {
      const pieces = flow.cut(slots);
      if (section.start !== undefined && !joins) this.number = section.start - 1;
      for (let s = 0; s < pieces.length; s += section.columns) {
        if (!(joins && s === 0 && this.page)) this.open(wrapper, section, s === 0 && !joins);
        // A line or two more than fits runs into the margin and does not make the page longer.
        const spill = Math.max(...slots.slice(s, s + section.columns).map((slot) => slot.height)) - room;
        if (spill > 0 && spill < section.bottom * PX * 0.6) this.made.at(-1)!.page.style.height = `${section.height}pt`;
        const group = pieces.slice(s, s + section.columns);
        const isShort = section.columns > 1 && pieces.length <= section.columns && plans[i + 1]?.joins === true;
        this.page!.body.append(section.columns === 1 ? group[0]! : this.columns(group, section, isShort));
        const notes = slots.slice(s, s + section.columns).flatMap((slot) => slot.notes);
        if (notes.length > 0) {
          if (!this.page!.notes.firstChild) this.page!.notes.append(separator(this.doc));
          this.page!.notes.append(...notes.map((n) => n.item));
        }
      }
    });
    for (const { page, number } of this.made) {
      fill(page, ".page-number", number);
      fill(page, ".page-count", String(this.made.length));
    }
  }

  private room(section: Section): number {
    const tallest = (part: string): number => Math.max(0, ...Object.entries(section.refs).filter(([k]) => k.startsWith(part)).map(([, id]) => this.heights.get(id) ?? 0));
    return section.height * PX - this.top(section, tallest("header")) - Math.max(section.bottom * PX, section.footer * PX + tallest("footer"));
  }

  private top(section: Section, header: number): number {
    return Math.max(section.top * PX, section.header * PX + header);
  }

  private columns(pieces: HTMLElement[], section: Section, isBalanced: boolean): HTMLElement {
    const row = this.doc.createElement("div");
    if (isBalanced) {
      row.style.cssText = `columns:${section.columns};column-gap:${section.gap}pt${section.hasColumnLine ? ";column-rule:.5pt solid" : ""}`;
      row.append(...pieces);
      return row;
    }
    row.style.cssText = `display:grid;grid-template-columns:repeat(${section.columns},minmax(0,1fr));column-gap:${section.gap}pt`;
    row.append(...pieces);
    if (section.hasColumnLine) pieces.slice(1).forEach((p) => { p.style.cssText += `;border-left:.5pt solid;margin-left:-${section.gap / 2}pt;padding-left:${section.gap / 2}pt`; });
    return row;
  }

  private open(wrapper: HTMLElement, section: Section, isFirst: boolean): void {
    this.count++;
    this.number++;
    const page = this.doc.createElement("section");
    page.style.cssText = `display:flex;flex-direction:column;width:${section.width}pt;min-height:${section.height}pt;padding:${section.top}pt ${section.right}pt ${section.bottom}pt ${section.left}pt`;
    const pick = (part: "header" | "footer"): string | undefined => {
      if (section.hasFirstPage && isFirst) return section.refs[`${part}-first`];
      return (this.plan.hasEvenPages && this.number % 2 === 0 ? section.refs[`${part}-even`] : undefined) ?? section.refs[`${part}-default`];
    };
    for (const part of ["header", "footer"] as const) {
      const id = pick(part);
      const source = id === undefined ? undefined : this.stock.get(id);
      if (!source) continue;
      const height = this.heights.get(id!) ?? 0;
      const copy = source.cloneNode(true) as HTMLElement;
      copy.style.cssText = `left:${section.left}pt;right:${section.right}pt;${part === "header" ? "top" : "bottom"}:${part === "header" ? section.header : section.footer}pt`;
      page.append(copy);
      if (part === "header") page.style.paddingTop = `${this.top(section, height) / PX}pt`;
      else page.style.paddingBottom = `${Math.max(section.bottom, section.footer + height / PX)}pt`;
    }
    const body = this.doc.createElement("div");
    const notes = this.doc.createElement("div");
    notes.className = "notes";
    page.append(body, notes);
    wrapper.append(page);
    this.page = { body, notes, used: 0, section };
    this.made.push({ page, number: formatNumber(this.number, section.format) });
  }
}

function fill(page: HTMLElement, selector: string, text: string): void {
  for (const el of Array.from(page.querySelectorAll(selector))) el.textContent = text;
}

/** The text of one section, and where it has to be cut so that each part fits. */
class Flow {
  private readonly blocks: HTMLElement[];
  private readonly article: HTMLElement;
  private readonly boxes: DOMRect[];
  private readonly noteOf: { top: number; height: number; note: NoteItem }[];
  private readonly lines = new Map<number, Line[]>();
  /** Room taken on the last page. */
  used = 0;

  constructor(section: HTMLElement, private readonly columns: number, notes: readonly NoteItem[], private readonly room: number, private readonly taken: number) {
    this.article = section.querySelector("article") ?? section.appendChild(section.ownerDocument.createElement("article"));
    this.blocks = Array.from(this.article.children) as HTMLElement[];
    this.boxes = this.blocks.map((b) => b.getBoundingClientRect());
    this.noteOf = notes.map((note) => ({ top: note.mark.getBoundingClientRect().top, height: note.item.getBoundingClientRect().height, note }));
  }

  slots(): Slot[] {
    const { blocks, boxes } = this;
    const slots: Slot[] = [];
    let from: Cut = { block: 0 };
    let top = this.article.getBoundingClientRect().top;
    let room = this.room - this.taken;
    let next = 0;
    let notes: NoteItem[] = [];
    let noteHeight = 0;
    let isSeen = false;

    /** Height of the notes on this page if it were to end at `y`. */
    const notesTo = (y: number): number => {
      let height = noteHeight;
      for (let i = next; this.noteOf[i] && this.noteOf[i]!.top < y; i++) height += this.noteOf[i]!.height + (height === 0 ? SEPARATOR : 0);
      return height;
    };
    const take = (y: number): void => {
      noteHeight = notesTo(y);
      for (; this.noteOf[next] && this.noteOf[next]!.top < y; next++) notes.push(this.noteOf[next]!.note);
    };
    const close = (y: number): void => {
      take(y);
      slots.push({ from, notes, height: y - top + noteHeight });
    };
    const cutAt = ({ cut, y }: CutAt): void => {
      close(y);
      [from, top, room, notes, noteHeight] = [cut, y, this.room - this.headingHeight(cut), [], 0];
    };

    for (let i = 0; i < blocks.length; i++) {
      const block = blocks[i]!;
      if (block.matches(".over,.under")) continue;
      const box = boxes[i]!;
      if (block.matches(".pb") && !isStartOf(from, i)) cutAt({ cut: { block: i }, y: box.top });

      for (const mark of Array.from(block.querySelectorAll<HTMLElement>(".mark"))) {
        const isGiven = !mark.matches(".break-seen");
        isSeen ||= !isGiven;
        const found = this.cutAtMark(i, mark, isGiven);
        if (!found || isStartOf(from, found.cut.block) && !found.cut.point && !found.cut.row) continue;
        cutAt(found);
        // A page break in the first of two columns leaves the second one empty.
        while (mark.matches(".break-page") && slots.length % this.columns !== 0) slots.push({ from, notes: [], height: 0, isEmpty: true });
      }

      // Where Word wrote down the ends of its pages they are followed, with a little more or less on each.
      while (box.bottom - top + notesTo(box.bottom) > (isSeen ? room * 1.12 : room + SLACK)) {
        const found = this.cutWithin(i, top, from, (y) => y - top + notesTo(y) <= room + SLACK) ?? this.cutBefore(i, from);
        if (!found) break;
        cutAt(found);
        if (found.cut.block < i) { i = found.cut.block; break; }
      }
    }
    close(boxes.at(-1)?.bottom ?? top);
    this.used = (slots.length === 1 ? this.taken : 0) + slots.at(-1)!.height;
    return slots;
  }

  /** In front of a block, taking along the headings that must stay with it. */
  private cutBefore(block: number, from: Cut): CutAt | undefined {
    let at = block;
    while (at > from.block && this.blocks[at - 1]!.matches(".kn,.over,.under")) at--;
    // Headings that fill the page by themselves have nowhere better to go.
    if (at <= from.block) at = block;
    return at > from.block ? { cut: { block: at }, y: this.boxes[at]!.top } : undefined;
  }

  private cutWithin(index: number, top: number, from: Cut, fits: (y: number) => boolean): CutAt | undefined {
    const block = this.blocks[index]!;
    if (block.localName === "table") return this.cutTable(index, from, fits);
    if (block.localName !== "p" || block.matches(".kl")) return undefined;
    let lines = this.lines.get(index);
    if (!lines) this.lines.set(index, (lines = linesOf(block)));

    const start = from.block === index && from.point ? Math.max(0, lines.findIndex((l) => (l.top + l.bottom) / 2 > top)) : 0;
    let count = start;
    while (count < lines.length && fits(lines[count]!.bottom)) count++;
    // Never one line alone at the foot of a page or at the head of the next.
    if (!block.matches(".nw")) {
      count = Math.min(count, lines.length - 2);
      if (start === 0 && count < 2) return undefined;
    }
    const line = lines[count];
    const point = line && count > start ? pointAt(block, line) : undefined;
    return point && { cut: { block: index, point: { ...point, isJustified: isJustified(block) } }, y: line!.top };
  }

  private cutTable(index: number, from: Cut, fits: (y: number) => boolean): CutAt | undefined {
    const rows = Array.from((this.blocks[index] as HTMLTableElement).rows);
    const isOngoing = from.block === index;
    const first = isOngoing ? (from.row ?? 0) : 0;
    const least = first > 0 ? first + 1 : rows.filter((r) => r.matches(".heading-row")).length + 1;
    let reach = 0;
    let last: CutAt | undefined;
    for (let r = first; r < rows.length; r++) {
      const box = rows[r]!.getBoundingClientRect();
      // A cell that spans rows keeps them together.
      if (r >= least && r >= reach) last = { cut: { block: index, row: r }, y: box.top };
      if (!fits(box.bottom)) {
        if (last) return last;
        if (!isOngoing) return undefined;
      }
      for (const cell of Array.from(rows[r]!.cells)) reach = Math.max(reach, r + cell.rowSpan);
    }
    return undefined;
  }

  private cutAtMark(index: number, mark: HTMLElement, isGiven: boolean): CutAt | undefined {
    const block = this.blocks[index]!;
    const before: CutAt = { cut: { block: index }, y: this.boxes[index]!.top };
    if (block.localName === "table") {
      const row = Array.from((block as HTMLTableElement).rows).findIndex((r) => r.contains(mark));
      return row > 0 ? { cut: { block: index, row }, y: (block as HTMLTableElement).rows[row]!.getBoundingClientRect().top } : before;
    }
    const range = block.ownerDocument.createRange();
    range.setStart(block, 0);
    range.setEndBefore(mark);
    if (!isGiven && range.toString() === "" && !range.cloneContents().querySelector("img,math,.lost")) return before;
    const node = textAfter(block, mark);
    if (!node) return index + 1 < this.blocks.length ? { cut: { block: index + 1 }, y: this.boxes[index + 1]!.top } : undefined;
    range.setStart(node, 0);
    range.setEnd(node, 1);
    return { cut: { block: index, point: { node, offset: 0, isJustified: !isGiven && isJustified(block) } }, y: isGiven ? mark.getBoundingClientRect().bottom : range.getBoundingClientRect().top };
  }

  private headingHeight(cut: Cut): number {
    if (cut.row === undefined) return 0;
    const rows = Array.from((this.blocks[cut.block] as HTMLTableElement).rows).filter((r) => r.matches(".heading-row"));
    return rows.reduce((sum, r) => sum + r.getBoundingClientRect().height, 0);
  }

  /** Does the cutting, from the end, so that what is still to be cut has not moved. */
  cut(slots: readonly Slot[]): HTMLElement[] {
    let end = this.blocks.length;
    return [...slots].reverse().map((slot, i) => {
      const { block } = slot.from;
      const piece = this.article.cloneNode(false) as HTMLElement;
      if (i < slots.length - 1) piece.classList.add("next-page");
      if (slot.isEmpty) return piece;
      const isInside = slot.from.point !== undefined || slot.from.row !== undefined;
      if (isInside) piece.append(splitOff(this.blocks[block]!, slot.from));
      const whole = isInside ? block + 1 : block;
      piece.append(...this.blocks.slice(whole, end));
      end = whole;
      return piece;
    }).reverse();
  }
}

const isJustified = (p: HTMLElement): boolean => getComputedStyle(p).textAlign === "justify";

const isStartOf = (from: Cut, block: number): boolean => from.block === block && !from.row && !from.point;

function splitOff(block: HTMLElement, from: Cut): HTMLElement {
  const tail = block.cloneNode(false) as HTMLElement;
  if (from.row !== undefined) {
    const rows = Array.from((block as HTMLTableElement).rows);
    const kept = [block.querySelector("colgroup"), ...rows.filter((r) => r.matches(".heading-row"))].filter((e) => e !== null);
    tail.append(...kept.map((e) => e.cloneNode(true)), ...rows.slice(from.row));
    return tail;
  }
  const range = block.ownerDocument.createRange();
  range.setStart(from.point!.node, from.point!.offset);
  range.setEnd(block, block.childNodes.length);
  tail.append(range.extractContents());
  tail.classList.add("goes-on");
  block.classList.add("breaks-off");
  // The last line of this half is not the last of the paragraph, so it is stretched like the others.
  if (from.point!.isJustified) block.classList.add("justified");
  return tail;
}

/** The lines of a paragraph as they were laid out. */
function linesOf(p: HTMLElement): Line[] {
  const range = p.ownerDocument.createRange();
  range.selectNodeContents(p);
  const lines: Line[] = [];
  let last: Line | undefined;
  for (const r of Array.from(range.getClientRects())) {
    if (r.height === 0 || r.width === 0) continue;
    const middle = (r.top + r.bottom) / 2;
    if (last && middle < last.bottom - 1) {
      if (r.height < 60) { last.top = Math.min(last.top, r.top); last.bottom = Math.max(last.bottom, r.bottom); }
    } else lines.push((last = { top: r.top, bottom: r.bottom }));
  }
  const box = p.getBoundingClientRect();
  // Lines share the space between them. The outer ones reach to the paragraph's edges.
  for (let i = 0; i < lines.length; i++) {
    const next = lines[i + 1];
    if (next) lines[i]!.bottom = next.top = (lines[i]!.bottom + next.top) / 2;
    else lines[i]!.bottom = Math.max(lines[i]!.bottom, box.bottom);
  }
  return lines;
}

/** The first letter on a line. */
function pointAt(p: HTMLElement, line: Line): { node: Text; offset: number } | undefined {
  const range = p.ownerDocument.createRange();
  const isBelow = (node: Text, offset: number): boolean => {
    range.setStart(node, offset);
    range.setEnd(node, offset + 1);
    const r = range.getClientRects()[0];
    return r !== undefined && (r.top + r.bottom) / 2 > line.top;
  };
  const walker = p.ownerDocument.createTreeWalker(p, 4);
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    if (node.length === 0 || node.parentElement?.closest("math,.tab,.label") || !isBelow(node, node.length - 1)) continue;
    let [low, high] = [0, node.length - 1];
    while (low < high) {
      const middle = (low + high) >> 1;
      if (isBelow(node, middle)) high = middle;
      else low = middle + 1;
    }
    return { node, offset: low };
  }
  return undefined;
}

function textAfter(p: HTMLElement, mark: HTMLElement): Text | undefined {
  const walker = p.ownerDocument.createTreeWalker(p, 4);
  walker.currentNode = mark;
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    if (node.length > 0 && !mark.contains(node)) return node;
  }
  return undefined;
}
