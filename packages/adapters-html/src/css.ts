/**
 * The little CSS that carries meaning in documents.
 *
 * Google Docs exports bold as `.c3 { font-weight: 700 }` and Word keeps list indents in class
 * rules, so tags alone miss them. Only `.name` and `tag.name` selectors are read: they are what
 * those two write, and anything longer would need a real cascade to be right.
 */
import { classesOf, type HtmlElement } from "./parse.js";

export type Style = Map<string, string>;

export function parseDeclarations(text: string): Style {
  const out: Style = new Map();
  let start = 0;
  let quote = "";
  let parens = 0;
  const take = (end: number): void => {
    const part = text.slice(start, end);
    const colon = part.indexOf(":");
    if (colon > 0) {
      const value = part.slice(colon + 1).replace(/!important\s*$/i, "").trim();
      out.set(part.slice(0, colon).trim().toLowerCase(), value);
    }
    start = end + 1;
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quote) { if (ch === quote) quote = ""; }
    else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === "(") parens++;
    else if (ch === ")") parens = Math.max(0, parens - 1);
    else if (ch === ";" && parens === 0) take(i);
  }
  take(text.length);
  return out;
}

export type ClassRules = Map<string, Style>;

/** Adds the simple class rules of one `<style>` element. */
export function readStyleSheet(css: string, rules: ClassRules): void {
  const clean = stripComments(css);
  let at = 0;
  for (;;) {
    const open = clean.indexOf("{", at);
    if (open === -1) return;
    // A statement such as `@import "x";` can stand before the selector.
    const selector = clean.slice(at, open).split(";").pop()!.trim();
    let close: number;
    if (selector.startsWith("@")) {
      // `@media`, `@font-face`, `@page`: not about document structure. Skip the whole block.
      let depth = 1;
      close = open;
      while (depth > 0 && ++close < clean.length) {
        if (clean[close] === "{") depth++;
        else if (clean[close] === "}") depth--;
      }
    } else {
      close = clean.indexOf("}", open);
      if (close === -1) close = clean.length;
      let declarations: Style | undefined;
      for (const one of selector.split(",")) {
        const m = /^([a-z][a-z0-9]*)?\.([\w-]+)$/i.exec(one.trim());
        if (!m) continue;
        declarations ??= parseDeclarations(clean.slice(open + 1, close));
        const key = `${(m[1] ?? "").toLowerCase()}.${m[2]}`;
        rules.set(key, new Map([...(rules.get(key) ?? []), ...declarations]));
      }
    }
    at = close + 1;
  }
}

function stripComments(css: string): string {
  const parts: string[] = [];
  let at = 0;
  for (;;) {
    const open = css.indexOf("/*", at);
    if (open === -1) { parts.push(css.slice(at)); break; }
    parts.push(css.slice(at, open));
    const close = css.indexOf("*/", open + 2);
    if (close === -1) break;
    at = close + 2;
  }
  return parts.join("").replace(/<!--|-->/g, "");
}

const NONE: Style = new Map();

/** What the element's classes say, without its own `style`. */
export function classStyle(el: HtmlElement, rules: ClassRules): Style {
  if (rules.size === 0 || el.attrs["class"] === undefined) return NONE;
  const out: Style = new Map();
  for (const name of classesOf(el)) {
    for (const key of [`.${name}`, `${el.tag}.${name}`]) {
      for (const [k, v] of rules.get(key) ?? NONE) out.set(k, v);
    }
  }
  return out;
}

export function inlineStyle(el: HtmlElement): Style {
  const text = el.attrs["style"];
  return text ? parseDeclarations(text) : NONE;
}

export const isMonospace = (family: string | undefined): boolean =>
  family !== undefined &&
  /^["']?(?:consolas|courier|menlo|monaco|monospace|ui-monospace|sfmono|lucida console|cascadia|source code pro|roboto mono|fira (?:code|mono)|jetbrains mono|dejavu sans mono|ubuntu mono|andale mono)/i.test(family.trim());

/** A CSS length in points, or `undefined` for one that is relative. */
export function points(value: string | undefined): number | undefined {
  const m = /^(-?[\d.]+)\s*(in|pt|px|cm|mm|pc)?$/i.exec(value?.trim() ?? "");
  if (!m) return undefined;
  const unit = (m[2] ?? "").toLowerCase();
  const n = Number(m[1]);
  if (unit === "") return n === 0 ? 0 : undefined;
  return n * ({ in: 72, pt: 1, px: 0.75, cm: 72 / 2.54, mm: 72 / 25.4, pc: 12 }[unit] ?? 1);
}
