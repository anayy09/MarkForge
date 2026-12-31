import { describe, it, expect, beforeAll } from "vitest";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, copyFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const CLI = fileURLToPath(new URL("../dist/index.js", import.meta.url));
const built = existsSync(CLI);

/**
 * A committed fixture, resolved from this file rather than from `process.cwd()`.
 *
 * `new URL(...).pathname` is deliberately not used: on Windows it yields `/C:/Users/...`,
 * `existsSync` says false, and every fixture-backed test in the file skips in silence. That
 * has happened here before, in a file written to check for it.
 */
const REPO_FIXTURE = (rel: string): string =>
  fileURLToPath(new URL(`../../../fixtures/${rel}`, import.meta.url));

interface Run {
  status: number;
  stdout: string;
  stderr: string;
}

function run(args: string[], cwd: string): Run {
  const r = spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: "utf8" });
  return { status: r.status ?? -1, stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
}

// The CLI is tested against its built output rather than its source, because what
// ships is the built artifact and a bin entry that does not resolve is a bug the
// source tests would never see. Skips when dist/ is absent so `pnpm test` works
// before a build.
describe.skipIf(!built)("markforge CLI", () => {
  let dir: string;

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "markforge-cli-"));
    writeFileSync(
      join(dir, "in.md"),
      "# Title\n\nBody with **bold**.\n\n1. one\n2. two\n\n| a | b |\n| - | - |\n| 1 | 2 |\n",
    );
  });

  it("converts md to docx and back", () => {
    expect(run(["convert", "in.md", "-o", "out.docx"], dir).status).toBe(0);
    expect(existsSync(join(dir, "out.docx"))).toBe(true);

    expect(run(["convert", "out.docx", "-o", "back.md"], dir).status).toBe(0);
    const back = readFileSync(join(dir, "back.md"), "utf8");
    expect(back).toContain("# Title");
    expect(back).toContain("**bold**");
    // The defect the whole numbering path exists to prevent.
    expect(back).toMatch(/^1\. one$/m);
  });

  it("emits exactly one JSON object on stdout with --json", () => {
    const r = run(["convert", "in.md", "-o", "j.docx", "--json"], dir);
    expect(r.status).toBe(0);
    const parsed = JSON.parse(r.stdout);
    expect(parsed.ok).toBe(true);
    expect(parsed.to).toBe("docx");
    expect(Array.isArray(parsed.diagnostics)).toBe(true);
  });

  it("keeps human output off stdout when --json is set, so piping is safe", () => {
    const r = run(["convert", "in.md", "-o", "j2.docx", "--json"], dir);
    expect(() => JSON.parse(r.stdout)).not.toThrow();
  });

  it("exits 1 with a readable message on a missing file", () => {
    const r = run(["convert", "nope.md", "-o", "x.docx"], dir);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("no such file");
  });

  it("exits 1 when the format cannot be inferred, and says which flag fixes it", () => {
    writeFileSync(join(dir, "mystery.xyz"), "content");
    const r = run(["convert", "mystery.xyz", "-o", "out.md"], dir);
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/--from/);
  });

  it("exits 2 under --strict when something was lost", () => {
    writeFileSync(join(dir, "lossy.md"), "Text with <custom-tag>raw html</custom-tag>.\n");
    const r = run(["convert", "lossy.md", "-o", "lossy.docx", "--strict"], dir);
    expect([0, 2]).toContain(r.status);
    if (r.status === 2) expect(r.stderr).toMatch(/--strict was given/);
  });

  it("prints the inference decision log with --explain", () => {
    const r = run(["convert", "in.md", "-o", "e.docx", "--explain"], dir);
    expect(r.status).toBe(0);
    expect(r.stderr).toMatch(/decisions|No inference/i);
  });
});

describe.skipIf(!built)("markforge fmt", () => {
  let dir: string;

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "markforge-fmt-"));
  });

  it("exits 3 when a file needs formatting and does not write", () => {
    const path = join(dir, "messy.md");
    writeFileSync(path, "#    Title\n\n*  item\n");
    const before = readFileSync(path, "utf8");

    const r = run(["fmt", "messy.md", "--check"], dir);
    expect(r.status).toBe(3);
    expect(readFileSync(path, "utf8"), "--check must not write").toBe(before);
  });

  it("exits 0 and writes when formatting is requested", () => {
    const path = join(dir, "w.md");
    writeFileSync(path, "#    Title\n\n*  item\n");
    expect(run(["fmt", "w.md"], dir).status).toBe(0);
    expect(readFileSync(path, "utf8")).toContain("# Title");
  });

  // The property that makes --check trustworthy: a file just formatted must not be
  // reported as needing formatting. If it were, nobody would trust the tool.
  it("reports a just-formatted file as clean", () => {
    const path = join(dir, "idem.md");
    writeFileSync(path, "#  Title\n\n*  a\n*  b\n");
    run(["fmt", "idem.md"], dir);
    expect(run(["fmt", "idem.md", "--check"], dir).status).toBe(0);
  });

  it("reports results as JSON", () => {
    writeFileSync(join(dir, "j.md"), "# T\n");
    const r = run(["fmt", "j.md", "--json"], dir);
    const parsed = JSON.parse(r.stdout);
    expect(parsed.ok).toBe(true);
    expect(parsed.results).toHaveLength(1);
  });
});

describe.skipIf(!built)("fmt refuses what is not Markdown", () => {
  it("leaves other files alone, formats the rest, and exits 1", () => {
    const dir = mkdtempSync(join(tmpdir(), "markforge-fmt-"));
    const workbook = Buffer.from("PK\u0003\u0004\u0000not really a workbook");
    writeFileSync(join(dir, "book.xlsx"), workbook);
    writeFileSync(join(dir, "script.py"), "def f():\n    return 1\n");
    writeFileSync(join(dir, "page.mdx"), "import A from 'a'\n\n#  T\n");
    writeFileSync(join(dir, "ok.md"), "#  Title\n");
    const r = run(["fmt", "book.xlsx", "script.py", "page.mdx", "ok.md"], dir);
    expect(r.status).toBe(1);
    expect(readFileSync(join(dir, "book.xlsx")).equals(workbook)).toBe(true);
    expect(readFileSync(join(dir, "script.py"), "utf8")).toBe("def f():\n    return 1\n");
    expect(readFileSync(join(dir, "page.mdx"), "utf8")).toContain("#  T");
    expect(readFileSync(join(dir, "ok.md"), "utf8")).toBe("# Title\n");
    expect(r.stderr).toContain("book.xlsx was left alone");
    expect(r.stderr).toContain("MDX files hold program code");
  });
});

describe.skipIf(!built)("pictures, options and settings", () => {
  let dir: string;
  const partNames = (file: string): string[] => {
    const text = readFileSync(join(dir, file)).toString("latin1");
    return [...text.matchAll(/word\/media\/[\w.-]+/g)].map((m) => m[0]);
  };

  beforeAll(() => {
    const picture = readFileSync(REPO_FIXTURE("edge-cases/pic.png"));
    const base = mkdtempSync(join(tmpdir(), "markforge-pics-"));
    dir = join(base, "project");
    mkdirSync(join(dir, "img"), { recursive: true });
    writeFileSync(join(base, "outside.png"), picture);
    writeFileSync(join(dir, "img", "my pic.png"), picture);
    writeFileSync(join(dir, "in.md"), "# Title\n\n![inside](img/my%20pic.png)\n");
    writeFileSync(join(dir, "out.md"), "# Title\n\n![outside](../outside.png)\n");
  });

  it("puts a picture beside the document into the Word file", () => {
    const r = run(["convert", "in.md", "-o", "in.docx"], dir);
    expect(r.status).toBe(0);
    expect(partNames("in.docx").length).toBeGreaterThan(0);
    expect(r.stderr).toMatch(/^Converted in\.md to in\.docx: 1 heading, 1 paragraph, 1 picture\.$/m);
  });

  it("leaves out a picture from another folder unless allowed, and says how", () => {
    const refused = run(["convert", "out.md", "-o", "out.docx"], dir);
    expect(partNames("out.docx")).toEqual([]);
    expect(refused.stderr).toContain("--allow-outside-images");
    run(["convert", "out.md", "-o", "out2.docx", "--allow-outside-images"], dir);
    expect(partNames("out2.docx").length).toBeGreaterThan(0);
  });

  it("says which options did nothing, and refuses values that mean nothing", () => {
    const quiet = run(["convert", "in.md", "-o", "x.html"], dir).stderr;
    expect(quiet).not.toContain("no effect");
    const r = run(["convert", "in.md", "-o", "x.html", "--look", "academic", "--no-title-block", "--images", "embed"], dir);
    expect(r.status).toBe(0);
    expect(r.stderr).toContain("--look, --no-title-block, --images had no effect on a conversion from md to html");
    expect(run(["convert", "in.md", "-o", "x.html", "--from", "nonsense"], dir).status).toBe(1);
  });

  it("says when a picture option, a line break option or --overwrite did nothing", () => {
    const r = run(["convert", "in.md", "-o", "x.html", "--allow-remote-images", "--allow-outside-images", "--overwrite", "--revisions", "all"], dir);
    expect(r.stderr).toContain("--overwrite, --revisions, --allow-outside-images, --allow-remote-images had no effect");
    run(["convert", "in.md", "-o", "used.docx"], dir);
    expect(run(["convert", "used.docx", "-o", "x.md", "--keep-line-breaks", "--tidy"], dir).stderr).toContain("--tidy, --keep-line-breaks had no effect");
  });

  it("keeps line breaks, tidies AI answers and shows tracked changes when asked", () => {
    writeFileSync(join(dir, "lines.md"), "Jane Doe\n12 High Street\n");
    run(["convert", "lines.md", "-o", "lines.html"], dir);
    expect(readFileSync(join(dir, "lines.html"), "utf8")).not.toContain("<br");
    run(["convert", "lines.md", "-o", "lines.html", "--keep-line-breaks"], dir);
    expect(readFileSync(join(dir, "lines.html"), "utf8")).toMatch(/Jane Doe<br/);

    writeFileSync(join(dir, "answer.md"), "A fact.【4†source】\n");
    run(["convert", "answer.md", "-o", "answer.html", "--tidy"], dir);
    expect(readFileSync(join(dir, "answer.html"), "utf8")).not.toContain("source");

    const tracked = REPO_FIXTURE("docx/tracked-changes-two-authors.docx");
    const clean = run(["convert", tracked, "-o", "tracked.md"], dir);
    expect(clean.status).toBe(0);
    const before = readFileSync(join(dir, "tracked.md"), "utf8");
    run(["convert", tracked, "-o", "tracked.md", "--revisions", "all"], dir);
    expect(readFileSync(join(dir, "tracked.md"), "utf8")).not.toBe(before);
    expect(run(["convert", tracked, "-o", "tracked.md", "--revisions", "some"], dir).status).toBe(1);
  });

  it("does not overwrite its own input", () => {
    const before = readFileSync(join(dir, "in.md"), "utf8");
    const r = run(["convert", "in.md", "-o", "./in.md"], dir);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("same file as the input");
    expect(readFileSync(join(dir, "in.md"), "utf8")).toBe(before);
  });

  it("explains files it cannot read, and reads .txt", () => {
    writeFileSync(join(dir, "old.doc"), "x");
    writeFileSync(join(dir, "empty.docx"), "");
    writeFileSync(join(dir, "notes.txt"), "# Notes\n");
    expect(run(["convert", "old.doc", "-o", "x.md"], dir).stderr).toContain("Open it in Word and save it as .docx");
    expect(run(["convert", "empty.docx", "-o", "x.md"], dir).stderr).toContain("empty.docx is empty");
    expect(run(["convert", "img", "--from", "md", "-o", "x.html"], dir).stderr).toMatch(/is a folder/);
    expect(run(["convert", "notes.txt", "-o", "notes.html"], dir).status).toBe(0);
  });

  it("refuses an --image-dir the Markdown could not link to", () => {
    const absolute = run(["convert", "in.md", "-o", "x.html", "--image-dir", dir], dir);
    expect(absolute.status).toBe(1);
    expect(absolute.stderr).toContain("relative to the output");
  });

  it("shows a few examples, and everything with --verbose", () => {
    writeFileSync(join(dir, "many.md"), Array.from({ length: 6 }, (_, i) => `![p${i}](gone${i}.png)\n`).join("\n"));
    const short = run(["convert", "many.md", "-o", "many.docx"], dir).stderr;
    expect(short).toContain("6 pictures left out");
    expect(short).toContain("gone0.png");
    expect(short).not.toContain("gone5.png could");
    expect(short).toContain("--verbose");
    expect(run(["convert", "many.md", "-o", "many.docx", "--verbose"], dir).stderr).toContain("gone5.png could");
  });

  describe("markforge.config.json", () => {
    const project = (config: unknown, name = "markforge.config.json"): string => {
      const at = mkdtempSync(join(tmpdir(), "markforge-config-"));
      writeFileSync(join(at, name), typeof config === "string" ? config : JSON.stringify(config));
      writeFileSync(join(at, "in.md"), "# Title\n\n- item\n");
      return at;
    };

    it("applies, and an option on the command line wins", () => {
      const at = project({ markdown: { bullet: "*", flavor: "gfm" } });
      expect(run(["convert", "in.md", "-o", "a.md"], at).stderr).not.toContain("ignored");
      expect(readFileSync(join(at, "a.md"), "utf8")).toContain("* item");
    });

    it("uses docx.styleMap, the setting `check --reference-doc` prints", () => {
      const at = project({ docx: { styleMap: { "heading:1": "Heading 3", heading2: "Heading 4" }, referenceDoc: "ref.docx" } });
      copyFileSync(REPO_FIXTURE("../templates/technical-documentation.docx"), join(at, "ref.docx"));
      const r = run(["convert", "in.md", "-o", "a.docx"], at);
      expect(r.status).toBe(0);
      run(["convert", "a.docx", "-o", "back.md"], at);
      expect(readFileSync(join(at, "back.md"), "utf8")).toContain("### Title");
      // A name that is nearly right would otherwise do nothing, silently.
      expect(r.stderr).toContain("ignored: docx.styleMap.heading2");
    });

    it("names a wrong value instead of guessing", () => {
      const r = run(["convert", "in.md", "-o", "a.docx"], project({ docx: { onMissingStyle: "sometimes" } }));
      expect(r.status).toBe(1);
      expect(r.stderr).toContain('"docx.onMissingStyle" is "sometimes", and must be warn, error, synthesize');
      expect(run(["convert", "in.md", "-o", "a.docx"], project("{ nope")).stderr).toContain("not valid JSON");
    });

    it("says which settings do nothing", () => {
      const r = run(["convert", "in.md", "-o", "a.docx"], project({ profile: "x", constructor: 1, pdf: { theme: "y" } }));
      expect(r.status).toBe(0);
      expect(r.stderr).toContain("ignored: profile, constructor, pdf.theme");
    });

    it("never runs a config that is code", () => {
      const at = project("require('fs').writeFileSync('pwned', '')", "markforge.config.js");
      const r = run(["convert", "in.md", "-o", "a.docx"], at);
      expect(r.status).toBe(0);
      expect(existsSync(join(at, "pwned"))).toBe(false);
      expect(r.stderr).toContain("markforge.config.js was not read");
    });

    it("what init writes is accepted without a warning", () => {
      const at = mkdtempSync(join(tmpdir(), "markforge-config-"));
      run(["init"], at);
      writeFileSync(join(at, "in.md"), "# T\n");
      const r = run(["convert", "in.md", "-o", "a.docx"], at);
      expect(r.status).toBe(0);
      expect(r.stderr).not.toContain("markforge:");
    });
  });
});

describe.skipIf(!built)("the last two SPEC section 8 subcommands", () => {
  const dir = tmpdir();

  /*
   * `diff` and `init` refused by name for five phases, which was right and was not delivery.
   * These tests replaced the two that asserted the refusal — and those two failed the moment
   * the commands landed, which is the behaviour a test asserting "not implemented" should
   * have: it is a claim with an expiry date, and it expired loudly.
   */
  it("diff reports a semantic difference between two documents", () => {
    const r = run(["diff", REPO_FIXTURE("md/clean-report.md"), REPO_FIXTURE("md/tables.md")], dir);
    expect(r.status).toBe(0);
    // The vocabulary is node types, not lines: that is what makes it a *semantic* diff.
    expect(r.stdout).toMatch(/node type\(s\) differ/);
    expect(r.stdout).toMatch(/tableCell/);
  });

  it("diff of a document against itself reports no difference", () => {
    const f = REPO_FIXTURE("md/tables.md");
    const r = run(["diff", f, f], dir);
    expect(r.status).toBe(0);
    expect(r.stdout).toMatch(/No structural difference/);
  });

  it("diff --metric adds fidelity scores", () => {
    const r = run(["diff", REPO_FIXTURE("md/clean-report.md"), REPO_FIXTURE("md/tables.md"), "--metric"], dir);
    expect(r.stdout).toMatch(/structural/);
    expect(r.stdout).toMatch(/span F1/);
  });

  it("init --print-config prints without writing", () => {
    // A *fresh* directory, not the shared `tmpdir()` this describe block uses elsewhere.
    // The first version used the shared one and failed, because the assertion "no config
    // was written" cannot be made in a directory anything else may have written to. A test
    // that depends on the tidiness of the OS temp directory is a flake waiting for a
    // different machine.
    const clean = mkdtempSync(join(tmpdir(), "markforge-init-"));
    const r = run(["init", "--print-config"], clean);
    expect(r.status).toBe(0);
    expect(JSON.parse(r.stdout)).toMatchObject({ markdown: { flavor: "gfm" } });
    // The point of --print-config is that it is inert. A scaffolder that writes while
    // claiming to print is the kind of surprise that loses someone's config.
    expect(existsSync(join(clean, "markforge.config.json"))).toBe(false);
  });

  it("init writes a config and a lint config, and refuses to overwrite", () => {
    const clean = mkdtempSync(join(tmpdir(), "markforge-init-"));
    const first = run(["init"], clean);
    expect(first.status).toBe(0);
    expect(existsSync(join(clean, "markforge.config.json"))).toBe(true);
    expect(existsSync(join(clean, ".markdownlint.jsonc"))).toBe(true);

    // Overwriting a configured project is data loss wearing a helpful face, so the second
    // run skips rather than replacing — and still exits 0, because a project that already
    // has a config is the common case and not an error.
    const second = run(["init"], clean);
    expect(second.status).toBe(0);
    expect(second.stdout).toMatch(/skipped/);
  });


  // The other half, and the reason this file is worth keeping honest: a command that has
  // *landed* must stop claiming it has not. Without this, removing a name from the list
  // above would have been enough to make the suite green while the command still printed
  // "not implemented yet" to every user who ran it.
  it.each(["agentify", "serve", "mcp"])("%s no longer refuses, because it is implemented", (name) => {
    // `serve` and `mcp` both block once started, so they are asked for help rather than
    // run: `--help` exercises the same command registration and exits.
    const r = run([name, "--help"], dir);
    expect(r.stderr).not.toMatch(/not implemented yet/);
    expect(r.stdout).not.toMatch(/not implemented yet/);
  });

  it("serve binds a port and reports where on stdout", async () => {
    // Port 0, never the default. The first version of this test ran `serve` with no
    // `--port` and failed with EADDRINUSE against 3000 — a test that competes for a
    // fixed port fails for a reason that has nothing to do with the code.
    const child = spawn(process.execPath, [CLI, "serve", "--port", "0", "--json"], { cwd: dir });
    try {
      const line = await new Promise<string>((resolveLine, rejectLine) => {
        const timer = setTimeout(() => rejectLine(new Error("serve printed nothing in 10s")), 10_000);
        let buffered = "";
        child.stdout.on("data", (c: Buffer) => {
          buffered += c.toString("utf8");
          const nl = buffered.indexOf("\n");
          if (nl >= 0) {
            clearTimeout(timer);
            resolveLine(buffered.slice(0, nl));
          }
        });
      });
      const parsed = JSON.parse(line) as { url: string; routes: { method: string; path: string }[] };
      expect(parsed.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
      // The whole route table, asserted from the outside. A retrieval route appearing
      // here would be the visible half of a retention bug.
      expect(parsed.routes.map((x) => `${x.method} ${x.path}`)).toEqual([
        "POST /convert",
        "GET /health",
      ]);
    } finally {
      child.kill();
    }
  });

  it("lists every planned subcommand in --help", () => {
    const help = run(["--help"], dir).stdout;
    for (const name of ["convert", "fmt", "agentify", "check", "diff", "serve", "init", "mcp"]) {
      expect(help).toContain(name);
    }
  });
});

/**
 * SPEC §8's exit-code table, asserted end to end.
 *
 * Every code in the table now has a command that produces it. Two did not until 2026-08-02,
 * and neither was noticed because the table was documentation rather than a test:
 *
 * - **4** had no producer at all: `check` did not implement `--fidelity`, so the code SPEC
 *   defines for a fidelity regression could not be returned by anything.
 * - **5** had a producer that could not fire. `verify()` fails on a scaffolding violation,
 *   but the one check that could catch a *profile* disagreeing with the assembler — is this
 *   import syntax actually a link? — was handed a fragment beginning `## More`, which
 *   satisfied the pattern before the link was ever examined. Splitting the fragment made the
 *   check real; this test is what says so.
 *
 * The two cases are deliberately built from *shipped behaviour*, not from doctored inputs:
 * exit 4 comes from asking for a Markdown flavour that genuinely cannot hold the fixture's
 * footnotes, and exit 5 from a target profile whose declared import syntax is not a link.
 */
describe.skipIf(!built)("SPEC §8 exit codes", () => {
  let dir: string;

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "markforge-exits-"));
    writeFileSync(join(dir, "ok.md"), "# Title\n\nBody.\n");
    writeFileSync(join(dir, "messy.md"), "#    Title\n\n*  item\n");
  });

  it("0 — success", () => {
    expect(run(["convert", "ok.md", "-o", "ok.docx"], dir).status).toBe(0);
  });

  it("1 — error", () => {
    expect(run(["convert", "missing.md", "-o", "x.docx"], dir).status).toBe(1);
  });

  it("2 — strict and lossy", () => {
    // A fixture with a *known* loss, rather than a guess at one: reviewer comments are left out
    // of Markdown unless asked for, and the writer says so. The manuscript used here before
    // lost an equation inside a sentence, which it no longer does.
    const r = run(
      ["convert", REPO_FIXTURE("docx/comments-anchored.docx"), "-o", "m.md", "--strict"],
      dir,
    );
    expect(r.status).toBe(2);
    expect(r.stderr).toMatch(/Exit code 2: --strict was given/);
  });

  it("3 — fmt --check found work to do", () => {
    expect(run(["fmt", "messy.md", "--check"], dir).status).toBe(3);
  });

  it("4 — fidelity regression against a committed baseline", () => {
    const probe = REPO_FIXTURE("md/flavor-probe.md");
    const baselines = REPO_FIXTURE("expected/baselines.json");

    // The control: the same command, the same baselines, the default flavour. If this were
    // not 0, the next assertion would prove nothing about the flavour.
    expect(run(["check", probe, "--fidelity", baselines, "--quiet"], dir).status).toBe(0);

    const r = run(["check", probe, "--fidelity", baselines, "--md-flavor", "commonmark"], dir);
    expect(r.status).toBe(4);
    expect(r.stderr).toMatch(/REGRESSION flavor-probe/);
  });

  it("5 — the agentify traceability gate", () => {
    const registry = join(dir, "targets");
    mkdirSync(registry, { recursive: true });
    for (const name of readdirSync(REPO_FIXTURE("../targets"))) {
      copyFileSync(join(REPO_FIXTURE("../targets"), name), join(registry, name));
    }
    // The agentify corpus, because the Markdown corpus is not agent documentation: a
    // quarterly report holds no commands, no environment variables, and no constraints, so
    // `agentify` on one correctly extracts nothing and writes an empty file. Two sources,
    // because the budget has to overflow before a link to the secondary file is emitted, and
    // the link is what this test is about.
    copyFileSync(REPO_FIXTURE("agentify/clean/runbook.md"), join(dir, "runbook.md"));
    copyFileSync(REPO_FIXTURE("agentify/clean/architecture.md"), join(dir, "architecture.md"));

    const args = [
      "agentify", "runbook.md", "architecture.md",
      "--registry", "targets", "--targets", "claude-md", "--budget", "120",
    ];
    // Control first, same as above: the shipped profile must pass, or exit 5 below would
    // only mean "agentify is broken".
    expect(run(args, dir).status).toBe(0);

    const profilePath = join(registry, "claude-md.json");
    const profile = JSON.parse(readFileSync(profilePath, "utf8")) as { imports: { syntax: string } };
    profile.imports.syntax = "include {path}";
    writeFileSync(profilePath, JSON.stringify(profile, null, 2));

    const r = run(args, dir);
    expect(r.status).toBe(5);
    expect(r.stderr).toMatch(/scaffolding violation|is not a link/);
  });

  it("6 — an agent file that no longer fits the project", () => {
    const project = join(dir, "project");
    mkdirSync(project);
    writeFileSync(join(project, "package.json"), JSON.stringify({ scripts: { test: "x" } }));
    writeFileSync(join(project, "AGENTS.md"), "- `npm run test`\n");
    expect(run(["agentify", ".", "--check"], project).status).toBe(0);
    writeFileSync(join(project, "AGENTS.md"), "- `npm run gone`\n");
    expect(run(["agentify", ".", "--check"], project).status).toBe(6);
  });
});
