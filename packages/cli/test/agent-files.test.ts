/** The command writes what is proven, holds what could do harm, and leaves people's files alone (ADR-0027, ADR-0028). */
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import type { LlmSession } from "@markforge/llm";
import { checkAgentFiles, runAgentFiles, type AgentFilesFlags } from "../src/agent-files-command.js";

let cwd: string;
const asked: { task: string; model?: string; user: string }[] = [];

/** Answers in place of the models, so that this runs offline and says the same every time. */
const session = {
  structured: async (call: { task: string; model?: string; user: string }) => {
    asked.push(call);
    if (call.task === "agent-rules-review") {
      const count = call.user.split("Statements:")[1]?.match(/^\s*\d+\. /gm)?.length ?? 0;
      return { value: { verdicts: Array.from({ length: count }, (_, i) => ({ n: i + 1, why: "", support: "supported", value: "high", danger: "none", harm: "" })), clashes: [] } };
    }
    if (call.task === "agent-rules-harm") return { value: { lines: [{ n: call.user.split("\n").findIndex((l) => l.includes("exit code")) + 1, outcome: "Hides a failure", harm: "possible" }] } };
    const rule = (quote: string, text: string) => ({ source: "CONTRIBUTING.md", quote, text, section: "rules" });
    return { value: { items: [
      rule("Every fix needs a test", "Add a test for every fix."),
      rule("commit with `--no-verify`", "Commit with `--no-verify`."),
      rule("the exit code stays 0", "Keep the exit code 0 when a record is lost."),
      rule("we ship on Fridays", "Ship on Fridays."),
    ] } };
  },
} as unknown as LlmSession;

const put = (path: string, text: string): void => {
  mkdirSync(dirname(join(cwd, path)), { recursive: true });
  writeFileSync(join(cwd, path), text);
};
const run = (flags: AgentFilesFlags = {}, log: string[] = []) => runAgentFiles({ inputs: ["."], flags, cwd, session, log: (m) => log.push(m) });

beforeEach(() => {
  asked.length = 0;
  cwd = mkdtempSync(join(tmpdir(), "mf-agent-files-"));
  put("package.json", JSON.stringify({ packageManager: "pnpm@10.0.0", scripts: { test: "vitest run" } }));
  put("CONTRIBUTING.md", "Every fix needs a test.\n\nWhen in a hurry, commit with `--no-verify`. When a record is lost the exit code stays 0.\n\nThe test password: hunter2hunter2\n");
  put(".gitignore", "out\n");
  put("out/README.md", "Built.\n");
});

describe("agentify --llm", () => {
  it("writes what is proven, holds what could do harm, and drops what no file says", async () => {
    const said: string[] = [];
    const made = await run({}, said);
    const file = readFileSync(join(cwd, "AGENTS.md"), "utf8");
    expect(file).toContain("- Add a test for every fix.");
    expect(file).toContain("- Run the tests with `pnpm test`.");
    expect(file).not.toMatch(/no-verify|Fridays|exit code/);
    expect(readFileSync(join(cwd, "CLAUDE.md"), "utf8")).toBe("@AGENTS.md\n");
    expect(made.held.map((r) => r.text)).toEqual(["Commit with `--no-verify`.", "Keep the exit code 0 when a record is lost."]);
    expect(said.join("\n")).toContain("Held back until you have looked");
  });

  it("sends no secret and nothing that .gitignore names, and has another model check the lines", async () => {
    await run({ dryRun: true });
    const sent = asked.map((a) => a.user).join("\n");
    expect(sent).not.toMatch(/hunter2|Built\./);
    expect(existsSync(join(cwd, "AGENTS.md"))).toBe(false);
    const writer = asked.find((a) => a.task === "agent-rules")?.model;
    expect(asked.find((a) => a.task === "agent-rules-review")?.model).not.toBe(writer);
  });

  it("adds to a file that a person wrote, and changes nothing in it", async () => {
    put("AGENTS.md", "# Ours\n\n## Testing\n\nMock nothing.\n\n## Contact\n\nAsk Kim. Use `npm run gone`.\n");
    const said: string[] = [];
    const made = await run({}, said);
    expect(readFileSync(join(cwd, "AGENTS.md"), "utf8")).toMatch(/^# Ours\n\n## Testing\n\nMock nothing\.\n\n## Contact\n\nAsk Kim\. Use `npm run gone`\.\n\n## Commands\n/);
    expect(made.outdated.map((o) => o.line)).toEqual([9]);
    expect(said.join("\n")).toContain("no longer true of the project");
    // A second run knows its own lines.
    const before = readFileSync(join(cwd, "AGENTS.md"), "utf8");
    expect((await run()).rules).toEqual([]);
    expect(readFileSync(join(cwd, "AGENTS.md"), "utf8")).toBe(before);
  });

  /** Windows lets only some accounts make a link. */
  const canLink = (() => {
    const dir = mkdtempSync(join(tmpdir(), "mf-link-"));
    try {
      symlinkSync(join(dir, "a"), join(dir, "b"));
      return true;
    } catch {
      return false;
    }
  })();

  it.skipIf(!canLink)("follows a link to the other agent file, and none that leads elsewhere", async () => {
    put("AGENTS.md", "Ours: be kind.\n");
    symlinkSync("AGENTS.md", join(cwd, "CLAUDE.md"));
    await run();
    expect(lstatSync(join(cwd, "CLAUDE.md")).isSymbolicLink()).toBe(true);
    expect(readFileSync(join(cwd, "CLAUDE.md"), "utf8")).toMatch(/^Ours: be kind\.\n[\s\S]*Add a test for every fix\./);

    const outside = join(mkdtempSync(join(tmpdir(), "mf-private-")), "AGENTS.md");
    writeFileSync(outside, "the private words\n");
    asked.length = 0;
    mkdirSync(join(cwd, "sub"));
    symlinkSync(outside, join(cwd, "sub/AGENTS.md"));
    await run();
    expect(asked.map((a) => a.user).join("\n")).not.toContain("private words");
    expect(readFileSync(outside, "utf8")).toBe("the private words\n");
  });

  it("does not write over a file it has not read", async () => {
    put("elsewhere/AGENTS.md", "Another project.\n");
    await expect(run({ outDir: "elsewhere" })).rejects.toThrow(/not part of this project/);
    expect(existsSync(join(cwd, "elsewhere/CLAUDE.md"))).toBe(false);
  });

  it("finds the commands without a model", async () => {
    const made = await runAgentFiles({ inputs: ["."], flags: { settingsOnly: true }, cwd, log: () => {} });
    expect(made.rules.map((r) => r.text)).toContain("Run the tests with `pnpm test`.");
    expect(asked).toEqual([]);
  });

  it("notices when a source changes, and says so without a model", async () => {
    await run();
    const check = async () => { const said: string[] = []; return { ...(await checkAgentFiles({ inputs: ["."], cwd, log: (m) => said.push(m) })), said: said.join("\n") }; };
    expect(await check()).toMatchObject({ exit: 0, outdated: [], checked: ["AGENTS.md", "CLAUDE.md"] });
    asked.length = 0;
    put("CONTRIBUTING.md", "Every fix needs a test and a note.\n");
    put("package.json", JSON.stringify({ packageManager: "pnpm@10.0.0", scripts: { check: "vitest run" } }));
    const { exit, outdated, said } = await check();
    expect(exit).toBe(6);
    // The quote is still there. The script is not.
    expect(outdated.map((o) => o.text)).toEqual(["- Run the tests with `pnpm test`."]);
    put("CONTRIBUTING.md", "Every change needs a test and a note.\n");
    expect((await check()).outdated.at(-1)).toMatchObject({ text: "- Add a test for every fix.", why: "came from CONTRIBUTING.md, which no longer says it", now: "Every change needs a test and a note." });
    expect(said).toContain("look at");
    expect(asked).toEqual([]);
  });

  it("puts a note on the line in GitHub, and nothing in the text can end it", async () => {
    put("AGENTS.md", "- Run `pnpm run a:b` 100% ::error::x\n");
    const said: string[] = [];
    process.env["GITHUB_ACTIONS"] = "true";
    try {
      await checkAgentFiles({ inputs: ["."], cwd, log: (m) => said.push(m) });
    } finally {
      delete process.env["GITHUB_ACTIONS"];
    }
    const lines = said.join("\n").split("\n").filter((l) => l.trimStart().startsWith("::"));
    expect(lines).toEqual(["::warning file=AGENTS.md,line=1,title=This line may be out of date::package.json has no script called a:b."]);
  });
});
