#!/usr/bin/env node
/**
 * Every DOCX the writer produces is one Word will open, and nothing vanishes from it silently.
 *
 * The round-trip suites convert out and back through MarkForge, so a file that only MarkForge
 * can read scores perfectly. Word refused five kinds of file while all 742 tests passed. This
 * gate checks the package itself, against the rules in `packages/ooxml/src/integrity.ts`, for
 * every Markdown fixture and edge case with no reference document and with each shipped one.
 *
 * It also checks the promise in SPEC section 1.3 from the outside: every distinctive word of
 * each edge case is in the DOCX, or a diagnostic says something was lost.
 *
 * The rules are those of ADR-0024. Not a substitute for opening the files in Word; see
 * `scripts/word_check.py`.
 */
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { join } from "node:path";

const REPO = fileURLToPath(new URL("..", import.meta.url));
const load = (p) => import(pathToFileURL(join(REPO, "packages", p, "dist/index.js")).href);
const { convert } = await load("core");
const { OpcPackage, checkDocxIntegrity } = await load("ooxml");

let failures = 0;
const ok = (m) => console.log(`  ok    ${m}`);
const fail = (m) => { failures += 1; console.log(`  FAIL  ${m}`); };

const inputs = ["edge-cases", "md"].flatMap((dir) =>
  readdirSync(join(REPO, "fixtures", dir)).filter((f) => f.endsWith(".md")).sort().map((f) => ({ dir, name: `${dir}/${f}` })));
const templates = readdirSync(join(REPO, "templates")).filter((f) => f.endsWith(".docx")).sort();
const resolve = async (url) => {
  const p = join(REPO, "fixtures/edge-cases", url);
  return /^[\w.-]+$/.test(url) && existsSync(p) ? new Uint8Array(readFileSync(p)) : undefined;
};

console.log("\n1. The package is one Word opens");
// Negative control: a package broken on purpose must be reported.
const control = OpcPackage.open((await convert(new TextEncoder().encode("# A\n\ntext"), { from: "md", to: "docx", path: "a.md" })).bytes);
control.set("word/document.xml", control.text("word/document.xml").replace("<w:body>", '<w:body><w:p><w:hyperlink r:id="rId999"/></w:p>'));
if (checkDocxIntegrity(control.toBytes()).length > 0) ok("control: a dangling relationship id is reported");
else fail("control: a dangling relationship id went unreported, so a pass below means nothing");
if (inputs.length >= 20 && templates.length >= 3) ok(`${inputs.length} inputs and ${templates.length} reference documents`);
else fail(`only ${inputs.length} inputs and ${templates.length} reference documents: the gate would be close to vacuous`);

const plain = new Map();
for (const { name } of inputs) {
  const bytes = new Uint8Array(readFileSync(join(REPO, "fixtures", name)));
  for (const template of [undefined, ...templates]) {
    const label = template ? `${name} with ${template}` : name;
    try {
      const result = await convert(bytes, {
        from: "md", to: "docx", path: name, images: { resolve },
        ...(template ? { docx: { referenceDoc: new Uint8Array(readFileSync(join(REPO, "templates", template))) } } : {}),
      });
      const problems = checkDocxIntegrity(result.bytes);
      for (const p of problems) fail(`${label}: ${p}`);
      if (!template) plain.set(name, result);
    } catch (e) {
      fail(`${label}: ${e.message}`);
    }
  }
}
if (failures === 0) ok("no fault in any output");

console.log("\n2. No word disappears without a diagnostic");
let checked = 0;
for (const [name, result] of plain) {
  if (!name.startsWith("edge-cases/")) continue;
  const pkg = OpcPackage.open(result.bytes);
  const written = pkg.paths().filter((p) => /^(word|docProps)\/.*\.xml(\.rels)?$/.test(p)).map((p) => pkg.text(p)).join(" ")
    .replace(/<\/w:p>|<w:br\/>|<w:tab\/>/g, " ").replace(/<\/?(?:w|m):[^>]*>/g, "");
  const have = new Set(words(written));
  const missing = [...new Set(words(proseOf(readFileSync(join(REPO, "fixtures", name), "utf8"))))].filter((w) => !have.has(w));
  checked += 1;
  if (missing.length > 0 && !result.diagnostics.some((d) => d.lossy)) {
    fail(`${name}: missing from the DOCX with no diagnostic: ${missing.slice(0, 8).join(", ")}`);
  }
}
if (checked >= 10) ok(`${checked} edge cases compared word by word`);
else fail(`only ${checked} edge cases compared`);

function words(text) {
  return (text.normalize("NFKC").match(/\p{L}[\p{L}\p{N}]{3,}/gu) ?? []).map((w) => w.toLowerCase());
}

/** The Markdown without what is syntax rather than prose: tags, addresses, maths, fences. */
function proseOf(md) {
  return md
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/\$\$[\s\S]*?\$\$|\\\[[\s\S]*?\\\]|\\\(.*?\\\)|\$`[^`]*`\$|\$[^\s$][^$\n]*\$(?!\d)/g, " ")
    .replace(/```math[\s\S]*?```/g, " ")
    // Whatever the patterns above missed: a TeX command is never a word of the text.
    .replace(/\\[a-zA-Z]+/g, " ")
    .replace(/^\s*(```|~~~).*$/gm, " ")
    .replace(/^---\n[\s\S]*?\n---\n/, " ")
    .replace(/data:[^)\s]+/g, " ")
    .replace(/<\/?[a-z][a-z0-9]*(\s[^>]*)?>/gi, (t) => (/^<\/?(p|div|br|img|b|i|u|s|a|h[1-6]|table|t[rdh]|details|summary|sub|sup|kbd|mark|span)\b/i.test(t) ? " " : t))
    .replace(/&[a-z]+;/gi, " ")
    .replace(/:[a-z_]+:|\[![A-Z]+\]|\\newpage|\[TOC\]/g, " ")
    .replace(/^\[[^\]]+\]:.*$/gm, " ")
    .replace(/\]\([^)]*\)/g, "] ")
    .replace(/\]\[[^\]]*\]/g, "] ")
    .replace(/\[\^[^\]]+\]/g, " ");
}

console.log(failures ? `\n${failures} FAILURE(S)` : "\nDOCX INTEGRITY CHECKS PASSED");
process.exit(failures ? 1 : 0);
