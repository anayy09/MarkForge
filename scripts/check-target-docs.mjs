#!/usr/bin/env node
/**
 * The tables in `docs/TARGETS.md` are written from `targets/*.json`, and this fails if they differ.
 *
 * A sentence about data goes wrong when it lives where the data cannot contradict it. Two
 * documents once repeated a false claim about a target, because the claim was typed by hand.
 */
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const REPO = fileURLToPath(new URL("..", import.meta.url));
const UPDATE = process.argv.includes("--update");
const JSON_OUT = process.argv.includes("--json");

const failures = [];
const ok = (m) => !JSON_OUT && console.log(`  ok    ${m}`);
const fail = (m) => {
  failures.push(m);
  !JSON_OUT && console.log(`  FAIL  ${m}`);
};

const profiles = readdirSync(join(REPO, "targets"))
  .filter((f) => f.endsWith(".json"))
  .sort()
  .map((f) => JSON.parse(readFileSync(join(REPO, "targets", f), "utf8")));

// ---------------------------------------------------------------- 1. generated tables
!JSON_OUT && console.log("\n1. docs/TARGETS.md tables are generated from targets/*.json");

const row = (p) =>
  `| \`${p.id}\` | ${p.outputs.map((o) => `\`${o.path}\``).join(", ")} | ${p.kind} | ` +
  `[${new URL(p.verifiedAgainst.url).host}${new URL(p.verifiedAgainst.url).pathname.replace(/\/$/, "")}](${p.verifiedAgainst.url}) |`;

const firstClass = profiles.filter((p) => p.tier === "firstClass");
const stubs = profiles.filter((p) => p.tier !== "firstClass");

const generated =
  `<!-- generated: first-class -->\n` +
  `| Id | Output | Kind | Verified against |\n| --- | --- | --- | --- |\n` +
  firstClass.map(row).join("\n") +
  `\n<!-- /generated: first-class -->`;

const generatedStubs =
  `<!-- generated: stubs -->\n` +
  `| Id | Output | Verified against |\n| --- | --- | --- |\n` +
  stubs
    .map(
      (p) =>
        `| \`${p.id}\` | ${p.outputs.map((o) => `\`${o.path}\``).join(", ")} | ` +
        `[${new URL(p.verifiedAgainst.url).host}](${p.verifiedAgainst.url}) |`,
    )
    .join("\n") +
  `\n<!-- /generated: stubs -->`;

const docPath = join(REPO, "docs/TARGETS.md");
let doc = readFileSync(docPath, "utf8");

const splice = (text, name, block) => {
  const re = new RegExp(`<!-- generated: ${name} -->[\\s\\S]*?<!-- /generated: ${name} -->`);
  if (!re.test(text)) {
    fail(`docs/TARGETS.md has no <!-- generated: ${name} --> block; add it so the table is derived`);
    return text;
  }
  return text.replace(re, block);
};

const next = splice(splice(doc, "first-class", generated), "stubs", generatedStubs);

if (UPDATE) {
  if (next !== doc) writeFileSync(docPath, next, "utf8");
  ok(`docs/TARGETS.md regenerated from ${profiles.length} profiles`);
} else if (next !== doc) {
  fail(
    "docs/TARGETS.md's generated tables do not match targets/*.json. " +
      "Run `node scripts/check-target-docs.mjs --update` and commit.",
  );
} else if (failures.length === 0) {
  ok(`docs/TARGETS.md matches all ${profiles.length} profiles`);
}

// ---------------------------------------------------------------- 2. negative control
!JSON_OUT && console.log("\n2. Negative control — the gate must be able to fail");
{
  const drifted = splice("<!-- generated: stubs -->\nstale\n<!-- /generated: stubs -->", "stubs", generatedStubs);
  if (drifted.includes("cursor-rules")) ok("a drifted generated table is detected");
  else fail("negative control: a drifted table was not detected");
}

console.log(
  failures.length === 0
    ? `\nThe target tables in the docs match targets/.`
    : `\n${failures.length} target-doc check(s) FAILED:\n${failures.map((f) => `  - ${f}`).join("\n")}`,
);
process.exit(failures.length === 0 ? 0 : 1);
