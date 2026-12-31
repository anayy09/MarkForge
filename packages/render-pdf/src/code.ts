/**
 * Writing Typst code that no document can change the meaning of.
 *
 * Text from a document only ever appears inside a string literal. In Typst's markup an ordinary
 * sentence can be code: `foo`(bar) after a call passes an argument, `//` starts a comment, and
 * `#read(...)` opens a file. In a string only the backslash and the quote mean anything, so there
 * are two characters to escape and no context in which a third appears.
 */

/** A string literal. Control characters are dropped, because PDF text cannot hold them. */
export function str(text: string): string {
  const safe = text
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\ufffe\uffff]|\p{Surrogate}/gu, "")
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/\n/g, "\\n")
    .replace(/\t/g, "\\t");
  return `"${safe}"`;
}

/** Several pieces of content as one. Each ends in a semicolon, so none can continue the last. */
export function sequence(parts: readonly string[]): string {
  const given = parts.filter((p) => p !== "");
  if (given.length === 0) return "[]";
  return given.length === 1 ? given[0]! : `{ ${given.map((p) => `${p};`).join(" ")} }`;
}

/** A call. Named arguments that are undefined are left out. */
export function call(name: string, named: Record<string, string | undefined>, ...args: string[]): string {
  const options = Object.entries(named).filter(([, v]) => v !== undefined).map(([k, v]) => `${k}: ${v}`);
  return `${name}(${[...options, ...args].join(", ")})`;
}

/** Marks content so a link can point to it. `label` must be one this package made up. */
export function labelled(content: string, label: string): string {
  return `[#${content}<${label}>]`;
}

/** A Typst array, which needs a trailing comma to hold a single item. */
export const array = (items: readonly string[]): string => `(${items.map((i) => `${i},`).join(" ")})`;

/**
 * A second lock: true when the source, strings aside, asks for no file, package or evaluation.
 *
 * The Node compiler cannot be told to stay off the network, and an import is the only way it goes
 * there. Nothing here writes one, so finding one means text got out of its string.
 */
export function isSelfContained(source: string): boolean {
  const code = source.replace(/\\.|"(?:[^"\\]|\\.)*"/gs, '""');
  return !/\b(?:import|include|read|eval|plugin|csv|json|toml|yaml|xml|cbor|bibliography|sys)\b/.test(code);
}
