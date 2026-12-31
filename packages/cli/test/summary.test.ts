/** What the command line says and refuses, tested without starting it. */
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { ConvertResult, Format } from "@markforge/core";
import type { Diagnostic } from "@markforge/ir";
import { loadConfig } from "../src/config.js";
import { describeConversion } from "../src/summary.js";

const summary = (diagnostics: Partial<Diagnostic>[], to: Format = "md", input = "a.docx"): string =>
  describeConversion(input, "b.md", { document: { body: { type: "root", children: [] } }, diagnostics } as unknown as ConvertResult, [], { to, verbose: false });
const comment = { code: "MF-DOCX-0083", severity: "info", lossy: false, message: "Left out 2 reviewer comments." } as const;

describe("the summary", () => {
  it("names the option that changes a notice, and only where there is one", () => {
    expect(summary([comment])).toContain("Add --keep-comments");
    expect(summary([comment], "html")).not.toContain("comment");
    expect(summary([{ code: "MF-IMAGE-0002", severity: "warning", lossy: true, message: "on the web" }], "docx")).toContain("--allow-remote-images");
    expect(summary([{ code: "MF-RENDER-0004", severity: "warning", lossy: true, message: "Left out text deleted in tracked changes." }])).toContain("--revisions all");
  });

  it("prints a file name and a message as one line each, whatever they hold", () => {
    const text = summary([{ code: "MF-IMAGE-0001", severity: "warning", lossy: true, message: "The picture a\n::error::x\u001b[2J is gone." }], "docx", "a\n::set-env name=X::y.docx");
    expect(text).not.toMatch(/^::/m);
    expect(text).not.toContain("\u001b");
  });
});

describe("the settings file", () => {
  const load = async (config: unknown) => {
    const folder = mkdtempSync(join(tmpdir(), "markforge-config-"));
    writeFileSync(join(folder, "markforge.config.json"), JSON.stringify(config));
    const warnings: string[] = [];
    return { config: await loadConfig(folder, (w) => warnings.push(w)), warnings };
  };

  it("does not call a style ignored that the Word writer uses", async () => {
    const styleMap = { "heading:1": "A", "admonition:note": "B", tableCell: "C", "list:ordered": "D", "toc:2": "E" };
    expect((await load({ docx: { styleMap } })).warnings).toEqual([]);
    expect((await load({ docx: { styleMap: { heading1: "A", constructor: "B" } } })).warnings).toEqual([
      expect.stringContaining("ignored: docx.styleMap.heading1, docx.styleMap.constructor."),
    ]);
  });

  it.runIf(process.platform === "win32").each(["\\\\127.0.0.1\\share\\t.docx", "//127.0.0.1/share/t.docx", "\\\\?\\UNC\\127.0.0.1\\share\\t.docx"])(
    "may not send the user's sign-in to another computer through %s",
    async (referenceDoc) => {
      await expect(load({ docx: { referenceDoc } })).rejects.toThrow(/on another computer/);
    },
  );
});
