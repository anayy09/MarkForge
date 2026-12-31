/** Footnotes, in the four spellings documents use: Word, Google Docs, Pandoc and GitHub, Wikipedia. */
import { classesOf, descendants, isElement, textOf, type HtmlElement } from "./parse.js";

export interface Note {
  identifier: string;
  endnote: boolean;
}

export interface Notes {
  /** Every address a reference may use, without its `#`. */
  byTarget: Map<string, Note>;
  /** The elements holding a note's text. */
  bodies: Map<HtmlElement, Note>;
  /** Elements that only gather notes: their own heading and rule are not content. */
  containers: Set<HtmlElement>;
}

export function findNotes(root: HtmlElement): Notes {
  const notes: Notes = { byTarget: new Map(), bodies: new Map(), containers: new Set() };
  const referenced = new Set<string>();
  const parents = new Map<HtmlElement, HtmlElement>();
  const link = (el: HtmlElement): void => {
    for (const c of el.children) if (isElement(c)) { parents.set(c, el); link(c); }
  };
  link(root);
  for (const a of descendants(root, (e) => e.tag === "a")) {
    const href = a.attrs["href"];
    if (href?.startsWith("#")) referenced.add(targetOf(href));
  }

  const taken = new Set<string>();
  const checked = new Set<HtmlElement>();
  const add = (body: HtmlElement, targets: string[], endnote: boolean): void => {
    if (notes.bodies.has(body)) return;
    const base = targets[0]!.replace(/^(?:user-content-)?(?:ftnt|fn[-:]?|_?ftn|_?edn|cite_note-)(?=.)/, "") || targets[0]!;
    let identifier = endnote ? `en${base}` : base;
    for (let n = 2; taken.has(identifier); n++) identifier = `${base}-${n}`;
    taken.add(identifier);
    const note = { identifier, endnote };
    notes.bodies.set(body, note);
    for (const t of targets) notes.byTarget.set(t, note);
  };

  for (const el of descendants(root, (e) => e.attrs["id"] !== undefined || isContainer(e))) {
    const id = el.attrs["id"] ?? "";
    if (isContainer(el)) {
      const items = descendants(el, (e) => (e.tag === "li" || classesOf(e).includes("footnote")) && e.attrs["id"] !== undefined);
      // One citation is enough to know these are notes. The uncited ones have text too.
      if (items.some((item) => referenced.has(item.attrs["id"]!))) {
        notes.containers.add(el);
        for (const item of items) add(item, [item.attrs["id"]!], false);
      }
    }
    if (el.tag === "div" && /^(?:ftn|edn)\d+$/.test(id) && referenced.has(`_${id}`)) {
      add(el, [id, `_${id}`], id.startsWith("edn"));
      const parent = parents.get(el);
      if (parent && !checked.has(parent) && (/mso-element:\s*(?:footnote|endnote)-list/.test(parent.attrs["style"] ?? "") || onlyNotes(parent))) notes.containers.add(parent);
      if (parent) checked.add(parent);
    }
    // Google Docs: the address is on the number at the start of the note's paragraph.
    if (el.tag === "a" && /^ftnt\d+$/.test(id) && referenced.has(id) && /^#ftnt_ref/.test(el.attrs["href"] ?? "")) {
      let body = el;
      while (parents.get(body) && body.tag !== "p") body = parents.get(body)!;
      const outer = parents.get(body);
      if (outer?.tag === "div" && outer.children.filter(isElement).length === 1) body = outer;
      add(body, [id], false);
    }
  }
  return notes;
}

const isContainer = (el: HtmlElement): boolean =>
  el.attrs["role"] === "doc-endnotes" ||
  el.attrs["data-footnotes"] !== undefined ||
  classesOf(el).some((c) => c === "footnotes" || (c === "references" && el.tag === "ol"));

/** Word's filtered export drops the `mso-element` marker but keeps the list: a rule, then notes. */
const onlyNotes = (el: HtmlElement): boolean =>
  el.children.every((c) => !isElement(c) ? textOf(c).trim() === "" : c.tag.startsWith("#") || c.tag === "br" || c.tag === "hr" || /^(?:ftn|edn)\d+$/.test(c.attrs["id"] ?? ""));

export function targetOf(href: string): string {
  try {
    return decodeURIComponent(href.slice(1));
  } catch {
    // degradation: benign. A stray `%` means the address was never encoded.
    return href.slice(1);
  }
}

/** The arrow, number or caret that leads from a note back to the text. */
export function isBackLink(el: HtmlElement, notes: Notes): boolean {
  if (classesOf(el).includes("mw-cite-backlink")) return true;
  if (el.tag !== "a") return false;
  const href = el.attrs["href"] ?? "";
  if (!href.startsWith("#") || notes.byTarget.has(targetOf(href))) return false;
  if (el.attrs["data-footnote-backref"] !== undefined || el.attrs["role"] === "doc-backlink" || classesOf(el).some((c) => /backref|footnote-back/.test(c))) return true;
  return /^[\s[\]()^*↑↩\ufe0e\ufe0f\d.]*$|^[ivxlc]+$/i.test(textOf(el));
}
