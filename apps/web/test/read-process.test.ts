/** The part of the site that reads a stranger's file on our server. */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { strToU8, zipSync } from "fflate";
import { TooSlow } from "@/lib/read-guard";
import { readInProcess } from "@/server/read-process";
import { buildReadWorker } from "../scripts/build-read-worker.mjs";
import { buildPdf, paragraphPage } from "../../../packages/adapters-pdf/test/helpers.js";

let folder: string;
let worker: string;
beforeAll(async () => {
  folder = mkdtempSync(join(tmpdir(), "markforge-read-"));
  worker = join(folder, "read-worker.mjs");
  await buildReadWorker(worker);
}, 60_000);
afterAll(() => rmSync(folder, { recursive: true, force: true }));

const workbook = (rows: number) =>
  zipSync({
    "xl/workbook.xml": strToU8('<workbook><sheets><sheet name="S"/></sheets></workbook>'),
    "xl/worksheets/sheet1.xml": strToU8(`<worksheet><sheetData>${"<row><c><v>7</v></c></row>".repeat(rows)}</sheetData></worksheet>`),
  });

describe("reading in a process of its own", () => {
  it("reads a PDF with its standard fonts, and a workbook", async () => {
    const pdf = await readInProcess(buildPdf([paragraphPage(["\u2022 A line of text."])]), "pdf", 30_000, worker);
    expect(JSON.stringify(pdf.document.body)).toContain("A line of text.");
    expect(pdf.document.body.children[0]).toMatchObject({ type: "list" });
    const sheet = await readInProcess(workbook(3), "xlsx", 30_000, worker);
    expect(JSON.stringify(sheet.document.body)).toContain('"7"');
  });

  it("ends a file that keeps it busy when the time is up, not when the work is done", async () => {
    const hostile = workbook(1_000_000);
    expect(hostile.length).toBeLessThan(200_000);
    const started = Date.now();
    await expect(readInProcess(hostile, "xlsx", 400, worker)).rejects.toThrow(TooSlow);
    expect(Date.now() - started).toBeLessThan(4500);
  });

  it("is what /api/read uses, from the place the site is started in", async () => {
    await buildReadWorker();
    const before = process.cwd();
    process.chdir(fileURLToPath(new URL("..", import.meta.url)));
    try {
      const { POST } = await import("@/app/api/read/route");
      const ask = (body: Uint8Array) =>
        POST(new Request("https://markforge.app/api/read?from=xlsx", { method: "POST", headers: { "sec-fetch-site": "same-origin" }, body: body as Uint8Array<ArrayBuffer> }));
      const good = await ask(workbook(2));
      expect(good.status).toBe(200);
      expect(await good.json()).toMatchObject({ document: { body: { type: "root" } }, diagnostics: expect.any(Array) });
      const bad = await ask(strToU8("nonsense"));
      expect(bad.status).toBe(422);
    } finally {
      process.chdir(before);
    }
  });

  it("outlives a reader that crashes", async () => {
    // What native code does when it is ended at the wrong moment. A thread would take us with it.
    const crashes = join(folder, "crashes.mjs");
    writeFileSync(crashes, 'process.once("message", () => process.abort());');
    await expect(readInProcess(workbook(1), "xlsx", 30_000, crashes)).rejects.toThrow("the reader stopped");
  });

  it("passes on why a file could not be read", async () => {
    await expect(readInProcess(strToU8("nonsense"), "pdf", 30_000, worker)).rejects.toThrow(/PDF/i);
  });
});
