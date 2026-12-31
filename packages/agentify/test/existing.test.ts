/** Agent files that are there already: nothing a person wrote may change (ADR-0028). */
import { describe, expect, it } from "vitest";
import { Checker, addRules, checkProposed, filesOf, filesToSend, outdatedIn, prepareProject, readRecord, recordOf, roomIn, saidIn, writeProject, type ProjectFile, type Rule } from "../src/index.js";
import { loadRegistry } from "../src/registry-node.js";

const file = (path: string, text: string, kind: ProjectFile["kind"] = path.endsWith(".md") ? "document" : "settings"): ProjectFile => ({ path, text, kind, limit: 30_000 });
const rule = (section: Rule["section"], text: string, over: Partial<Rule> = {}): Rule => ({ id: text, section, text, sources: [{ path: "README.md", line: 1, quote: "q" }], from: "model", doubts: [], ...over });
const settings = file("package.json", JSON.stringify({ packageManager: "pnpm@10.0.0", engines: { node: ">=22" }, scripts: { test: "vitest run", "db:check": "x" } }));
const registry = loadRegistry("targets");

const MINE = "# Our project\r\n\r\nIt is old.\r\n\r\n## Dev commands\r\n\r\n* `pnpm test`: all tests\r\n* `pnpm db:check`\r\n\r\n## Testing\r\n\r\nMock nothing.\r\n\r\n```sh\r\n## not a heading\r\n```\r\n\r\n### Data\r\n\r\nKept in `db/`.";

describe("adding to a file that is there", () => {
  it("puts each line under its heading and changes nothing else", () => {
    const { text, added } = addRules(MINE, [rule("commands", "Lint with `pnpm lint`."), rule("testing", "Every fix needs a test."), rule("pullRequests", "One change each.")]);
    const lines = text.split("\r\n");
    expect(added.map((n) => lines[n - 1])).toEqual(["* Lint with `pnpm lint`.", "- Every fix needs a test.", "## Pull requests", "- One change each."]);
    expect(lines[lines.indexOf("* `pnpm db:check`") + 1]).toBe("* Lint with `pnpm lint`.");
    expect(lines.indexOf("- Every fix needs a test.")).toBeGreaterThan(lines.indexOf("## not a heading"));
    expect(lines.indexOf("- Every fix needs a test.")).toBeLessThan(lines.indexOf("### Data"));
    expect(text.endsWith("## Pull requests\r\n\r\n- One change each.\r\n")).toBe(true);
    // Every line of the original is there, in its order.
    let at = -1;
    for (const l of MINE.split("\r\n")) expect((at = lines.indexOf(l, at + 1))).toBeGreaterThanOrEqual(0);
    expect(text).not.toMatch(/[^\r]\n/);
  });

  it("gives back the same bytes when there is nothing to add", () => {
    for (const t of [MINE, "", "a", "a\n", "a\r\n\r\n"]) expect(addRules(t, [])).toEqual({ text: t, added: [] });
  });

  it("takes out only the lines a person chose", () => {
    expect(addRules("a\nb\nc\n", [], new Set([2])).text).toBe("a\nc\n");
  });
});

describe("the two files", () => {
  const write = () => "NEW\n";
  const made = (...existing: ProjectFile[]) => Object.fromEntries(filesOf("", [rule("rules", "Be kind.")], existing, write).map((f) => [f.path, f.content]));

  it("are new, or lead to each other, and lose nothing", () => {
    expect(made()).toEqual({ "AGENTS.md": "NEW\n", "CLAUDE.md": "@AGENTS.md\n" });
    expect(made(file("AGENTS.md", "Mine.\n"), file("CLAUDE.md", "@AGENTS.md\n"))).toEqual({ "AGENTS.md": "Mine.\n\n## Rules\n\n- Be kind.\n" });
    expect(made(file("CLAUDE.md", "Mine.\n"))).toEqual({ "AGENTS.md": "Mine.\n\n## Rules\n\n- Be kind.\n", "CLAUDE.md": "@AGENTS.md\n" });
    expect(made(file("AGENTS.md", "One.\n"), file("CLAUDE.md", "Two.\n"))["CLAUDE.md"]).toBe("@AGENTS.md\n\nTwo.\n");
    expect(made(file("AGENTS.md", "One.\n"), file("CLAUDE.md", "Two.\n@AGENTS.md\n"))["CLAUDE.md"]).toBeUndefined();
  });

  it("stay the same as each other when one may be a link", () => {
    const both = made(file("AGENTS.md", "Same.\n"), file("CLAUDE.md", "Same.\n"));
    expect(both["AGENTS.md"]).toBe(both["CLAUDE.md"]);
    expect(both["CLAUDE.md"]).toContain("Same.");
  });
});

describe("what is known already", () => {
  const readme = file("README.md", "Every fix needs a test that fails without it. Never edit `src/generated`.\n");
  const theirs = file("AGENTS.md", "## Commands\n\n- `pnpm test` runs everything\n\n## Rules\n\n- A fix needs a test that fails without the fix.\n");
  const project = prepareProject([settings, readme, theirs], ["package.json", "README.md", "AGENTS.md", "src/generated/a.ts"]);

  it("is not proposed again, and still shown to the model", () => {
    const { rules, dropped } = checkProposed(project, [
      { section: "testing", source: "README.md", quote: "Every fix needs a test that fails without it", text: "Every fix needs a test that fails without it." },
      { section: "rules", source: "README.md", quote: "Never edit src/generated", text: "Never edit `src/generated`." },
    ]);
    expect(rules.map((r) => r.text)).toEqual(expect.arrayContaining(["Never edit `src/generated`.", "Use Node.js `>=22`."]));
    expect(rules.map((r) => r.text).join()).not.toMatch(/pnpm test|fix needs/);
    expect(dropped.filter((d) => d.why === "known")).toHaveLength(2);
    expect(filesToSend(project)[0]?.path).toBe("AGENTS.md");
    expect(roomIn(project)).toBe(38);
  });

  it("is no source: a rule is not proven by the file it would go into", () => {
    expect(checkProposed(project, [{ section: "rules", source: "AGENTS.md", quote: "runs everything", text: "Something else entirely here." }]).dropped[0]?.why).toBe("noQuote");
  });
});

describe("nearly the same words", () => {
  const known = saidIn(["- Never commit directly to `main`.\n- Never edit `src/generated`.\n- Every fix needs a test.\n- Run `pnpm lint:fix` first.\n"]);
  it.each(["Never commit straight to `main`.", "Every bug fix needs a test."])("are not said again: %s", (text) => expect(known(rule("rules", text))).toBe(true));
  it.each(["Never edit `src/legacy`.", "Never push tags to `main` without a release note.", "Every endpoint needs a story."])("are something else: %s", (text) => expect(known(rule("rules", text))).toBe(false));
  it("does not take one command for another", () => expect(known(rule("commands", "Lint with `pnpm lint`."))).toBe(false));
});

describe("lines that no longer fit", () => {
  const readme = file("README.md", "Every new endpoint needs two reviews and a test.\n");
  const theirs = file("AGENTS.md", "# Rules\n\n- Run `pnpm run lint:all` first.\n- Use Node 18.\n- Install with `npm install`.\n- Every endpoint needs one review.\n- Kept by hand.\n\n```sh\npnpm run gone   # old\npnpm test\n```\n");
  const project = prepareProject([settings, readme, theirs], ["package.json", "README.md", "AGENTS.md"]);
  const record = recordOf([{ path: "AGENTS.md", rules: [rule("rules", "Every endpoint needs one review.", { sources: [{ path: "README.md", line: 1, quote: "Every new endpoint needs one review and a test" }] })] }]);

  it("are named with the reason, and with what the source says now", () => {
    const found = outdatedIn(theirs, new Checker(project), project, record);
    expect(found.map((o) => [o.line, o.why])).toEqual([
      [3, "package.json has no script called lint:all"], [4, "says 18, and package.json says >=22"], [5, "says npm, and the project uses pnpm"], [6, "came from README.md, which no longer says it"], [10, "package.json has no script called gone"],
    ]);
    expect(found[3]?.now).toBe("Every new endpoint needs two reviews and a test.");
  });

  it("compares its own commands and versions with the settings of today", () => {
    const old = recordOf([{ path: "AGENTS.md", rules: [rule("commands", "Lint with `pnpm lint`.", { from: "settings" }), rule("environment", "Use Node.js `>=22.1`.", { from: "settings" }), rule("commands", "Run the tests with `pnpm test`.", { from: "settings" })] }]);
    const found = outdatedIn(file("AGENTS.md", "- Lint with `pnpm lint`.\n- Use Node.js `>=22.1`.\n- Run the tests with `pnpm test`.\n"), new Checker(project), project, old);
    expect(found.map((o) => [o.line, o.now])).toEqual([[1, undefined], [2, "Use Node.js `>=22`."]]);
  });

  it("notice a tool or a framework that the project has left behind", () => {
    const python = prepareProject([file("pyproject.toml", '[project]\ndependencies = ["fastapi"]\n[tool.ruff]\n')], ["pyproject.toml"]);
    const why = (line: string) => outdatedIn(file("AGENTS.md", `${line}\n`), new Checker(python), python).map((o) => o.why);
    expect(why("- Run `tox` before you push.")).toEqual(["no settings file of the project names tox"]);
    expect(why("- `server/`: the web server (Flask)")).toEqual(["says Flask, and the project's settings name FastAPI"]);
    expect(why("- Lint with `ruff check`. The server is FastAPI.")).toEqual([]);
  });

  it("claims nothing about a source it has not read", () => {
    const from = (source: string) => recordOf([{ path: "AGENTS.md", rules: [rule("rules", "Kept by hand.", { sources: [{ path: source, line: 1, quote: "kept by the hands of many" }] })] }]);
    const seen = (tree: string[], source: string) => outdatedIn(file("AGENTS.md", "- Kept by hand.\n"), new Checker(project), { ...project, tree }, from(source)).map((o) => o.why);
    expect(seen(["docs/long.md"], "docs/long.md")).toEqual([]);
    expect(seen([], "docs/long.md")).toEqual(["came from docs/long.md, which is not there any more"]);
  });

  it("reads its record back, and none that is broken", () => {
    expect(readRecord(JSON.stringify(record))).toEqual(record);
    for (const bad of ["", "null", "[]", '{"version":2,"rules":[]}', '{"version":1,"rules":{}}']) expect(readRecord(bad)).toBeUndefined();
    expect(readRecord('{"version":1,"rules":[null,{"file":1}]}')?.rules).toEqual([]);
  });
});

describe("a project of several packages", () => {
  const tree = ["package.json", "packages/web/package.json", "packages/web/CONTRIBUTING.md", "packages/api/package.json", "README.md"];
  const web = file("packages/web/CONTRIBUTING.md", "Pages live in app. Use the design tokens. Check it on a phone. ");
  const say = (source: string, quote: string, text: string) => ({ section: "rules", source, quote, text });
  const project = prepareProject([settings, web, file("README.md", "Ask before you add a dependency.")], tree);

  it("keeps the rules of one package in its own file", () => {
    const { rules } = checkProposed(project, [
      say(web.path, "Pages live in app", "Put pages in the app folder."), say(web.path, "Use the design tokens", "Use the design tokens for colours."), say(web.path, "Check it on a phone", "Check every page on a phone."), say("README.md", "Ask before you add a dependency", "Ask before you add a dependency."),
    ]);
    expect(rules.filter((r) => r.folder === "packages/web")).toHaveLength(3);
    const { files, record, passed } = writeProject(rules, project, { registry });
    expect(passed).toBe(true);
    expect(files.map((f) => f.path)).toEqual(["AGENTS.md", "CLAUDE.md", "packages/web/AGENTS.md", "packages/web/CLAUDE.md"]);
    expect(files[2]?.content).toMatch(/^These rules are for this folder\.[\s\S]*- Check every page on a phone\./);
    expect(files[0]?.content).not.toContain("phone");
    expect(record.rules.map((r) => r.file)).toContain("packages/web/AGENTS.md");
  });

  it("makes no file for a rule or two", () => {
    expect(checkProposed(project, [say(web.path, "Pages live in app", "Put pages in the app folder.")]).rules.every((r) => r.folder === undefined)).toBe(true);
  });
});
