/**
 * Front matter on the way back from Word.
 *
 * Our writer turns front matter into a title block and keeps the original text in a document
 * property. If the title block still says exactly that, the front matter comes back and the
 * title block goes, or every trip through Word would add a second title. If anything in it was
 * edited or deleted, the page is the truth and the property is ignored, whole: half of each
 * would be a document nobody wrote.
 */
import { DiagnosticCode, textContent, type AnyNode } from "@markforge/ir";
import { Part, attr, childNamed, childrenNamed, textOf } from "@markforge/ooxml";
import type { ParseState } from "./state.js";

const TITLE_BLOCK = new Set(["title", "subtitle", "author", "date", "abstract"]);
/** The word "Abstract", in templates that have a style for it. */
const LABEL = "abstracttitle";

export function restoreFrontMatter(blocks: AnyNode[], state: ParseState): AnyNode | undefined {
  const custom = state.pkg.xml(Part.CUSTOM_PROPS);
  const property = (name: string): string | undefined => {
    const el = custom ? childrenNamed(custom, "property").find((p) => attr(p, "name") === name) : undefined;
    return el ? textOf(el) : undefined;
  };
  const value = property("MarkForgeFrontMatter");
  if (value === undefined || value.trim() === "") return undefined;

  const roleOf = (b: AnyNode | undefined): string => (b ? (state.evidence.get(b)?.sourceStyleName ?? "").toLowerCase() : "");
  const expected = expectedBlock(value, state);
  // A document that opened with its own title keeps that heading, and the rest follows it.
  const opening = blocks[0];
  const ownTitle = opening?.type === "heading" && roleOf(opening) !== "title" && same(textContent(opening), expected.get("title"));
  if (ownTitle) expected.delete("title");

  const start = ownTitle ? 1 : 0;
  let end = start;
  const found = new Map<string, string>();
  for (; end < blocks.length; end += 1) {
    const role = roleOf(blocks[end]);
    if (role === LABEL) continue;
    if (!TITLE_BLOCK.has(role)) break;
    found.set(role, `${found.get(role) ?? ""} ${textContent(blocks[end]!)}`);
  }
  const unchanged = found.size === expected.size && [...expected].every(([role, text]) => same(found.get(role), text));
  if (!unchanged) {
    state.diagnostics.degraded(
      DiagnosticCode.DOCX_UNKNOWN_ELEMENT,
      "docProps/custom.xml",
      "The title block was changed or removed in Word, so it was read as it now stands. The front matter this file was made from no longer fits it and was left out.",
    );
    return undefined;
  }
  blocks.splice(start, end - start);
  return { type: property("MarkForgeFrontMatterKind") === "toml" ? "toml" : "yaml", value };
}

const spaced = (text: string | undefined): string => (text ?? "").replace(/\s+/g, " ").trim();
const same = (a: string | undefined, b: string | undefined): boolean => spaced(a) !== "" && spaced(a) === spaced(b);

/**
 * What the title block said when it was written.
 *
 * The document properties hold the title, subtitle and authors in plain form, and editing the
 * page does not change them. Word fills in a date by itself, so that one counts only if the front
 * matter has it, and the abstract is in the front matter alone.
 */
function expectedBlock(source: string, state: ParseState): Map<string, string> {
  const core = state.pkg.xml(Part.CORE_PROPS);
  const read = (name: string): string => {
    const el = core ? childNamed(core, name) : undefined;
    return el ? textOf(el) : "";
  };
  const hasDate = /^\s*(?:date|created)\s*[:=]\s*["']?\d{4}-\d{2}-\d{2}/im.test(source);
  const parts: [string, string][] = [
    ["title", read("title")],
    ["subtitle", read("subject")],
    ["author", read("creator").split(";").map((a) => a.trim()).join(", ")],
    ["date", hasDate ? read("created").slice(0, 10) : ""],
    ["abstract", abstractOf(source)],
  ];
  return new Map(parts.filter(([, text]) => spaced(text) !== ""));
}

/** The `abstract` value of YAML or TOML front matter, as running text. */
function abstractOf(source: string): string {
  const toml = /^abstract\s*=\s*("""|'''|"|')([\s\S]*?)\1\s*$/im.exec(source);
  if (toml) return unescaped(toml[2]!, toml[1]!.startsWith('"'));
  const yaml = /^abstract[ \t]*:[ \t]*(.*(?:\r?\n(?:[ \t]+.*|[ \t]*(?=\r?\n)))*)/im.exec(source);
  if (!yaml) return "";
  const value = yaml[1]!.replace(/^[|>][-+0-9]*[ \t]*(?=\r?\n|$)/, "").trim();
  const quoted = /^(["'])([\s\S]*)\1$/.exec(value);
  if (!quoted) return value;
  return quoted[1] === '"' ? unescaped(quoted[2]!, true) : quoted[2]!.replace(/''/g, "'");
}

const unescaped = (text: string, escapes: boolean): string =>
  escapes ? text.replace(/\\(["\\])/g, "$1").replace(/\\[nt]/g, " ") : text;
