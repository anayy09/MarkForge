/**
 * `markforge.config.json`, read from the folder the command runs in.
 *
 * JSON only, on purpose. A TypeScript or JavaScript config has to be executed to be read, and
 * converting a document in a folder someone sent you must not run code from that folder.
 *
 * Only the settings in `SETTINGS` do anything. Everything else is named in a warning: a setting
 * that is accepted and ignored is worse than one that is refused.
 */
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { FLAVORS, type ConvertOptions } from "@markforge/core";
import { isNetworkPath } from "@markforge/core/node";
import { resolveStyle } from "@markforge/render-docx";

export const CONFIG_FILE = "markforge.config.json";

export interface Config {
  strict?: boolean;
  markdown?: NonNullable<ConvertOptions["markdown"]>;
  docx?: Pick<NonNullable<ConvertOptions["docx"]>, "styleMap" | "onMissingStyle" | "revisionMode"> & {
    /** Absolute once loaded: the file names it relative to itself. */
    referenceDoc?: string;
  };
  inference?: Exclude<ConvertOptions["infer"], false | undefined>;
}

type Check = readonly [accepts: (value: unknown) => boolean, expected: string];
const oneOf = (...values: string[]): Check => [(v) => values.includes(v as string), values.join(", ")];
const flag: Check = [(v) => typeof v === "boolean", "true or false"];
const text: Check = [(v) => typeof v === "string" && v !== "", "text"];

const SETTINGS: Record<string, Check> = {
  strict: flag,
  "markdown.flavor": oneOf(...Object.keys(FLAVORS)),
  "markdown.headings": oneOf("atx", "setext"),
  "markdown.bullet": oneOf("-", "*", "+"),
  "markdown.emphasis": oneOf("_", "*"),
  "markdown.strong": oneOf("*", "_"),
  "markdown.fence": oneOf("`", "~"),
  "markdown.listIndent": oneOf("one", "tab", "mixed"),
  "docx.referenceDoc": text,
  "docx.styleMap": [
    (v) => typeof v === "object" && v !== null && !Array.isArray(v) && Object.values(v).every((s) => typeof s === "string"),
    'a list of names, such as { "heading:1": "My Heading" }',
  ],
  "docx.onMissingStyle": oneOf("warn", "error", "synthesize"),
  "docx.revisionMode": oneOf("clean", "showInsertions", "showAll"),
  "inference.headings": flag,
  "inference.lists": flag,
  "inference.tables": flag,
  "inference.ambiguityMargin": [(v) => typeof v === "number" && v >= 0 && v <= 1, "a number from 0 to 1"],
};

/** The Word writer looks for some name of its own for every role it knows. */
const isStyleRole = (role: string): boolean => !(role in Object.prototype) && resolveStyle(role, {}, []).wanted !== role;

const isGroup = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Loads the config beside the command, or `{}` when there is none. A wrong value is an error. */
export async function loadConfig(folder: string, warn: (message: string) => void): Promise<Config> {
  const path = resolve(folder, CONFIG_FILE);
  if (!existsSync(path)) {
    const script = ["ts", "js", "mjs"].map((e) => `markforge.config.${e}`).find((name) => existsSync(resolve(folder, name)));
    if (script) warn(`${script} was not read: MarkForge does not run code to find its settings. Put them in ${CONFIG_FILE}.`);
    return {};
  }

  let raw: unknown;
  try {
    raw = JSON.parse((await readFile(path, "utf8")).replace(/^\uFEFF/, ""));
  // degradation: rethrows
  } catch (error) {
    throw new Error(`${CONFIG_FILE} is not valid JSON: ${(error as Error).message}`);
  }
  if (!isGroup(raw)) throw new Error(`${CONFIG_FILE} must hold one JSON object, starting with {.`);

  const config: Record<string, unknown> = {};
  const ignored: string[] = [];
  const read = (name: string, value: unknown, put: (value: unknown) => void): void => {
    const check = Object.hasOwn(SETTINGS, name) ? SETTINGS[name] : undefined;
    if (check === undefined) ignored.push(name);
    else if (!check[0](value)) throw new Error(`${CONFIG_FILE}: "${name}" is ${JSON.stringify(value)}, and must be ${check[1]}.`);
    else put(value);
  };
  for (const [key, value] of Object.entries(raw)) {
    if (key === "$schema") continue;
    if (!isGroup(value)) {
      read(key, value, (v) => (config[key] = v));
      continue;
    }
    const group: Record<string, unknown> = {};
    for (const [inner, v] of Object.entries(value)) read(`${key}.${inner}`, v, (ok) => (group[inner] = ok));
    if (Object.keys(group).length > 0) config[key] = group;
  }
  const loaded = config as Config;
  if (loaded.docx?.styleMap !== undefined) {
    const entries = Object.entries(loaded.docx.styleMap);
    ignored.push(...entries.filter(([role]) => !isStyleRole(role)).map(([role]) => `docx.styleMap.${role}`));
    // `check --reference-doc` prints a blank for each style the template lacks.
    loaded.docx.styleMap = Object.fromEntries(entries.filter(([, name]) => name !== ""));
  }
  // Read but not acted on, so not worth a warning: the model layer is only ever turned on by --llm.
  const notable = ignored.filter((name) => name !== "llm.enabled" || (raw as { llm: { enabled: unknown } }).llm.enabled === true);
  if (notable.length > 0) warn(`${CONFIG_FILE}: these settings have no effect and were ignored: ${notable.join(", ")}.`);

  if (loaded.docx?.referenceDoc !== undefined) {
    loaded.docx.referenceDoc = resolve(dirname(path), loaded.docx.referenceDoc);
    // The file may have come with the document. See `isNetworkPath` for what opening one gives away.
    if (isNetworkPath(loaded.docx.referenceDoc) && !isNetworkPath(resolve(folder))) {
      throw new Error(`${CONFIG_FILE}: "docx.referenceDoc" is on another computer, which a settings file may not ask for. Copy the file here, or name it yourself with --reference-doc.`);
    }
  }
  return loaded;
}
