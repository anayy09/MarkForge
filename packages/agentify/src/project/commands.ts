/**
 * What the settings files say by themselves: the commands, the versions and the names of settings.
 *
 * No model is needed for this, and nothing here is a guess. A command is named only when the
 * project defines it, or when its own checks run it.
 */
import { ruleId, type ProjectFile, type Rule, type RuleSection } from "./rules.js";

type Task = "install" | "build" | "test" | "lint" | "format" | "formatCheck" | "types" | "analyse" | "check" | "dev" | "generate";

const SAY: Record<Task, (command: string) => string> = {
  install: (c) => `Install dependencies with \`${c}\`.`,
  build: (c) => `Build with \`${c}\`.`,
  test: (c) => `Run the tests with \`${c}\`.`,
  lint: (c) => `Lint with \`${c}\`.`,
  format: (c) => `Format with \`${c}\`.`,
  formatCheck: (c) => `Check the formatting with \`${c}\`.`,
  analyse: (c) => `Run the static analysis with \`${c}\`.`,
  types: (c) => `Check the types with \`${c}\`.`,
  check: (c) => `Run all checks with \`${c}\`.`,
  dev: (c) => `Start it for development with \`${c}\`.`,
  generate: (c) => `Generate code with \`${c}\`.`,
};

/** The names that projects give their tasks. Exact, so that `test:e2e:update` is not "the tests". */
const NAMES: readonly (readonly [Task, RegExp])[] = [
  ["install", /^(?:setup|bootstrap|install[-_]?deps|deps|install[-_]dev|dev[-_]install)$/],
  ["build", /^(?:build|compile|build:all|build[-_]all|amalgamate)$/],
  ["test", /^(?:tests?|test:unit|unit|unit[-_]tests?|test[-_]unit|test:all|test[-_]all)$/],
  ["lint", /^(?:lint|lint:check|linter|clippy)$/],
  ["format", /^(?:format|fmt|(?:format|fmt)[:_-](?:fix|write|all)|prettier|cs|cs[:-]fix|csfix|fix[:-]cs|style)$/],
  ["formatCheck", /^(?:(?:format|fmt)[:_-]check|check[:_-](?:format|fmt)|cs[:-]check|check[:-]cs)$/],
  ["analyse", /^(?:phpstan|psalm|analy[sz]e|stan|static[-_:]analysis|vet|sast)$/],
  ["types", /^(?:type-?check|types|check[-_:]types|type[-_:]check|tsc|mypy|pyright)$/],
  ["check", /^(?:check|checks|verify|ci|validate|pre-?commit|check[-_:]all|precommit)$/],
  ["dev", /^(?:dev|start|serve|watch|run)$/],
  ["generate", /^(?:generate|gen|codegen|generate[-_:]all)$/],
];
const taskNamed = (name: string): Task | undefined => NAMES.find(([, shape]) => shape.test(name.toLowerCase()))?.[0];

export interface Settings {
  /** npm, pnpm, yarn or bun, when the project says which. */
  packageManager?: string;
  /** Names of `package.json` and `composer.json` scripts, of every package. */
  scripts: ReadonlySet<string>;
  /** Targets of a Makefile. */
  targets: ReadonlySet<string>;
  /** Recipes of a justfile. */
  recipes: ReadonlySet<string>;
  /** Single lines that the project's own checks run. */
  ciLines: readonly { path: string; line: number; text: string }[];
  versions: { tool: "node" | "python" | "go" | "rust" | "java" | "ruby" | "php"; range: string; path: string; line: number; quote: string }[];
}

/** By its name, unless what it does says otherwise: a `format` that only looks. */
function taskOf(name: string, body: string): Task | undefined {
  const task = taskNamed(name);
  if (task === "format" && /--check\b|--list-different|--dry-run|(?:^|\s)-l\b|--diff\b/.test(body) && !/--write|--fix/.test(body)) return "formatCheck";
  return task;
}

interface Found {
  task: Task;
  command: string;
  path: string;
  line: number;
  quote: string;
}

/** Only these take a script by its bare name. */
const needsRun = (manager: string | undefined, script: string): boolean =>
  !(manager === "pnpm" || manager === "yarn" || ((manager ?? "npm") === "npm" && /^(?:test|start)$/.test(script)));

/** The indented lines under a task. */
const bodyAfter = (text: string, at: number): string => /^[^\n]*\n((?:[ \t]+[^\n]*(?:\n|$)|\n)*)/.exec(text.slice(at))?.[1] ?? "";

const lineOf = (text: string, at: number): number => text.slice(0, Math.max(0, at)).split("\n").length;
const quoteAt = (text: string, line: number): string => (text.split("\n")[line - 1] ?? "").trim().slice(0, 200);
const nameOf = (path: string): string => path.split("/").pop()!;
const isTop = (path: string): boolean => !path.includes("/");

export function readSettings(files: readonly ProjectFile[], tree: readonly string[] = []): { settings: Settings; rules: Rule[] } {
  const own = files.filter((f) => f.kind === "settings");
  const scripts = new Set<string>();
  const targets = new Set<string>();
  const recipes = new Set<string>();
  const versions: Settings["versions"] = [];
  const oldest: Rule[] = [];
  const found: Found[] = [];
  const at = (f: ProjectFile, needle: string | RegExp): { path: string; line: number; quote: string } => {
    const index = typeof needle === "string" ? f.text.indexOf(needle) : f.text.search(needle);
    const line = lineOf(f.text, index);
    return { path: f.path, line, quote: quoteAt(f.text, line) };
  };

  const ciLines = own.filter((f) => isWorkflow(f.path)).flatMap(runLines);
  const packageManager = managerOf(own, tree, ciLines);

  for (const f of own) {
    const name = nameOf(f.path);
    if (name === "package.json") {
      const json = parse(f.text);
      const defined = objectOf(json?.["scripts"]);
      for (const script of Object.keys(defined)) {
        scripts.add(script);
        // `setup` is as often how the finished product is installed.
        const task = script === "setup" ? undefined : taskOf(script, String(defined[script]));
        if (task && isTop(f.path)) found.push({ task, command: `${packageManager ?? "npm"} ${needsRun(packageManager, script) ? "run " : ""}${script}`, ...at(f, new RegExp(`"${script.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"\\s*:`)) });
      }
      const node = objectOf(json?.["engines"])["node"];
      if (typeof node === "string" && isTop(f.path)) versions.push({ tool: "node", range: node, ...at(f, /"node"\s*:/) });
    } else if (name === "composer.json" && isTop(f.path)) {
      const json = parse(f.text);
      for (const [script, body] of Object.entries(objectOf(json?.["scripts"]))) {
        scripts.add(script);
        const task = taskOf(script, JSON.stringify(body));
        if (task) found.push({ task, command: `composer ${script}`, ...at(f, `"${script}"`) });
      }
      const php = objectOf(json?.["require"])["php"];
      if (typeof php === "string") versions.push({ tool: "php", range: php, ...at(f, /"php"\s*:/) });
      if (json) found.push({ task: "install", command: "composer install", ...at(f, /"require/) });
    } else if (/^(?:GNUm|M|m)akefile$/.test(name)) {
      for (const m of f.text.matchAll(/^([A-Za-z][\w.-]*)(?:\s+[\w.-]+)*\s*:(?!=)/gm)) {
        targets.add(m[1]!);
        const task = taskOf(m[1]!, bodyAfter(f.text, m.index));
        if (task && isTop(f.path)) found.push({ task, command: `make ${m[1]}`, path: f.path, line: lineOf(f.text, m.index), quote: m[0] });
      }
    } else if (/^\.?[Jj]ustfile$/.test(name)) {
      for (const m of f.text.matchAll(/^alias\s+([\w-]+)\s*:=/gm)) recipes.add(m[1]!);
      for (const m of f.text.matchAll(/^@?([A-Za-z][\w-]*)([^\n:=]*):(?!=)/gm)) {
        recipes.add(m[1]!);
        const task = taskOf(m[1]!, bodyAfter(f.text, m.index));
        // A recipe that has to be given something cannot be named by itself.
        if (task && !/(?:^|\s)[\w-]+(?:\s|$)/.test(m[2]!.replace(/\*\S+|\S+=\S+/g, ""))) found.push({ task, command: `just ${m[1]}`, path: f.path, line: lineOf(f.text, m.index), quote: m[0] });
      }
    } else if (name === "pyproject.toml") {
      const m = /^requires-python\s*=\s*["']([^"']+)["']/m.exec(f.text);
      if (m && isTop(f.path)) versions.push({ tool: "python", range: m[1]!, ...at(f, m[0]) });
    } else if (name === "go.mod" && isTop(f.path)) {
      const m = /^go\s+(\d[\d.]*)/m.exec(f.text);
      if (m) versions.push({ tool: "go", range: m[1]!, ...at(f, m[0]) });
    } else if (name === "Cargo.toml" && isTop(f.path)) {
      const m = /^rust-version\s*=\s*["']([^"']+)["']/m.exec(f.text);
      // The oldest version it has to work with, which is often not the one to develop with.
      if (m) oldest.push(settled("environment", `The code has to work with Rust \`${m[1]}\`, the oldest supported version.`, at(f, m[0])));
    } else if (/^rust-toolchain(?:\.toml)?$/.test(name)) {
      const m = /channel\s*=\s*["']([^"']+)["']|^(\d[\d.]*|nightly[\w-]*|stable)$/m.exec(f.text.trim());
      if (m) versions.push({ tool: "rust", range: (m[1] ?? m[2])!, ...at(f, m[1] ?? m[2]!) });
    } else if (/^\.(?:nvmrc|node-version)$/.test(name) && !versions.some((v) => v.tool === "node")) {
      const range = f.text.trim();
      if (/^v?\d/.test(range)) versions.push({ tool: "node", range: range.replace(/^v/, ""), path: f.path, line: 1, quote: range });
    }
  }
  found.push(...fromCi(ciLines));

  const settings: Settings = { ...(packageManager ? { packageManager } : {}), scripts, targets, recipes, ciLines, versions };
  return { settings, rules: [...(found.some((f) => f.task === "install") ? [] : installRule(own, tree, settings)), ...commandRules(found, settings), ...versionRules(versions), ...oldest, ...variableRules(own)] };
}

export const isWorkflow = (path: string): boolean => /^(?:\.github\/workflows\/|\.gitlab-ci|\.circleci\/|azure-pipelines|\.travis)/.test(path);

/** Whether the checks run this command, by itself or with more behind it. */
export function runsInCi(command: string, settings: Settings): boolean {
  const same = (s: string): string => s.replace(/\b(npm|pnpm|yarn|bun) run /g, "$1 ").replace(/\s+/g, " ").trim();
  const wanted = same(command);
  return wanted.length > 3 && settings.ciLines.some((l) => ` ${same(l.text)} `.replace(/[;&|()]/g, " ").replace(/\s+/g, " ").includes(` ${wanted} `));
}

/** The first command for each task, the project's own way of running it before a bare tool. */
function commandRules(found: readonly Found[], settings: Settings): Rule[] {
  const rules: Rule[] = [];
  for (const task of Object.keys(SAY) as Task[]) {
    const mine = found.filter((f) => f.task === task);
    const best = mine.find((f) => runsInCi(f.command, settings) && !isWorkflow(f.path)) ?? mine.find((f) => !isWorkflow(f.path)) ?? mine[0];
    if (best) rules.push(settled("commands", SAY[task](best.command), best, runsInCi(best.command, settings)));
  }
  return rules;
}

function settled(section: RuleSection, text: string, { path, line, quote }: { path: string; line: number; quote: string }, inCi?: boolean): Rule {
  return { id: ruleId(section, text), section, text, sources: [{ path, line, quote }], from: "settings", doubts: [], ...(inCi === undefined ? {} : { runsInCi: inCi }) };
}

/** `run:` lines of a workflow, one command each. Not a full YAML reader: a line it cannot read is left out. */
function runLines(f: ProjectFile): { path: string; line: number; text: string }[] {
  const out: { path: string; line: number; text: string }[] = [];
  const lines = f.text.split("\n");
  let block: number | undefined;
  lines.forEach((raw, i) => {
    const indent = raw.search(/\S/);
    if (block !== undefined) {
      if (indent === -1) return;
      if (indent > block) {
        out.push({ path: f.path, line: i + 1, text: raw.trim().replace(/^-\s+/, "").replace(/\\$/, "").trim() });
        return;
      }
      block = undefined;
    }
    const m = /^(\s*(?:-\s+)?)(?:run|script)\s*:\s*(.*)$/.exec(raw);
    if (m) {
      if (/^[|>]/.test(m[2]!) || m[2] === "") block = m[1]!.length;
      else out.push({ path: f.path, line: i + 1, text: m[2]!.replace(/^(["'])(.*)\1$/, "$2") });
    } else if (/^\s*-\s+["']?(?:[A-Z_]+=\S+\s+)?(?:cargo|go|npm|pnpm|yarn|bun|npx|uv|poetry|python3?|pytest|bundle|rake|composer|php|mvn|\.\/\w+|gradle|make|just|dotnet|mix|swift|cmake|ctest|deno)\s/.test(raw)) {
      // The tasks of a matrix, each run by the same step.
      out.push({ path: f.path, line: i + 1, text: raw.replace(/^\s*-\s+/, "").replace(/^(["'])(.*)\1\s*$/, "$2").trim() });
    } else if (/^\s*-\s+\S/.test(raw) && /^\.(?:gitlab|travis)/.test(f.path)) out.push({ path: f.path, line: i + 1, text: raw.replace(/^\s*-\s+/, "") });
  });
  return out.filter((l) => l.text !== "" && !l.text.startsWith("#") && !/^\$\{\{[^}]*\}\}$/.test(l.text));
}

/** Tools whose plain command everyone knows, when the checks run them and nothing wraps them. */
const TOOL_LINES: readonly (readonly [Task, RegExp])[] = [
  ["install", /^(?:bundle install|composer install|pip install -r)\b[^|;&]*$/],
  ["test", /^(?:(?:uv run|poetry run|hatch run|python3? -m|bundle exec)\s+)?(?:pytest|rspec|unittest discover)\b[^|;&$]*$|^cargo (?:test|nextest run)\b[^|;&$]*$|^go test\b[^|;&$]*$|^\.?\/?(?:gradlew|mvnw) (?:test|check|verify)\b[^|;&$]*$|^(?:mvn|gradle) (?:test|verify|check)\b[^|;&$]*$|^ctest\b[^|;&$]*$|^(?:vendor\/bin\/)?phpunit\b[^|;&$]*$|^swift test\b[^|;&$]*$|^mix test\b[^|;&$]*$|^dotnet test\b[^|;&$]*$|^tox\b[^|;&$]*$/],
  ["build", /^(?:cargo build|go build|\.?\/?gradlew (?:build|assemble)|\.?\/?mvnw (?:package|compile)|mvn (?:package|compile)|swift build|dotnet build|cmake --build)\b[^|;&$]*$/],
  ["lint", /^(?:(?:uv run|poetry run|hatch run|python3? -m|bundle exec)\s+)?(?:ruff check|flake8|pylint|rubocop)\b[^|;&$]*$|^cargo clippy\b[^|;&$]*$|^golangci-lint run\b[^|;&$]*$|^go vet\b[^|;&$]*$/],
  ["format", /^(?:(?:uv run|poetry run|hatch run|python3? -m)\s+)?(?:ruff format|black)\b[^|;&$]*$|^cargo fmt\b[^|;&$]*$|^gofmt\b[^|;&$]*$/],
  ["types", /^(?:(?:uv run|poetry run|hatch run|python3? -m)\s+)?(?:mypy|pyright|basedpyright|ty check)\b[^|;&$]*$/],
];

function fromCi(lines: Settings["ciLines"]): Found[] {
  return lines.flatMap((l) => {
    const named = TOOL_LINES.find(([, shape]) => shape.test(l.text))?.[0];
    const task = named === "format" && /--check\b|--diff\b/.test(l.text) ? "formatCheck" : named;
    return task && l.text.length < 90 ? [{ task, command: l.text.trim(), path: l.path, line: l.line, quote: l.text }] : [];
  });
}

function managerOf(files: readonly ProjectFile[], tree: readonly string[], ci: Settings["ciLines"]): string | undefined {
  const top = files.find((f) => f.path === "package.json");
  if (!top) return undefined;
  const named = parse(top.text)?.["packageManager"];
  if (typeof named === "string") return named.split("@")[0]!;
  for (const [lock, manager] of [["pnpm-lock.yaml", "pnpm"], ["yarn.lock", "yarn"], ["bun.lockb", "bun"], ["bun.lock", "bun"], ["package-lock.json", "npm"]] as const) if (tree.includes(lock)) return manager;
  return /\b(pnpm|yarn|bun|npm) (?:i|ci|install)\b/.exec(ci.map((l) => l.text).join("\n"))?.[1];
}

/** How the packages get here, when no task of the project does it. */
function installRule(files: readonly ProjectFile[], tree: readonly string[], settings: Settings): Rule[] {
  const python = files.find((f) => f.path === "pyproject.toml");
  const locked = python && ([["uv.lock", "uv sync"], ["poetry.lock", "poetry install"], ["pdm.lock", "pdm install"]] as const).find(([lock]) => tree.includes(lock));
  if (locked && ![...settings.targets, ...settings.recipes].some((n) => taskNamed(n) === "install")) {
    const inCi = settings.ciLines.find((l) => l.text.startsWith(locked[1]));
    return [settled("commands", SAY.install(locked[1]), inCi ? { path: inCi.path, line: inCi.line, quote: inCi.text } : { path: python.path, line: 1, quote: quoteAt(python.text, 1) }, inCi !== undefined)];
  }
  const manager = settings.packageManager;
  const top = files.find((f) => f.path === "package.json");
  // Beside another language, a package.json without tasks is there for one tool, such as the releases.
  const isAside = top !== undefined && !/"scripts"/.test(top.text) && files.some((f) => isTop(f.path) && /^(?:build\.gradle|pom\.xml|Cargo\.toml|go\.mod|pyproject\.toml|composer\.json|Gemfile)/.test(f.path));
  if (!manager || !top || isAside || [...settings.targets, ...settings.recipes].some((n) => taskNamed(n) === "install")) return [];
  const inCi = settings.ciLines.find((l) => new RegExp(`^${manager} (?:i|ci|install)\\b[^|;&$]*$`).test(l.text));
  const lock = { npm: "package-lock.json", pnpm: "pnpm-lock.yaml", yarn: "yarn.lock", bun: "bun.lock" }[manager];
  if (!inCi && !(lock && tree.includes(lock)) && !/"packageManager"/.test(top.text)) return [];
  const line = lineOf(top.text, top.text.search(/"packageManager"|"dependencies"|"devDependencies"|"name"/));
  // What people run, not the stricter form the checks need.
  return [settled("commands", `Install dependencies with \`${manager} install\`.`, inCi ? { path: inCi.path, line: inCi.line, quote: inCi.text } : { path: top.path, line, quote: quoteAt(top.text, line) }, inCi !== undefined)];
}

const TOOL_NAME: Record<Settings["versions"][number]["tool"], string> = { node: "Node.js", python: "Python", go: "Go", rust: "Rust", java: "Java", ruby: "Ruby", php: "PHP" };

const versionRules = (versions: Settings["versions"]): Rule[] =>
  versions.filter((v, i) => versions.findIndex((o) => o.tool === v.tool) === i).map((v) => settled("environment", `Use ${TOOL_NAME[v.tool]} \`${v.range}\`.`, v));

/** Names only. A value can be a secret, and is of no use to an agent. */
function variableRules(files: readonly ProjectFile[]): Rule[] {
  return files
    .filter((f) => /(?:^|\/)\.env\.(?:example|sample|template)$/.test(f.path) && isTop(f.path))
    .flatMap((f) => {
      const names = [...f.text.matchAll(/^\s*(?:export\s+)?([A-Z][A-Z0-9_]{2,})\s*=/gm)].map((m) => m[1]!);
      if (names.length === 0) return [];
      const shown = names.slice(0, 12).map((n) => `\`${n}\``).join(", ");
      return [settled("environment", `Settings are read from environment variables, listed in \`${f.path}\`: ${shown}${names.length > 12 ? ` and ${names.length - 12} more` : ""}.`, { path: f.path, line: lineOf(f.text, f.text.indexOf(names[0]!)), quote: `${names[0]}=` })];
    });
}

function parse(text: string): Record<string, unknown> | undefined {
  try {
    return objectOf(JSON.parse(text));
    // degradation: benign. A manifest that cannot be read names no commands, and the model still sees its text.
  } catch {
    return undefined;
  }
}

const objectOf = (value: unknown): Record<string, unknown> => (typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {});
