/**
 * The helpers that touch the disk and the network for the command line and the servers. Most of
 * these tests are attacks: each one is something a document, a file name or a link could do.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { formatFromPath, imageFolderFor, unknownFormatHelp } from "../src/index.js";
import {
  LimitError,
  createImageResolver,
  createWorkerPool,
  fetchPublicImage,
  formatFile,
  isNetworkPath,
  isPublicAddress,
  printable,
  resolveInside,
  writeConversion,
  writeFileSafely,
} from "../src/node.js";

let base: string;
let root: string;
let outside: string;

beforeAll(() => {
  base = mkdtempSync(join(tmpdir(), "markforge-node-"));
  root = join(base, "root");
  outside = join(base, "outside");
  mkdirSync(join(root, "docs"), { recursive: true });
  mkdirSync(outside);
  writeFileSync(join(outside, "secret.png"), "secret");
  // A junction needs no special rights on Windows; elsewhere the type is ignored.
  symlinkSync(outside, join(root, "link"), "junction");
  symlinkSync(join(base, "nowhere"), join(root, "dangling"), "junction");
});
afterAll(() => rmSync(base, { recursive: true, force: true }));

describe("resolveInside", () => {
  it("accepts existing and new files inside", () => {
    expect(resolveInside(root, "docs")).toBe(join(root, "docs"));
    expect(resolveInside(root, "docs/new/deeper/a.md")).toBe(join(root, "docs", "new", "deeper", "a.md"));
    expect(resolveInside(root, "docs/../a.md")).toBe(join(root, "a.md"));
  });

  it.each(["../outside/secret.png", "docs/../../outside/secret.png", "link/secret.png", "link/new.md", "link/a/b.md", "dangling/x.md", "dangling"])(
    "refuses %s",
    (path) => expect(resolveInside(root, path)).toBeUndefined(),
  );

  it("is not fooled by a folder whose name starts the same", () => {
    expect(resolveInside(root, "../rootless/a.md")).toBeUndefined();
  });
});

describe("writing", () => {
  it("leaves no temporary file behind, on success or failure", async () => {
    const dir = mkdtempSync(join(base, "w-"));
    await writeFileSafely(join(dir, "a.txt"), "one", { overwrite: true });
    await writeFileSafely(join(dir, "a.txt"), "two", { overwrite: true });
    mkdirSync(join(dir, "folder", "inner"), { recursive: true });
    await expect(writeFileSafely(join(dir, "folder"), "x", { overwrite: true })).rejects.toThrow();
    expect(readFileSync(join(dir, "a.txt"), "utf8")).toBe("two");
    expect(readdirSync(dir).sort()).toEqual(["a.txt", "folder"]);
  });

  const conversion = (path: string, content = "new") => ({
    bytes: new TextEncoder().encode("text"),
    assets: [{ path, bytes: new TextEncoder().encode(content), mediaType: "image/png" }],
  });
  const options = (dir: string) => ({ assetRoot: dir, overwriteOutput: true, overwriteAssets: false, overwriteHint: "HINT" });

  it("does not replace someone else's picture, and then writes nothing at all", async () => {
    const dir = mkdtempSync(join(base, "c-"));
    mkdirSync(join(dir, "m"));
    writeFileSync(join(dir, "m", "image1.png"), "mine");
    await expect(writeConversion(join(dir, "a.md"), conversion("m/image1.png"), options(dir))).rejects.toThrow(/HINT/);
    expect(readFileSync(join(dir, "m", "image1.png"), "utf8")).toBe("mine");
    expect(existsSync(join(dir, "a.md"))).toBe(false);
  });

  it("accepts the same picture being there already, so a second run works", async () => {
    const dir = mkdtempSync(join(base, "c-"));
    expect(await writeConversion(join(dir, "a.md"), conversion("m/image1.png"), options(dir))).toEqual(["m/image1.png"]);
    expect(await writeConversion(join(dir, "a.md"), conversion("m/image1.png"), options(dir))).toEqual([]);
  });

  it("refuses a picture path that leads out of the folder", async () => {
    const dir = mkdtempSync(join(base, "c-"));
    await expect(writeConversion(join(dir, "a.md"), conversion("../evil.png"), options(dir))).rejects.toThrow(/outside/);
    expect(existsSync(join(base, "evil.png"))).toBe(false);
  });
});

describe("formatFile never damages what it does not understand", () => {
  const file = (name: string, content: string | Uint8Array): string => {
    const path = join(mkdtempSync(join(base, "f-")), name);
    writeFileSync(path, content);
    return path;
  };
  const utf16 = Buffer.from("\uFEFF#  Title\n\n*  item\n", "utf16le");

  it.each([
    ["book.xlsx", Buffer.from("PK\u0003\u0004 workbook"), /Only \.md and \.markdown/],
    ["script.py", "def f():\n    return 1\n", /Only \.md/],
    ["notes.txt", "#  Title\n", /Only \.md/],
    ["page.mdx", "import X from 'x'\n\n#  Title\n", /MDX/],
    ["utf16.md", utf16, /not UTF-8/],
    ["utf16-no-mark.md", utf16.subarray(2), /UTF-16/],
    ["windows1252.md", Buffer.from("#  T\xedtle caf\xe9\n", "latin1"), /not UTF-8/],
    ["renamed.md", Buffer.from("PK\u0003\u0004\u0000\u0000"), /binary/],
  ])("%s", async (name, content, message) => {
    const path = file(name, content);
    await expect(formatFile(path)).rejects.toThrow(message);
    expect(readFileSync(path).equals(Buffer.from(content))).toBe(true);
  });

  it("formats another extension only when told to, and MDX not even then", async () => {
    const path = file("notes.txt", "#  Title\n");
    expect(await formatFile(path, { forceType: true })).toEqual({ changed: true, diagnostics: [] });
    expect(readFileSync(path, "utf8")).toBe("# Title\n");
    await expect(formatFile(file("a.mdx", "#  T\n"), { forceType: true })).rejects.toThrow(/MDX/);
  });

  it("keeps Windows line endings and the byte order mark", async () => {
    const path = file("a.md", "\uFEFF#  Title\r\n\r\ntext\r\n");
    expect(await formatFile(path)).toEqual({ changed: true, diagnostics: [] });
    expect(readFileSync(path, "utf8")).toBe("\uFEFF# Title\r\n\r\ntext\r\n");
    expect(await formatFile(path)).toEqual({ changed: false, diagnostics: [] });
  });

  it("does not write a file it has no change for", async () => {
    const path = file("a.md", "# Title\n");
    const before = statSync(path).mtimeMs;
    await new Promise((r) => setTimeout(r, 20));
    expect(await formatFile(path)).toEqual({ changed: false, diagnostics: [] });
    expect(statSync(path).mtimeMs).toBe(before);
  });
});

describe("reading pictures a document names", () => {
  const resolver = (extra: Partial<Parameters<typeof createImageResolver>[0]> = {}) =>
    createImageResolver({ folder: join(root, "docs"), boundary: join(root, "docs"), outsideHint: "HINT", ...extra });

  beforeAll(() => {
    writeFileSync(join(root, "docs", "my pic.png"), "pic");
    writeFileSync(join(root, "docs", "100%.png"), "odd");
    writeFileSync(join(root, "above.png"), "above");
    symlinkSync(outside, join(root, "docs", "link"), "junction");
  });
  const read = async (url: string, extra = {}) => {
    const bytes = await resolver(extra)(url);
    return bytes === undefined ? undefined : new TextDecoder().decode(bytes);
  };

  it("finds a file beside the document, with its name encoded or not", async () => {
    expect(await read("my%20pic.png")).toBe("pic");
    expect(await read("./my pic.png?raw=true#x")).toBe("pic");
    expect(await read("100%.png")).toBe("odd");
  });

  it("refuses files elsewhere, however they are reached", async () => {
    for (const url of ["../above.png", "..%2Fabove.png", "%2e%2e/above.png", "link/secret.png", join(outside, "secret.png"), pathToFileURL(join(outside, "secret.png")).href]) {
      await expect(read(url), url).rejects.toThrow(/outside the document's folder\. HINT/);
    }
  });

  it("reads them when the user allows it", async () => {
    expect(await read("../above.png", { boundary: null })).toBe("above");
  });

  it.runIf(process.platform === "win32")("never opens a network share, which would send the user's credentials", async () => {
    await expect(read("\\\\127.0.0.1\\c$\\x.png", { boundary: null })).rejects.toThrow(/network share/);
    await expect(read("file://127.0.0.1/c$/x.png", { boundary: null })).rejects.toThrow(/network share/);
  });

  it("refuses folders, odd addresses and files over the limit", async () => {
    await expect(read(".")).rejects.toThrow(/not a file/);
    await expect(read("ftp://example.com/a.png")).rejects.toThrow(/not a file/);
    await expect(read("missing.png")).rejects.toThrow(/no such file/);
    await expect(read("my%20pic.png", { maxBytes: 2 })).rejects.toThrow(/larger/);
  });

  it("downloads nothing unless asked", async () => {
    expect(await read("https://example.com/a.png")).toBeUndefined();
    expect(await read("//example.com/a.png")).toBeUndefined();
  });
});

describe("downloading pictures", () => {
  it.each([
    "http://example.com/a.png", "https://127.0.0.1/a.png", "https://[::1]/a.png", "https://169.254.169.254/latest/meta-data",
    "https://0x7f.1/a.png", "https://2130706433/a.png", "https://10.0.0.8/a.png", "https://192.168.1.1/a.png", "https://[::ffff:127.0.0.1]/a.png",
  ])("refuses %s before connecting", async (url) => {
    const get = async (): Promise<never> => { throw new Error("CONNECTED"); };
    await expect(fetchPublicImage(url, { maxBytes: 10 }, get)).rejects.toThrow(/only https|private network/);
  });

  it("refuses a name that leads to this machine", async () => {
    await expect(fetchPublicImage("https://localhost:9/a.png", { maxBytes: 10 })).rejects.toThrow(/private network/);
  });

  it("checks where a redirect leads, and gives up on a loop", async () => {
    const to = (location: string) => async () => ({ location });
    await expect(fetchPublicImage("https://example.com/", { maxBytes: 9 }, to("https://169.254.169.254/"))).rejects.toThrow(/private/);
    await expect(fetchPublicImage("https://example.com/", { maxBytes: 9 }, to("http://example.com/"))).rejects.toThrow(/only https/);
    await expect(fetchPublicImage("https://example.com/", { maxBytes: 9 }, to("/again"))).rejects.toThrow(/too many/);
  });

  it("tells public addresses from private ones", () => {
    for (const a of ["93.184.216.34", "8.8.8.8", "2606:4700::1111"]) expect(isPublicAddress(a), a).toBe(true);
    for (const a of ["0.0.0.0", "100.64.0.1", "172.31.0.1", "224.0.0.1", "255.255.255.255", "fe80::1", "fd00::1", "::", "2002:7f00:1::", "64:ff9b::7f00:1", "nonsense"]) {
      expect(isPublicAddress(a), a).toBe(false);
    }
  });
});

describe("work in another process", () => {
  let worker: URL;
  beforeAll(() => {
    const file = join(base, "worker.mjs");
    writeFileSync(file, `import { writeFileSync } from "node:fs";
      process.on("message", ({ job, note }) => {
        if (note) writeFileSync(note, String(process.pid));
        if (job === "loop") for (;;);
        if (job === "crash") process.abort();
        if (job === "print") console.log("noise");
        process.send({ ok: true, value: { pid: process.pid, bytes: new Uint8Array([1, 2]) } });
      });`);
    worker = pathToFileURL(file);
  });
  const isRunning = (pid: number): boolean => {
    try { return process.kill(pid, 0); } catch { return false; }
  };

  it("answers a job that will not end only when its process is gone", async () => {
    const note = join(base, "pid");
    const run = createWorkerPool(worker, { timeoutMs: 5000, maxMemoryMb: 64 });
    await expect(run({ job: "loop", note })).rejects.toThrow(LimitError);
    expect(isRunning(Number(readFileSync(note, "utf8")))).toBe(false);
  });

  it("survives a crash, and keeps a process that did well", async () => {
    const run = createWorkerPool(worker);
    await expect(run({ job: "crash" })).rejects.toThrow(/stopped unexpectedly/);
    const first = await run<{ pid: number; bytes: Uint8Array }>({ job: "print" });
    expect(first.bytes).toEqual(new Uint8Array([1, 2]));
    expect((await run<{ pid: number }>({})).pid).toBe(first.pid);
  });

  it("stops the work of a caller who left", async () => {
    const note = join(base, "pid2");
    const caller = new AbortController();
    const work = createWorkerPool(worker)({ job: "loop", note }, caller.signal);
    while (!existsSync(note) || readFileSync(note, "utf8") === "") await new Promise((r) => setTimeout(r, 20));
    caller.abort();
    await expect(work).rejects.toThrow(/cancelled/);
    expect(isRunning(Number(readFileSync(note, "utf8")))).toBe(false);
  });
});

it("tells a path on another computer from one on this one, and makes names safe to print", () => {
  expect(["\\\\host\\share\\a.docx", "//host/share/a.docx", "\\\\?\\C:\\a"].map(isNetworkPath)).toEqual([true, true, true]);
  expect(["C:\\a.docx", "/home/a", "a\\b"].map(isNetworkPath)).toEqual([false, false, false]);
  expect(printable("a\n::error::b\u001b[2J\u202egpj.exe é 报告.md")).toBe("a?::error::b?[2J?gpj.exe é 报告.md");
});

describe("names", () => {
  it("reads plain text as Markdown and explains what it cannot read", () => {
    expect(formatFromPath("notes.txt")).toBe("md");
    expect(formatFromPath("old.doc")).toBeUndefined();
    expect(unknownFormatHelp("C:\\x\\old.doc")).toBe("old.doc is in a format MarkForge cannot read. Open it in Word and save it as .docx, then try again.");
    expect(unknownFormatHelp("a.constructor")).toMatch(/does not know/);
  });

  it("names the picture folder after the document, in characters a link can hold", () => {
    expect(imageFolderFor("a/b/report.docx")).toBe("report_media");
    expect(imageFolderFor("My report (final).docx")).toBe("My-report-final_media");
    expect(imageFolderFor("..\\..\\evil.docx")).toBe("evil_media");
    expect(imageFolderFor("....docx")).toBe("media");
    expect(imageFolderFor(undefined)).toBe("media");
  });
});
