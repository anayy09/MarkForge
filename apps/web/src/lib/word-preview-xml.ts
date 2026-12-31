/** Reading Word's XML with nothing but the parts of the DOM every parser has. */

export const WORD = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";

export function kids(parent: Node | null | undefined, name?: string): Element[] {
  const found: Element[] = [];
  for (let n = parent?.firstChild ?? null; n; n = n.nextSibling) {
    if (n.nodeType === 1 && (name === undefined || (n as Element).localName === name)) found.push(n as Element);
  }
  return found;
}

export function kid(parent: Node | null | undefined, ...path: string[]): Element | undefined {
  let at: Node | undefined = parent ?? undefined;
  for (const name of path) {
    let n: Node | null = at?.firstChild ?? null;
    while (n && !(n.nodeType === 1 && (n as Element).localName === name)) n = n.nextSibling;
    if (!n) return undefined;
    at = n;
  }
  return at as Element | undefined;
}

/** The first element of that name at any depth. */
export function within(parent: Element | undefined, name: string): Element | undefined {
  return parent?.getElementsByTagNameNS("*", name)[0];
}

/** An attribute by its name alone: files differ in the prefix they use. */
export function attr(el: Element | undefined, name: string): string | undefined {
  if (!el) return undefined;
  for (let i = 0; i < el.attributes.length; i++) {
    const a = el.attributes[i]!;
    if (a.localName === name || a.name === name) return a.value;
  }
  return undefined;
}

export const val = (parent: Element | undefined, name: string): string | undefined => attr(kid(parent, name), "val");

/** On, off, or not said at all. `<w:b/>` alone means on. */
export function on(el: Element | undefined): boolean | undefined {
  if (!el) return undefined;
  const v = attr(el, "val");
  return v === undefined || !/^(0|false|off|none)$/.test(v);
}

export function number(text: string | undefined): number | undefined {
  const n = text === undefined ? NaN : Number.parseFloat(text);
  return Number.isFinite(n) ? n : undefined;
}

/** A length in twentieths of a point, as points. Some files spell the unit out. */
export function points(text: string | undefined): number | undefined {
  const n = number(text);
  if (n === undefined) return undefined;
  const unit = /(pt|in|cm|mm|pc)$/.exec(text!)?.[1];
  const scale = { pt: 1, in: 72, cm: 28.3465, mm: 2.83465, pc: 12 }[unit ?? ""];
  return Math.max(-3000, Math.min(3000, n * (scale ?? 1 / 20)));
}

export const emu = (text: string | undefined): number | undefined => {
  const n = number(text);
  return n === undefined ? undefined : Math.max(-3000, Math.min(3000, n / 12700));
};

/** A Word element with Word attributes. */
export function make(doc: Document, name: string, attributes: Record<string, string> = {}, ...children: (Node | undefined)[]): Element {
  const el = doc.createElementNS(WORD, `w:${name}`);
  for (const [k, v] of Object.entries(attributes)) el.setAttributeNS(WORD, `w:${k}`, v);
  for (const c of children) if (c) el.appendChild(c);
  return el;
}

export function empty(el: Node): void {
  while (el.firstChild) el.removeChild(el.firstChild);
}
