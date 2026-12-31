/**
 * `markforge init` — scaffold config, a reference document pointer, and lint config (SPEC §8).
 *
 * `--print-config` prints the settings in effect in this folder, the config file laid over the
 * defaults, instead of writing anything. Command line options win over both.
 *
 * The command refuses to overwrite. Scaffolding is a first-run convenience, and a first-run
 * convenience that silently replaces a configured project is a data-loss bug wearing a helpful
 * face.
 */
import { writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { CONFIG_FILE, loadConfig, type Config } from "./config.js";

export interface InitFlags {
  printConfig?: boolean;
  force?: boolean;
  json?: boolean;
}

/**
 * The scaffolded config: the settings people change, at their defaults. Each one works, because
 * a setting that is written for the user and then ignored is a trap (see `config.ts`).
 *
 * No `referenceDoc`: there is no file to point at until the user has one, and naming a missing
 * one would make every conversion fail.
 */
export const DEFAULT_CONFIG = {
  strict: false,
  markdown: { flavor: "gfm" },
  docx: { styleMap: {}, onMissingStyle: "synthesize" },
  inference: { headings: true, lists: true, tables: true, ambiguityMargin: 0.15 },
} as const satisfies Config;

/**
 * The markdownlint config, matching what `@markforge/render-md` already satisfies.
 *
 * Each disabled rule conflicts with a decision recorded elsewhere rather than being one the
 * configuration could not meet — ADR-0006 lists them, and `MD029` is the interesting one: it
 * renumbers every ordered list from 1, which would destroy the `restartsAt` the IR carries so
 * that a list starting at 7 survives a round trip.
 */
export const DEFAULT_LINT_CONFIG = {
  default: true,
  MD013: false,
  MD024: false,
  MD025: false,
  MD029: false,
  MD033: false,
  MD040: false,
  MD041: false,
};

export interface InitResult {
  ok: boolean;
  written: string[];
  skipped: string[];
}

export async function runInit(
  cwd: string,
  flags: InitFlags,
): Promise<{ result: InitResult; text: string }> {
  if (flags.printConfig) {
    const own = await loadConfig(cwd, (message) => process.stderr.write(`markforge: ${message}\n`));
    const resolved = {
      ...DEFAULT_CONFIG,
      ...own,
      markdown: { ...DEFAULT_CONFIG.markdown, ...own.markdown },
      docx: { ...DEFAULT_CONFIG.docx, ...own.docx },
      inference: { ...DEFAULT_CONFIG.inference, ...own.inference },
    };
    const text = `${JSON.stringify(resolved, null, 2)}\n`;
    return { result: { ok: true, written: [], skipped: [] }, text };
  }

  const files: Array<[string, string]> = [
    [CONFIG_FILE, `${JSON.stringify(DEFAULT_CONFIG, null, 2)}\n`],
    [".markdownlint.jsonc", `${JSON.stringify(DEFAULT_LINT_CONFIG, null, 2)}\n`],
  ];

  const written: string[] = [];
  const skipped: string[] = [];
  for (const [name, content] of files) {
    const path = join(cwd, name);
    if (existsSync(path) && flags.force !== true) {
      skipped.push(name);
      continue;
    }
    await writeFile(path, content, "utf8");
    written.push(name);
  }

  const lines: string[] = [];
  for (const w of written) lines.push(`wrote   ${w}`);
  for (const s of skipped) lines.push(`skipped ${s} (already exists; pass --force to overwrite)`);
  if (written.length > 0) {
    lines.push("");
    lines.push("To use your own Word file as the style, add its path as `docx.referenceDoc`, then run");
    lines.push("  markforge check --reference-doc <path>");
    lines.push("which lists the styles it has and prints a `docx.styleMap` to fill in.");
  }

  return {
    // Skipping is not failure: a project that already has a config is the common case, and
    // exiting non-zero for it would make `init` unusable in a script.
    result: { ok: true, written, skipped },
    text: `${lines.join("\n")}\n`,
  };
}
