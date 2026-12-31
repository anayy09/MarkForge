/**
 * Makes an SVG safe to hand to the PDF compiler.
 *
 * The compiler is native code that trusts its input: 12,000 nested groups end the process, and one
 * filter over a large area keeps it busy for minutes. A picture can come from anyone, so it is
 * looked through first. Filters are taken out, which costs a shadow or a blur. A picture that is
 * too deep, too large or not well formed is refused with a reason.
 */
import { base64, fromBase64 } from "@markforge/ir";
import { MAX_PIXELS, pixelsOf } from "./pixels.js";

/** Deeper than any drawing program writes, and far from what the compiler's stack can hold. */
const MAX_DEPTH = 200;
/** Counted as drawn, so something used a thousand times counts a thousand times. */
const MAX_ELEMENTS = 100_000;

export type Tamed = { markup: string } | { problem: string };

const TOO_COMPLEX: Tamed = { problem: "is too complex for a PDF" };
const DAMAGED: Tamed = { problem: "is damaged" };

interface Shape {
  /** Itself and everything inside it. */
  children: Shape[];
  /** Ids of what it draws besides: `<use>`, patterns, masks, markers. */
  draws: string[];
  cost?: number;
}

export function tameSvg(source: string, isNested = false): Tamed {
  // Entities are text that stands for other text, including whole elements this would not see.
  if (/<!ENTITY/i.test(source)) return TOO_COMPLEX;

  const root: Shape = { children: [], draws: [] };
  const byId = new Map<string, Shape>();
  const open: { name: string; shape: Shape }[] = [];
  let count = 0;
  let out = "";
  /** How many elements are open since one that is being left out. */
  let skipping = 0;
  const keep = (text: string): void => {
    if (skipping === 0) out += text;
  };

  for (let at = 0; at < source.length; ) {
    const start = source.indexOf("<", at);
    const text = source.slice(at, start === -1 ? source.length : start);
    const isStyle = open[open.length - 1]?.name === "style";
    if (isStyle) {
      const css = withoutFilters(decode(text));
      if (css === undefined) return TOO_COMPLEX;
      keep(encode(css));
    } else keep(text);
    if (start === -1) break;

    if (source.startsWith("<!--", start) || source.startsWith("<?", start) || source.startsWith("<![CDATA[", start) || source.startsWith("<!", start)) {
      const close = source.startsWith("<!--", start) ? "-->" : source.startsWith("<?", start) ? "?>" : source.startsWith("<![", start) ? "]]>" : ">";
      const end = source.indexOf(close, start);
      if (end === -1) return DAMAGED;
      if (close === "]]>") {
        const inside = source.slice(start + 9, end);
        const css = isStyle ? withoutFilters(inside) : inside;
        if (css === undefined) return TOO_COMPLEX;
        keep(encode(css));
      } else if (close === "?>") keep(source.slice(start, end + 2));
      at = end + close.length;
      continue;
    }

    const end = tagEnd(source, start);
    if (end === -1) return DAMAGED;
    const tag = source.slice(start, end + 1);
    at = end + 1;

    if (tag.startsWith("</")) {
      const name = localName(tag.slice(2, -1).trim());
      if (open.pop()?.name !== name) return DAMAGED;
      keep(tag);
      if (skipping > 0) skipping--;
      continue;
    }

    const isEmpty = tag.endsWith("/>");
    const fullName = /^<([^\s/>]+)/.exec(tag)?.[1];
    if (fullName === undefined) return DAMAGED;
    const name = localName(fullName);
    if (skipping > 0 || name === "filter") {
      if (!isEmpty) { open.push({ name, shape: root }); skipping++; }
      if (open.length > MAX_DEPTH) return TOO_COMPLEX;
      continue;
    }

    const shape: Shape = { children: [], draws: [] };
    (open[open.length - 1]?.shape ?? root).children.push(shape);
    if (++count > MAX_ELEMENTS || open.length >= MAX_DEPTH) return TOO_COMPLEX;

    let rebuilt = `<${fullName}`;
    // One after the other, each starting where the last ended: searching the tag for the next one
    // would take minutes on a tag made for it.
    const attribute = /\s*([^\s=/>"']+)\s*=\s*("[^"]*"|'[^']*')/y;
    attribute.lastIndex = fullName.length + 1;
    let rest = attribute.lastIndex;
    for (let m = attribute.exec(tag); m; m = attribute.exec(tag)) {
      rest = attribute.lastIndex;
      const key = localName(m[1]!);
      let value = decode(m[2]!.slice(1, -1));
      if (key === "filter") continue;
      if (key === "style") {
        const css = withoutFilters(value);
        if (css === undefined) return TOO_COMPLEX;
        value = css;
      }
      if (key === "id") byId.set(value, shape);
      for (const [, id] of value.matchAll(/url\(\s*["']?#([^"')]+)/g)) shape.draws.push(id!.trim());
      if (key === "href" && value.startsWith("#")) shape.draws.push(value.slice(1));
      else if (key === "href" && name === "image") {
        const safe = innerPicture(value, isNested);
        if (safe === undefined) continue;
        if (typeof safe !== "string") return safe;
        value = safe;
      }
      rebuilt += ` ${m[1]}="${encode(value)}"`;
    }
    if (!/^\s*\/?>$/.test(tag.slice(rest))) return DAMAGED;
    keep(`${rebuilt}${isEmpty ? "/>" : ">"}`);
    if (!isEmpty) open.push({ name, shape });
  }

  if (open.length > 0 || count === 0) return DAMAGED;
  return cost(root, byId, 0) > MAX_ELEMENTS ? TOO_COMPLEX : { markup: out };
}

/** How many elements are drawn for this one. A chain of references counts as depth. */
function cost(shape: Shape, byId: ReadonlyMap<string, Shape>, depth: number): number {
  if (shape.cost !== undefined) return shape.cost;
  if (depth > MAX_DEPTH) return Number.POSITIVE_INFINITY;
  // Something that draws itself is left out by the compiler.
  shape.cost = 0;
  let sum = 1;
  for (const child of shape.children) sum += cost(child, byId, depth + 1);
  for (const id of shape.draws) {
    const target = byId.get(id);
    if (target) sum += cost(target, byId, depth + 1);
  }
  shape.cost = sum;
  return sum;
}

/** The address of a picture inside the picture. Only one that holds its own data is kept. */
function innerPicture(address: string, isNested: boolean): string | Tamed | undefined {
  const m = /^data:([^;,]*)[^,]*;base64,([\s\S]*)$/i.exec(address.trim());
  if (!m) return undefined;
  let bytes: Uint8Array;
  try {
    bytes = fromBase64(m[2]!.replace(/\s+/g, ""));
  // degradation: caller-diagnoses: the picture inside is damaged, and the rest is drawn without it.
  } catch {
    return undefined;
  }
  const pixels = pixelsOf(bytes);
  if (pixels !== undefined) return pixels > MAX_PIXELS ? { problem: "is too large for a PDF" } : address;
  // Not a photo, so a drawing or something unknown. One level of drawings is enough for anyone.
  if (isNested) return undefined;
  const inner = tameSvg(new TextDecoder().decode(bytes), true);
  return "problem" in inner ? inner : `data:image/svg+xml;base64,${base64(new TextEncoder().encode(inner.markup))}`;
}

const localName = (name: string): string => name.slice(name.indexOf(":") + 1);

/** Position of the `>` that ends a tag. One inside quotes does not. */
function tagEnd(source: string, from: number): number {
  let quote = "";
  for (let i = from; i < source.length; i++) {
    const c = source[i]!;
    if (quote !== "") { if (c === quote) quote = ""; }
    else if (c === '"' || c === "'") quote = c;
    else if (c === ">") return i;
  }
  return -1;
}

/** Undefined when a filter may still be in there under a spelling this does not know. */
function withoutFilters(css: string): string | undefined {
  const plain = css.replace(/\/\*[\s\S]*?(?:\*\/|$)/g, "").replace(/(^|[;{\s])filter\s*:[^;}]*/gi, "$1");
  return /filter\s*:|\\/i.test(plain) ? undefined : plain;
}

const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

const decode = (text: string): string =>
  text.replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|(amp|lt|gt|quot|apos));/gi, (whole, hex?: string, decimal?: string, name?: string) => {
    if (name !== undefined) return NAMED[name] ?? whole;
    const code = hex !== undefined ? Number.parseInt(hex, 16) : Number(decimal);
    return code > 0x10ffff ? "" : String.fromCodePoint(code);
  });

const encode = (text: string): string =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/[\t\n\r]/g, (c) => `&#${c.charCodeAt(0)};`);
