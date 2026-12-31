/**
 * The GitHub Action's own shell script, run with inputs an outsider could choose. A workflow that
 * passes the names of changed files hands them to whoever opened the pull request. Its `agents` command only gives notes (ADR-0028).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

let action: string;

/** Git's bash on Windows, where a plain `bash` may be the Linux subsystem. */
const BASH = ["C:/Program Files/Git/bin/bash.exe"].find((p) => existsSync(p)) ?? "bash";

/** The `env:` and `run:` of the step that calls markforge. */
function step(): { env: string; script: string } {
  const text = action.slice(action.indexOf("- name: Run markforge"));
  const script = text.slice(text.indexOf("run: |\n") + 7).split("\n").map((l) => l.slice(8)).join("\n");
  return { env: text.slice(text.indexOf("env:"), text.indexOf("run: |")), script };
}

let dir: string;
beforeAll(() => {
  action = readFileSync(fileURLToPath(new URL("../../../action.yml", import.meta.url)), "utf8").replace(/\r\n/g, "\n");
  dir = mkdtempSync(join(tmpdir(), "markforge-action-"));
  mkdirSync(join(dir, "packages/cli/dist"), { recursive: true });
  mkdirSync(join(dir, "docs"));
  // Stands in for the CLI and reports exactly what it was given.
  writeFileSync(join(dir, "packages/cli/dist/index.js"), "console.log('ARGS ' + JSON.stringify(process.argv.slice(2))); process.exit(Number(process.env.FAKE_EXIT ?? 0));");
  for (const name of ["a.md", "b.md", "with space.md"]) writeFileSync(join(dir, "docs", name), "");
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

function run(inputs: Record<string, string>, exit = 0) {
  // What GitHub does before the shell starts: paste every `${{ inputs.x }}` into the text.
  const all: Record<string, string> = { command: "fmt", paths: "docs/a.md", write: "false", strict: "false", ...inputs };
  const paste = (text: string): string => text.replace(/\$\{\{ inputs\.([\w-]+) \}\}/g, (_, name: string) => all[name] ?? "");
  const { env, script } = step();
  const variables = Object.fromEntries(
    [...env.matchAll(/^ {8}([A-Z_]+): (\$\{\{ inputs\.[\w-]+ \}\})$/gm)].map((m) => [m[1]!, paste(m[2]!)]),
  );
  writeFileSync(join(dir, "step.sh"), paste(script));
  writeFileSync(join(dir, "output.txt"), "");
  const result = spawnSync(BASH, ["--noprofile", "--norc", "-eo", "pipefail", "step.sh"], {
    cwd: dir,
    encoding: "utf8",
    env: { ...process.env, ...variables, GITHUB_ACTION_PATH: dir.replace(/\\/g, "/"), GITHUB_OUTPUT: "output.txt", FAKE_EXIT: String(exit), MSYS_NO_PATHCONV: "1" },
  });
  const args = /^ARGS (.*)$/m.exec(result.stdout)?.[1];
  return {
    status: result.status,
    out: result.stdout + result.stderr,
    args: args === undefined ? undefined : (JSON.parse(args) as string[]),
    output: readFileSync(join(dir, "output.txt"), "utf8").trim(),
  };
}

describe("the action's script", () => {
  it("has no input pasted into it", () => {
    expect(step().script).toContain("node ");
    expect(action.split("runs:")[1]!.split(/run: \|/).slice(1).join("").split("- name:")[0]).not.toContain("${{ inputs");
    expect(step().script).not.toContain("${{");
  });

  it.each([
    "docs/$(echo INJECTED>&2).md",
    "docs/$(touch${IFS}pwned).md",
    "docs/`touch pwned`.md",
    "docs/a.md; touch pwned",
    'docs/a.md" ; touch pwned ; "',
    "docs/a.md && touch pwned",
    "docs/a.md\ntouch pwned",
  ])("runs nothing from the file name %j", (paths) => {
    const r = run({ paths });
    expect(r.out.replace(/^ARGS.*$/m, "")).not.toContain("INJECTED");
    expect(existsSync(join(dir, "pwned"))).toBe(false);
    expect(r.args?.slice(0, 3)).toEqual(["fmt", "--check", "--"]);
  });

  it("refuses a command that is not one of the two", () => {
    for (const command of ["fmt; touch pwned", "convert", "$(touch pwned)"]) {
      const r = run({ command });
      expect(r.status).toBe(1);
      expect(r.args).toBeUndefined();
      expect(existsSync(join(dir, "pwned"))).toBe(false);
    }
  });

  it("cannot be handed an option as a file name", () => {
    expect(run({ paths: "--write docs/a.md" }).args).toEqual(["fmt", "--check", "--", "--write", "docs/a.md"]);
  });

  it("still splits lists and expands globs", () => {
    expect(run({ paths: "docs/a.md docs/b.md" }).args?.slice(3)).toEqual(["docs/a.md", "docs/b.md"]);
    expect(run({ paths: "docs/?.md" }).args?.slice(3)).toEqual(["docs/a.md", "docs/b.md"]);
    expect(run({ paths: "docs/with space.md\ndocs/a.md\n" }).args?.slice(3)).toEqual(["docs/with space.md", "docs/a.md"]);
  });

  it("passes on its options and the exit code", () => {
    expect(run({ write: "true" }).args?.slice(0, 2)).toEqual(["fmt", "--write"]);
    expect(run({ command: "check", strict: "true" }).args?.slice(0, 2)).toEqual(["check", "--strict"]);
    const r = run({}, 3);
    expect(r.status).toBe(3);
    expect(r.output).toBe("exit-code=3");
    expect(r.out).toContain("::error::");
  });

  it("compares agent files without a word from outside, and fails only when asked to", () => {
    const r = run({ command: "agents", paths: "$(touch pwned)" }, 6);
    expect(r.args).toEqual(["agentify", ".", "--check"]);
    expect([r.status, r.output]).toEqual([0, "exit-code=6"]);
    expect(run({ command: "agents", strict: "true" }, 6).status).toBe(6);
    expect(run({ command: "agents" }, 1).status).toBe(1);
    expect(existsSync(join(dir, "pwned"))).toBe(false);
  });
});
