/**
 * Would Word open this package?
 *
 * Word refuses a file for reasons a round trip through our own reader never notices: a
 * relationship id used in a part that does not declare it, a part with no content type, a
 * table cell that ends in a table. Every rule here is one Word was seen to enforce, and each
 * was a file MarkForge once wrote. It is not a schema validator, and it does not replace
 * opening the file in Word (`scripts/word_check.py`); it is the part that can run anywhere.
 */
import { OpcPackage, parseRelationships } from "./package.js";
import { attr, childElements, isElement, parseXml, type XmlElement } from "./xml.js";

const REL_NS_ATTRS = ["r:id", "r:embed", "r:link", "r:pict", "r:dm", "r:lo", "r:qs", "r:cs"];

/** `word/document.xml` to `word/_rels/document.xml.rels`. */
export function relationshipsPartFor(part: string): string {
  const slash = part.lastIndexOf("/");
  const dir = slash === -1 ? "" : part.slice(0, slash + 1);
  return `${dir}_rels/${part.slice(slash + 1)}.rels`;
}

/** Returns one message per problem; an empty list means none of the known faults is present. */
export function checkDocxIntegrity(bytes: Uint8Array): string[] {
  const problems: string[] = [];
  let pkg: OpcPackage;
  try {
    pkg = OpcPackage.open(bytes);
  // degradation: caller-diagnoses: the failure is the finding, and it is returned.
  } catch (e) {
    return [e instanceof Error ? e.message : String(e)];
  }

  const defaults = new Set<string>();
  const overrides = new Map<string, string>();
  const types = pkg.xml("[Content_Types].xml");
  if (!types) problems.push("[Content_Types].xml is missing");
  for (const el of types ? childElements(types) : []) {
    if (el.local === "Default") defaults.add((el.attrs["Extension"] ?? "").toLowerCase());
    if (el.local === "Override") {
      const name = (el.attrs["PartName"] ?? "").replace(/^\//, "");
      if (overrides.has(name)) problems.push(`[Content_Types].xml declares ${name} twice`);
      overrides.set(name, el.attrs["ContentType"] ?? "");
      if (!pkg.has(name)) problems.push(`[Content_Types].xml declares ${name}, which is not in the package`);
    }
  }
  const main = overrides.get("word/document.xml");
  if (types && !main) problems.push("word/document.xml has no content type of its own");
  if (main?.includes("template")) problems.push("word/document.xml still carries a template content type");

  for (const path of pkg.paths()) {
    if (path === "[Content_Types].xml" || path.endsWith("/")) continue;
    const extension = path.slice(path.lastIndexOf(".") + 1).toLowerCase();
    if (!overrides.has(path) && !defaults.has(extension)) problems.push(`${path} has no content type`);
    // `xml` has a Default in practice, and Word still rejects a known part typed only by it.
    if (/^word\/(styles|numbering|footnotes|endnotes|settings|comments|header\d*|footer\d*)\.xml$/.test(path) && !overrides.has(path)) {
      problems.push(`${path} is typed only by its extension`);
    }
  }

  for (const path of pkg.paths()) {
    if (path.endsWith(".rels")) {
      checkRelationshipPart(pkg, path, problems);
      continue;
    }
    if (!/^word\/.*\.xml$/.test(path) && !path.startsWith("docProps/")) continue;
    let root: XmlElement;
    const text = pkg.text(path) ?? "";
    // XML 1.0 has no spelling for these characters, not even as a reference.
    // eslint-disable-next-line no-control-regex
    if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/.test(text)) {
      problems.push(`${path} contains a character XML cannot hold`);
    }
    try {
      root = parseXml(text);
    // degradation: caller-diagnoses: an unparseable part is itself a finding.
    } catch (e) {
      problems.push(`${path} is not well-formed XML: ${e instanceof Error ? e.message : String(e)}`);
      continue;
    }
    const rels = new Set(parseRelationships(pkg, relationshipsPartFor(path)).keys());
    walkPart(root, path, rels, problems);
  }
  return [...new Set(problems)];
}

function checkRelationshipPart(pkg: OpcPackage, path: string, problems: string[]): void {
  const root = pkg.xml(path);
  const seen = new Set<string>();
  const base = path.replace(/_rels\/[^/]*\.rels$/, "");
  for (const rel of root ? childElements(root) : []) {
    const id = rel.attrs["Id"] ?? "";
    if (seen.has(id)) problems.push(`${path} uses the id ${id} twice`);
    seen.add(id);
    if (rel.attrs["TargetMode"] === "External") continue;
    const target = rel.attrs["Target"] ?? "";
    const resolved = target.startsWith("/") ? target.slice(1) : normalizePath(base + target);
    if (!pkg.has(resolved)) problems.push(`${path}: ${id} points at ${resolved}, which is not in the package`);
  }
}

function normalizePath(path: string): string {
  const out: string[] = [];
  for (const segment of path.split("/")) {
    if (segment === "" || segment === ".") continue;
    if (segment === "..") out.pop();
    else out.push(segment);
  }
  return out.join("/");
}

function walkPart(root: XmlElement, path: string, rels: Set<string>, problems: string[]): void {
  const footnoteIds = new Set<string>();
  const drawingIds = new Set<string>();
  // Explicit stack: a deeply nested document must not overflow the check meant to vet it.
  const stack: { el: XmlElement; prefixes: Set<string> }[] = [{ el: root, prefixes: new Set(["xml", "xmlns"]) }];
  while (stack.length > 0) {
    const { el, prefixes: inherited } = stack.pop()!;
    let prefixes = inherited;
    for (const name of Object.keys(el.attrs)) {
      if (name.startsWith("xmlns:")) {
        if (prefixes === inherited) prefixes = new Set(inherited);
        prefixes.add(name.slice(6));
      }
    }
    for (const name of [el.name, ...Object.keys(el.attrs)]) {
      const colon = name.indexOf(":");
      if (colon > 0 && !prefixes.has(name.slice(0, colon))) {
        problems.push(`${path} uses the prefix ${name.slice(0, colon)}: without declaring it`);
      }
    }
    for (const name of REL_NS_ATTRS) {
      const id = el.attrs[name];
      if (id && !rels.has(id)) problems.push(`${path}: <${el.name}> refers to ${id}, which this part does not declare`);
    }
    if (el.name === "w:tc") {
      const last = childElements(el).at(-1);
      if (last?.name !== "w:p" && last?.name !== "w:sdt") problems.push(`${path}: a table cell does not end in a paragraph`);
    }
    if (el.name === "w:tr" && !childElements(el).some((c) => c.name === "w:tc" || c.name === "w:sdt")) {
      problems.push(`${path}: a table row has no cells`);
    }
    if (el.name === "w:footnoteReference" || el.name === "w:endnoteReference") {
      const key = `${el.name} ${attr(el, "id") ?? ""}`;
      if (footnoteIds.has(key)) problems.push(`${path}: ${key} is referenced twice`);
      footnoteIds.add(key);
    }
    if (el.name === "wp:docPr") {
      const id = el.attrs["id"] ?? "";
      if (drawingIds.has(id)) problems.push(`${path}: two drawings share the id ${id}`);
      drawingIds.add(id);
    }
    for (const child of el.children) if (isElement(child)) stack.push({ el: child, prefixes });
  }
}
