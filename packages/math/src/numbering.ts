/**
 * Equation numbers across a whole document.
 *
 * TeX numbers `equation` and `align` by itself, but most Markdown viewers do not, so a number
 * nobody asked for would be a surprise. Numbers appear once the document contains a `\label`:
 * that is the author saying equations are referred to by number.
 */
import { collectMacros } from "./definitions.js";
import { splitRows } from "./tex-scan.js";

export interface EquationSource {
  value: string;
  display?: boolean;
}

export interface ResolvedEquations {
  /** In input order, with labels turned into `\tag` and references into text. */
  values: string[];
  /** Label to number, without parentheses. Prose can hold references too: see `replaceReferences`. */
  labels: Record<string, string>;
}

const LABEL = /\\label\s*\{([^{}]*)\}/g;
const TAG = /\\tag\s*(\*?)\s*\{((?:[^{}]|\{[^{}]*\})*)\}/;
const NUMBERED = /^\s*\\begin\s*\{(equation|align|gather|alignat|multline)\}/;

export function resolveEquations(equations: readonly EquationSource[]): ResolvedEquations {
  const labels: Record<string, string> = Object.create(null) as Record<string, string>;
  const numbersWanted = equations.some((e) => e.display === true && e.value.search(LABEL) !== -1);
  let count = 0;

  /** Gives one equation or one line its number, and records its labels. */
  const number = (tex: string, automatic: boolean): string => {
    const names = [...tex.matchAll(LABEL)].map((m) => m[1]!.trim());
    let body = tex.replace(LABEL, "");
    const tag = TAG.exec(body);
    let shown = tag?.[2];
    if (shown === undefined && (automatic || names.length > 0) && !/\\(?:nonumber|notag)(?![a-zA-Z])/.test(body)) {
      shown = String(++count);
      body = `${body.trimEnd()} \\tag{${shown}}`;
    }
    if (shown !== undefined) for (const name of names) labels[name] = shown;
    return body;
  };

  const numbered = equations.map((e) => {
    if (e.display !== true || !numbersWanted) return e.value;
    const environment = NUMBERED.exec(e.value)?.[1];
    if (environment === undefined) return number(e.value, false);
    const open = e.value.indexOf("}") + 1;
    const close = e.value.lastIndexOf("\\end");
    if (close < open) return number(e.value, false);
    const inner = e.value.slice(open, close);
    // These hold one equation however many lines it has. The others number every line.
    const single = environment === "equation" || environment === "multline";
    const rows = single ? [inner] : splitRows(inner);
    const body = rows.map((row) => (row.trim() === "" ? row : number(row, true))).join(" \\\\");
    return `${e.value.slice(0, open)}${body} ${e.value.slice(close)}`;
  });

  return { values: numbered.map((v) => replaceReferences(v, labels, (text) => `\\text{${text}}`)), labels };
}

/** What the equations of one document share. */
export interface DocumentEquations<K> {
  /** A command defined in one equation holds in all. */
  macros: Record<string, string>;
  labels: Record<string, string>;
  /** TeX by equation, with labels and references turned into numbers. */
  tex: Map<K, string>;
}

/** Reads every equation of a document at once, in order. `key` is whatever the caller looks them up by. */
export function documentEquations<K>(equations: readonly (EquationSource & { key: K })[]): DocumentEquations<K> {
  const { values, labels } = resolveEquations(equations);
  return { macros: collectMacros(equations.map((e) => e.value)), labels, tex: new Map(equations.map((e, i) => [e.key, values[i]!])) };
}

/** Replaces `\ref` and `\eqref` whose label is known. In prose, `wrap` is not needed. */
export function replaceReferences(text: string, labels: Record<string, string>, wrap = (s: string): string => s): string {
  return text.replace(/\\(eq)?ref\s*\{([^{}]*)\}/g, (whole, eq: string | undefined, name: string) => {
    const shown = Object.hasOwn(labels, name.trim()) ? labels[name.trim()]! : undefined;
    if (shown === undefined) return whole;
    return wrap(eq === undefined ? shown : `(${shown})`);
  });
}
