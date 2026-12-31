/**
 * Which files of a project say how to work on it.
 *
 * Most files do not. The choice is made from names alone, so that nothing else has to be opened,
 * and what is left out is counted and named.
 */
import type { ProjectFile } from "./rules.js";

export interface ListedFile {
  path: string;
  size: number;
}

export interface ChosenFile {
  path: string;
  kind: ProjectFile["kind"];
  limit: number;
}

export interface LeftOut {
  reason: "ignored" | "output" | "forUsers" | "tooLarge" | "noRoom";
  count: number;
  /** A few, to show. */
  examples: string[];
}

export interface FileChoice {
  chosen: ChosenFile[];
  left: LeftOut[];
  /** Every file of the project that is not ignored, for checking that a path exists. */
  tree: string[];
}

/** About 30,000 tokens, which is the most this has been tried with. */
const ROOM = 118_000;
const MAX_BYTES = 4_000_000;
const MAX_WORKFLOW_ROOM = 20_000;
/** Of documents that may be about anything. */
const MAX_GENERAL_ROOM = 50_000;

const OUTPUT = /(?:^|\/)(?:\.git|node_modules|bower_components|vendor|third_party|dist|build|out|target|coverage|htmlcov|__pycache__|\.next|\.nuxt|\.turbo|\.cache|\.venv|venv|\.tox|\.gradle|\.idea|\.pytest_cache|\.mypy_cache|site-packages|Pods|DerivedData)\//;
const DOCUMENT = /\.(?:md|markdown|mdx|rst|adoc|docx|pdf|pptx|xlsx)$/i;
const WEB_PAGE = /\.html?$/i;
const OFFICE = /\.(?:docx|pdf|pptx|xlsx)$/i;
const DEVELOPER = /contribut|develop|testing|architect|style|convention|setup|building|layout|hacking|debug|codebase|guideline|handbook|onboard|runbook|polic|standard|workflow|release|rules|decision|adr/i;
/** Written for users of the product, for lawyers, or once for each language. */
const OFF_TOPIC = /(?:^|\/)(?:change-?log|changes|history|news|releases?|license|licence|copying|notice|authors|credits|sponsors|code[-_]of[-_]conduct|thanks|todo)[^/]*$|(?:^|\/)(?:i18n|locales?|translations?|examples?|samples?|fixtures?|__fixtures__|testdata|test-data|snapshots?|blog|posts)\/|[._-](?:zh|cn|ja|ko|fr|de|es|pt|ru|it|tr|pl|vi)(?:[-_][a-z]{2})?\.\w+$/i;

/** The ones this feature writes. In a large project a folder can have its own. */
const OWN_FILE = /^(?:[^./][^/]*\/)*(?:AGENTS|CLAUDE)\.md$/;
const AGENT_FILE = /^(?:AGENTS|CLAUDE|GEMINI)\.md$|^\.claude\/CLAUDE\.md$|^\.github\/copilot-instructions\.md$|^\.cursor(?:\/rules\/.*\.mdc|rules)$/;
const MANIFEST = /(?:^|\/)(?:package\.json|pyproject\.toml|Cargo\.toml|go\.mod|composer\.json|Gemfile|Rakefile|build\.gradle(?:\.kts)?|settings\.gradle(?:\.kts)?|pom\.xml|CMakeLists\.txt|meson\.build|mix\.exs|deno\.jsonc?|Package\.swift|pubspec\.yaml)$/;
const TASKS = /^(?:GNUmakefile|[Mm]akefile|\.?[Jj]ustfile|Taskfile\.ya?ml|tox\.ini|noxfile\.py|setup\.(?:py|cfg)|pnpm-workspace\.yaml|turbo\.json|nx\.json|lerna\.json|Dockerfile|docker-compose\.ya?ml|compose\.ya?ml)$/;
const TOOLS = /^(?:\.editorconfig|\.nvmrc|\.node-version|\.python-version|\.ruby-version|\.tool-versions|rust-toolchain(?:\.toml)?|clippy\.toml|\.?rustfmt\.toml|\.golangci\.ya?ml|biome\.jsonc?|eslint\.config\.\w+|\.eslintrc[^/]*|\.oxlintrc\.json|\.prettierrc[^/]*|\.?ruff\.toml|mypy\.ini|pytest\.ini|\.pre-commit-config\.yaml|lefthook\.ya?ml|vitest\.config\.\w+|jest\.config\.\w+|phpunit\.xml(?:\.dist)?|\.rubocop\.ya?ml|\.clang-format|checkstyle\.xml|\.env\.(?:example|sample|template))$/;
/** Small settings of any tool, at the top, whatever they are called. */
const OTHER_SETTINGS = /^\.?[\w.-]+\.(?:toml|ya?ml|jsonc?|neon|ini|cfg|conf|rc|dist)$|^\.[\w-]*(?:rc|ignore|attributes|lint)$/;
const LOCK_OR_DATA = /lock|shrinkwrap|^\.(?:git-blame|mailmap|all-contributors)|codecov|renovate|funding|sponsor|crowdin|netlify|vercel|tsconfig\.tsbuildinfo|cspell|dictionary/i;
const HOOK = /^(?:\.githooks|\.husky|\.hooks|hooks)\/[\w-]+$|^lefthook[\w.-]*\.ya?ml$/;
/** What every test starts with: the way tests are written here is in it. */
const TEST_SETUP = /(?:^|\/)(?:conftest\.py|(?:spec|rails|test)_helper\.rb|(?:jest|vitest|test)[.-]?setup\.\w+|setup-?tests?\.\w+|TestCase\.php)$/i;
const CHECK_SCRIPT = /^(?:[\w-]+\/)?[\w-]*(?:check|test|lint|verify|format|generate|amalgamat|codegen|update|bump)[\w-]*\.(?:sh|bash|py|mjs|cjs|js|ts|ps1)$/i;
/** Guides for whoever uses the product, by their usual names. */
const FOR_USERS = /(?:^|\/)(?:usage|install\w*|faq|getting[-_]?started|quick[-_]?start|tutorials?|api|reference|features?|configuration|config|options|examples?|overview|index|introduction|about|deploy\w*|upgrad\w*|migrat(?:ion|ing)[-_](?:guide|to)|comparison|roadmap|privacy|terms)(?:[-_.\/]|$)/i;
const SCRIPT = /^(?:scripts?|tools?|bin|hack|dev|ci|build|extra)\/[^/]+\.(?:sh|bash|py|mjs|cjs|js|ts|rb|ps1)$/;
const WORKFLOW = /^(?:\.github\/workflows\/[^/]+\.ya?ml|\.gitlab-ci\.ya?ml|\.circleci\/config\.ya?ml|azure-pipelines\.ya?ml|\.travis\.ya?ml|Jenkinsfile)$/;

/** `ignores` holds the text of each `.gitignore`, under the folder it is in ("" for the top one). */
export function chooseFiles(files: readonly ListedFile[], ignores: ReadonlyMap<string, string> = new Map()): FileChoice {
  const isIgnored = ignoreRules(ignores);
  const left = new Map<LeftOut["reason"], string[]>();
  const leave = (reason: LeftOut["reason"], path: string): void => void (left.get(reason) ?? left.set(reason, []).get(reason)!).push(path);

  const kept: ListedFile[] = [];
  for (const f of files) {
    if (OUTPUT.test(f.path)) leave("output", f.path);
    else if (isIgnored(f.path)) leave("ignored", f.path);
    else kept.push(f);
  }

  // Beside code, many documents are for whoever uses the product, and only the others are read. In a
  // folder of documents everything is what there is.
  const isCode = kept.some((f) => (MANIFEST.test(f.path) || TASKS.test(f.path)) && depth(f.path) <= 2);
  const ranked = kept
    .flatMap((f) => {
      const found = rank(f.path);
      if (found?.isGeneral && isCode && (depth(f.path) > 3 || WEB_PAGE.test(f.path) || FOR_USERS.test(f.path))) {
        leave("forUsers", f.path);
        return [];
      }
      return found ? [{ ...found, path: f.path, size: f.size }] : [];
    })
    .sort((a, b) => a.rank - b.rank || depth(a.path) - depth(b.path) || a.size - b.size || (a.path < b.path ? -1 : 1));

  const chosen: ChosenFile[] = [];
  let room = ROOM;
  let workflows = MAX_WORKFLOW_ROOM;
  let general = MAX_GENERAL_ROOM;
  for (const f of ranked) {
    if (f.size > MAX_BYTES) {
      leave("tooLarge", f.path);
      continue;
    }
    // The text of an office file is far shorter than the file.
    const cost = OFFICE.test(f.path) ? Math.min(f.limit, 8000) : Math.min(f.limit, f.size);
    if (cost > room || (WORKFLOW.test(f.path) && cost > workflows) || (f.isGeneral && cost > general)) {
      leave("noRoom", f.path);
      continue;
    }
    room -= cost;
    if (WORKFLOW.test(f.path)) workflows -= cost;
    if (f.isGeneral) general -= cost;
    chosen.push({ path: f.path, kind: f.kind, limit: f.limit });
  }
  return {
    chosen,
    left: [...left].map(([reason, paths]) => ({ reason, count: paths.length, examples: paths.slice(0, 5) })),
    tree: kept.map((f) => f.path),
  };
}

const depth = (path: string): number => path.split("/").length;

/** Folders with a manifest of their own: the packages of a large project, without its examples. */
export const packageFolders = (tree: readonly string[]): string[] =>
  tree.filter((p) => MANIFEST.test(p) && depth(p) > 1 && depth(p) <= 4 && !OFF_TOPIC.test(p)).map((p) => p.split("/").slice(0, -1).join("/"));

/** Lower is chosen first. */
function rank(path: string): { rank: number; kind: ProjectFile["kind"]; limit: number; isGeneral?: boolean } | undefined {
  const document = (r: number, limit: number) => ({ rank: r, kind: "document" as const, limit });
  const settings = (r: number, limit: number) => ({ rank: r, kind: "settings" as const, limit });
  if (AGENT_FILE.test(path)) return document(0, 30_000);
  if (OWN_FILE.test(path) && depth(path) <= 4) return document(1, 8000);
  if (/^(?:\.github\/|docs\/)?CONTRIBUTING[^/]*$/i.test(path) && !OFF_TOPIC.test(path)) return document(0, 30_000);
  if (/^README[^/]*$/i.test(path) && !OFF_TOPIC.test(path)) return document(1, 10_000);
  if (MANIFEST.test(path) && depth(path) === 1) return settings(1, path.endsWith("go.mod") ? 1500 : 14_000);
  if (TASKS.test(path)) return settings(1, 14_000);
  if (/^(?:\.github\/|docs\/)?(?:PULL_REQUEST_TEMPLATE|pull_request_template)\.md$|^\.github\/PULL_REQUEST_TEMPLATE\/[^/]+\.md$/.test(path)) return document(2, 5000);
  if (WORKFLOW.test(path)) {
    const name = path.split("/").pop()!;
    if (!path.startsWith(".github/") || /^(?:ci|tests?|checks?|lint|build|main)\b/i.test(name)) return settings(2, 8000);
    // The rest are mostly releases and bots.
    if (/release|publish|deploy|label|stale|greet|\bbot|sponsor|triage|backport|codeql|scorecard|welcome|lock-|close|docker|nightly|sync|mirror|dependabot|claude|copilot|agent/i.test(name)) return undefined;
    return /^(?:pr|pull|verify|validate|quality|unit|format|style|types?|shared|reusable|acceptance|conformance|integration|e2e|go|rust|python|node|java|php|ruby|linux)\b/i.test(name) ? settings(4, 8000) : settings(9, 4000);
  }
  if (TOOLS.test(path)) return settings(3, 6000);
  if (DOCUMENT.test(path) && !OFF_TOPIC.test(path) && (!path.startsWith(".github/") || /(?:SECURITY|README|template)\.md$/i.test(path)) && !/ISSUE_TEMPLATE/i.test(path)) {
    const place = path.split("/").slice(-2).join("/");
    if (/^(?:\.github\/)?[\w-]*template\.md$/i.test(path)) return document(4, 6000);
    if (DEVELOPER.test(place)) return document(depth(path) <= 3 ? 3 : 5, 14_000);
    if (/^SECURITY\.md$|^\.github\/SECURITY\.md$/i.test(path)) return document(6, 4000);
    // Beside the code it is about: how to write a migration, a plugin, a translation.
    if (/(?:^|\/)README\.\w+$/i.test(path) && !/^(?:packages|crates|apps|plugins|examples?|docs)\//i.test(path)) return document(7, 6000);
    return OFFICE.test(path) ? document(4, 12_000) : { ...document(depth(path) <= 2 ? 6 : 8, 12_000), isGeneral: true };
  }
  if (WEB_PAGE.test(path) && !OFF_TOPIC.test(path)) return { ...document(7, 12_000), isGeneral: true };
  if (/^\.gitignore$|^\.gitattributes$/.test(path)) return settings(5, 2500);
  if (HOOK.test(path)) return settings(3, 3000);
  if (TEST_SETUP.test(path) && depth(path) <= 5) return settings(6, 2500);
  if (/^\.github\/dependabot\.ya?ml$|(?:^|\/)gradle\.properties$|^[\w-]+\.(?:gemspec|csproj|sln|cabal)$/.test(path)) return settings(6, 2500);
  if (CHECK_SCRIPT.test(path)) return settings(7, 2000);
  if (OTHER_SETTINGS.test(path) && !LOCK_OR_DATA.test(path)) return settings(5, 4000);
  // The first lines of a script say what it is for.
  if (SCRIPT.test(path)) return settings(9, 700);
  // The other packages of a monorepo: their scripts are how one part is tested by itself.
  if (MANIFEST.test(path) && depth(path) <= 4 && !OFF_TOPIC.test(path)) return settings(7, 2500);
  return undefined;
}

/** The parts of `.gitignore` that projects use: folders, `*`, `**`, `?`, sets, and `!` to take back. */
function ignoreRules(files: ReadonlyMap<string, string>): (path: string) => boolean {
  const rules = [...files]
    .sort(([a], [b]) => a.length - b.length)
    .flatMap(([folder, text]) =>
      text.split(/\r?\n/).flatMap((raw) => {
        const line = raw.trim();
        if (line === "" || line.startsWith("#") || line.length > 500) return [];
        const isKept = line.startsWith("!");
        const body = line.replace(/^!/, "").replace(/^\\(?=[#!])/, "");
        const isFolder = body.endsWith("/");
        const parts = body.replace(/\/$/, "").replace(/^\//, "").split("/");
        // Without a slash inside, it means a name at any depth.
        const isFixed = body.replace(/\/$/, "").includes("/");
        return [{ isKept, isFolder, parts: isFixed ? parts : ["**", ...parts], base: folder === "" ? [] : folder.split("/") }];
      }),
    );
  return (path) => {
    const at = path.split("/");
    let isIgnored = false;
    for (const r of rules) {
      if (r.isKept !== isIgnored || !r.base.every((b, i) => at[i] === b)) continue;
      const rest = at.slice(r.base.length);
      // A folder that matches takes everything in it along.
      const end = r.isFolder ? rest.length - 1 : rest.length;
      for (let n = 1; n <= end; n++) {
        if (matchesPath(r.parts, rest.slice(0, n))) {
          isIgnored = !r.isKept;
          break;
        }
      }
    }
    return isIgnored;
  };
}

/** Step by step and not as a regular expression: a pattern can be written to make one never end. */
function matchesPath(pattern: readonly string[], path: readonly string[]): boolean {
  let reached = new Set([0]);
  const skip = (from: Set<number>): Set<number> => {
    for (const i of from) if (pattern[i] === "**") from.add(i + 1);
    return from;
  };
  skip(reached);
  for (const name of path) {
    const next = new Set<number>();
    for (const i of reached) {
      if (pattern[i] === "**") next.add(i);
      else if (pattern[i] !== undefined && matchesName(pattern[i]!, name)) next.add(i + 1);
    }
    if (next.size === 0) return false;
    reached = skip(next);
  }
  return reached.has(pattern.length);
}

function matchesName(pattern: string, name: string): boolean {
  let [p, n] = [0, 0];
  let star = -1;
  let mark = 0;
  while (n < name.length) {
    const c = pattern[p];
    if (c === "*") {
      star = p++;
      mark = n;
      continue;
    }
    const step = c === undefined ? 0 : one(pattern, p, name[n]!);
    if (step > 0) {
      p += step;
      n++;
    } else if (star >= 0) {
      // Let the last star take one letter more.
      p = star + 1;
      n = ++mark;
    } else return false;
  }
  while (pattern[p] === "*") p++;
  return p === pattern.length;
}

/** How much of the pattern this letter uses up, or 0 when it does not fit. */
function one(pattern: string, p: number, letter: string): number {
  const c = pattern[p]!;
  if (c === "?") return 1;
  if (c === "\\" && p + 1 < pattern.length) return pattern[p + 1] === letter ? 2 : 0;
  const end = c === "[" ? pattern.indexOf("]", p + 2) : -1;
  if (end < 0) return c === letter ? 1 : 0;
  const isNot = /[!^]/.test(pattern[p + 1]!);
  const set = pattern.slice(p + (isNot ? 2 : 1), end);
  let isIn = false;
  for (let i = 0; i < set.length; i++) {
    if (set[i + 1] === "-" && i + 2 < set.length) {
      if (set[i]! <= letter && letter <= set[i + 2]!) isIn = true;
      i += 2;
    } else if (set[i] === letter) isIn = true;
  }
  return isIn !== isNot ? end - p + 1 : 0;
}

/** A project's folders in a few lines, for a model that cannot look. */
export function outline(tree: readonly string[]): string {
  const counts = new Map<string, number>();
  for (const path of tree) {
    const parts = path.split("/");
    for (let i = 1; i < parts.length && i <= 3; i++) {
      const folder = `${parts.slice(0, i).join("/")}/`;
      counts.set(folder, (counts.get(folder) ?? 0) + 1);
    }
  }
  const folders = [...counts]
    .filter(([folder, n]) => {
      const level = folder.split("/").length - 1;
      return level === 1 || (level === 2 && n > 1) || n > 7;
    })
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .slice(0, 200)
    .map(([folder, n]) => `${folder} (${n} files)`);
  return `Files at the top: ${tree.filter((p) => !p.includes("/")).slice(0, 80).join(", ")}\nFolders:\n${folders.join("\n")}`;
}
