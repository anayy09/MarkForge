/** The command writes what is proven, holds what could do harm, and leaves people's files alone (ADR-0027). */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import type { LlmSession } from "@markforge/llm";
import { runAgentFiles, type AgentFilesFlags } from "../src/agent-files-command.js";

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

  it("leaves a file that a person wrote alone, and replaces its own", async () => {
    put("AGENTS.md", "Mine.\n");
    await expect(run()).rejects.toThrow(/AGENTS\.md already exists/);
    expect(readFileSync(join(cwd, "AGENTS.md"), "utf8")).toBe("Mine.\n");
    await run({ outDir: "agent", manifest: "agent/record.json" });
    await expect(run({ outDir: "agent", manifest: "agent/record.json" })).resolves.toMatchObject({ exit: 0 });
  });
});
