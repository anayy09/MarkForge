/** Front matter to document properties. */
import { parse as parseYaml } from "yaml";
import type { DocumentMetadata } from "@markforge/ir";

export interface FrontMatter {
  metadata: DocumentMetadata;
  /** Set when the block could not be read as written and only its simple lines were used. */
  problem?: string;
}

/** Returns `undefined` when the block is not front matter at all, only text between two rules. */
export function readFrontMatter(kind: "yaml" | "toml", source: string): FrontMatter | undefined {
  if (source.trim() === "") return { metadata: {} };
  if (kind === "toml") return { metadata: toMetadata(simpleLines(source, "=")) };
  try {
    const value: unknown = parseYaml(source, { logLevel: "error" });
    if (value === null) return { metadata: {} };
    if (typeof value !== "object" || Array.isArray(value)) return undefined;
    return { metadata: toMetadata(value as Record<string, unknown>) };
    // degradation: caller-diagnoses, with `problem` in MF-MD-0012
  } catch (error) {
    const fields = simpleLines(source, ":");
    if (Object.keys(fields).length === 0) return undefined;
    return { metadata: toMetadata(fields), problem: error instanceof Error ? error.message.split("\n")[0]! : "not valid YAML" };
  }
}

/** `key = value` or `key: value`, one per line, up to the first TOML table. */
function simpleLines(source: string, separator: "=" | ":"): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const line of source.split(/\r?\n/)) {
    if (/^\s*\[/.test(line)) break;
    const m = new RegExp(`^([A-Za-z][\\w-]*)\\s*${separator}\\s*(.+?)\\s*$`).exec(line);
    if (!m) continue;
    const raw = m[2]!;
    out[m[1]!] = /^\[.*\]$/.test(raw) ? raw.slice(1, -1).split(",").map(unquote).filter((v) => v !== "") : unquote(raw);
  }
  return out;
}

const unquote = (value: string): string => value.trim().replace(/^(["'])(.*)\1$/, "$2");

function toMetadata(fields: Record<string, unknown>): DocumentMetadata {
  const out: DocumentMetadata = {};
  const custom: Record<string, string> = {};
  for (const [key, value] of Object.entries(fields)) {
    const list = textList(value);
    if (list.length === 0) continue;
    const text = list.join(", ");
    switch (key.toLowerCase()) {
      case "title": out.title = text; break;
      case "author": case "authors": out.authors = [...(out.authors ?? []), ...list]; break;
      case "keywords": case "tags": {
        const words = typeof value === "string" ? value.split(",").map((w) => w.trim()).filter((w) => w !== "") : list;
        out.keywords = [...new Set([...(out.keywords ?? []), ...words])];
        break;
      }
      case "lang": case "language": out.language = text; break;
      case "date": case "created":
        // The property is ISO 8601. "June 2026" is a fine date for a title block and not one of those.
        if (/^\d{4}-\d{2}-\d{2}([T ]|$)/.test(text)) out.created = text;
        else custom["date"] = text;
        break;
      default: Object.defineProperty(custom, key, { value: text, enumerable: true, configurable: true, writable: true });
    }
  }
  if (Object.keys(custom).length > 0) out.custom = custom;
  return out;
}

/** The readable values in a field. `{name: A. Writer, email: ...}` is an author called A. Writer. */
function textList(value: unknown): string[] {
  if (value === null || value === undefined) return [];
  if (value instanceof Date) return [value.toISOString().slice(0, 10)];
  if (Array.isArray(value)) return value.flatMap(textList);
  if (typeof value === "object") return textList((value as Record<string, unknown>)["name"]);
  const text = String(value).trim();
  return text === "" ? [] : [text];
}
