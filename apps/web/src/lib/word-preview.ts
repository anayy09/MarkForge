/**
 * A Word file as HTML that looks like Word's own pages.
 *
 * `docx-preview` reads the package and builds the structure. What it does not work out, or gets
 * wrong, is settled before it starts (`word-preview-source`), and pages are broken once the result
 * has been laid out (`word-preview-pages`).
 *
 * Elements are made in a document that belongs to no window, so nothing loads or runs while they
 * are built, and they reach the site only as text for a sandboxed frame.
 */
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { attr, kid, kids, number, on, points, val } from "@/lib/word-preview-xml";
import { PAPER, painter, type Paper } from "@/lib/word-preview-colour";
import { Look, baseCss } from "@/lib/word-preview-css";
import { Lists } from "@/lib/word-preview-numbers";
import { Rules, Source, columnWidth, type Note } from "@/lib/word-preview-source";
import type { Plan } from "@/lib/word-preview-pages";

export interface WordPreview {
  html: string;
  plan: Plan;
  /** Of the widest page, and of the first one, in CSS pixels. */
  width: number;
  height: number;
}

/** What `docx-preview` asks its element maker for. */
interface Wanted {
  ns?: string;
  tagName: string;
  className?: string;
  lang?: string;
  style?: Record<string, string> | string;
  children?: (Wanted | Node | string)[];
  [property: string]: unknown;
}

const STUB = (name: string): string => `<w:${name} xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"/>`;
/** All that `docx-preview` may still say about looks: the size of a picture and how it is turned or cropped. */
const PICTURE_STYLE = new Set(["width", "height", "display", "transform", "clip-path"]);
const EMBEDDED_FONT = /^@font-face \{\s*font-family: "?([^;{}<>"\\]*)"?;\s*src: url\((data:[\w/.+-]*;base64,[\w+/=]*)\);((?:\s*font-(?:weight|style): \w+;)*)\s*\}\s*$/;

export async function drawWord(bytes: Uint8Array, paper: Paper): Promise<WordPreview> {
  const files = unzipSync(bytes);
  const main = mainPart(files);
  const folder = main.slice(0, main.lastIndexOf("/") + 1);
  const rels = relationships(files, main);
  const partNamed = (kind: string): string | undefined => [...rels.values()].find((r) => r.type.endsWith(`/${kind}`))?.path;
  const read = (path: string | undefined): Document | undefined => (path !== undefined && files[path] ? parse(files[path]) : undefined);

  const settings = read(partNamed("settings"))?.documentElement;
  const compatibility = number(attr(kids(kid(settings, "compat"), "compatSetting").find((s) => attr(s, "name") === "compatibilityMode"), "val")) ?? 12;
  const stylesPath = partNamed("styles");
  const numberingPath = partNamed("numbering");
  const paint = painter(paper);
  const look = new Look({ styles: read(stylesPath), theme: read(partNamed("theme")), fontTable: read(partNamed("fontTable")) }, paint);
  const rules = new Rules();
  const notes = new Map<string, Note>();
  const out = document.implementation.createHTMLDocument("");
  const source = new Source({ look, lists: new Lists(read(numberingPath)), rules, notes, out, compatibility });

  const body = read(main);
  if (!body) throw new Error("The file holds no document.");
  const targets = (path: string): Map<string, string> => new Map([...relationships(files, path)].map(([id, r]) => [id, r.path]));
  source.body(body, targets(main));
  files[main] = write(body);
  for (const { path, type } of rels.values()) {
    const place = /\/(header|footer|footnotes|endnotes)$/.exec(type)?.[1];
    const part = place && read(path);
    if (!part) continue;
    source.part(part, targets(path), place === "header" || place === "footer" ? place : "body");
    files[path] = write(part);
  }
  // Settled above. Left in, they would be drawn a second time and differently.
  if (stylesPath) files[stylesPath] = strToU8(STUB("styles")) as Uint8Array<ArrayBuffer>;
  if (numberingPath) files[numberingPath] = strToU8(STUB("numbering")) as Uint8Array<ArrayBuffer>;

  const { renderAsync } = await import("docx-preview");
  const [drawn, fonts] = [out.createElement("div"), out.createElement("div")];
  await renderAsync(zipSync(files, { level: 0 }), drawn, fonts, {
    // Addresses made by this page mean nothing inside the frame.
    useBase64URL: true,
    // A document embedded in a document, which our writer never produces.
    renderAltChunks: false,
    // One element for each section. Pages are broken later.
    ignoreLastRenderedPageBreak: true,
    h: maker(out, notes),
  });

  const defaults = [look.runCss(look.defaultRun), look.paragraphCss(look.defaultParagraph)];
  const baseFont = kid(look.defaultRun, "rFonts") ? {} : { "font-family": "\"Times New Roman\",Times,serif", "--lh": "1.1499" };
  // Last, when every font of the document has been met.
  const { css: metrics, measure } = look.fontMetrics();
  const page = { "font-size": "10pt", ...baseFont, ...defaults[0], ...defaults[1] };
  const widths = [
    ...source.stock.map(({ id }) => source.sections.find((s) => Object.values(s.refs).includes(id)) ?? source.sections[0]!).map((s) => s.width - s.left - s.right),
    ...source.sections.map(columnWidth),
  ].map((w, i) => `section:nth-child(${i + 1}){width:${w}pt}`);
  const first = source.sections[0]!;
  const css = [
    look.standIns(), Array.from(fonts.querySelectorAll("style"), (s) => s.textContent).join("\n"),
    baseCss(PAPER[paper]), `:root{${declarations(metrics)}}`, `section{${declarations(page)}}`, rules.text(),
    `article.next-page>:first-child,p.goes-on{margin-top:0}p.goes-on{text-indent:0;border-top:none;padding-top:0}p.breaks-off{margin-bottom:0;border-bottom:none;padding-bottom:0}p.breaks-off.justified{text-align-last:justify}`,
  ].join("\n");
  return {
    // Until they are cut into pages, sections are laid out at the width of their text.
    html: `<style>${css}</style><style id="flow">.docx-wrapper>section{padding:0;overflow:visible}\n${widths.join("\n")}</style>${drawn.innerHTML}`,
    plan: {
      sections: source.sections, stock: source.stock, measure,
      defaultTab: Math.max(4, points(val(settings, "defaultTabStop")) ?? 36),
      hasCambria: look.hasFont("cambria"),
      hasEvenPages: on(kid(settings, "evenAndOddHeaders")) === true,
    },
    width: Math.max(...source.sections.map((s) => s.width)) * (96 / 72),
    height: first.height * (96 / 72),
  };
}

const declarations = (css: Record<string, string>): string => Object.entries(css).map(([k, v]) => `${k}:${v}`).join(";");

function parse(bytes: Uint8Array): Document {
  const doc = new DOMParser().parseFromString(strFromU8(bytes).replace(/^\ufeff/, ""), "application/xml");
  if (doc.getElementsByTagName("parsererror").length > 0) throw new Error("Part of the file is not valid XML.");
  return doc;
}

const write = (doc: Document): Uint8Array<ArrayBuffer> => strToU8(new XMLSerializer().serializeToString(doc)) as Uint8Array<ArrayBuffer>;

function relationships(files: Record<string, Uint8Array>, part: string): Map<string, { type: string; path: string }> {
  const at = part.lastIndexOf("/") + 1;
  const bytes = files[`${part.slice(0, at)}_rels/${part.slice(at)}.rels`];
  const found = new Map<string, { type: string; path: string }>();
  if (!bytes) return found;
  for (const r of kids(parse(bytes).documentElement, "Relationship")) {
    if (attr(r, "TargetMode") === "External") continue;
    found.set(attr(r, "Id") ?? "", { type: attr(r, "Type") ?? "", path: resolve(part.slice(0, at), attr(r, "Target") ?? "") });
  }
  return found;
}

function resolve(folder: string, target: string): string {
  const parts: string[] = [];
  for (const piece of (target.startsWith("/") ? target : folder + target).split("/")) {
    if (piece === "..") parts.pop();
    else if (piece !== "" && piece !== ".") parts.push(piece);
  }
  return parts.join("/");
}

function mainPart(files: Record<string, Uint8Array>): string {
  const bytes = files["_rels/.rels"];
  const target = bytes && kids(parse(bytes).documentElement, "Relationship").find((r) => attr(r, "Type")?.endsWith("/officeDocument"));
  return resolve("", attr(target, "Target") ?? "word/document.xml");
}

/** Makes the elements `docx-preview` asks for, with the looks worked out before. */
function maker(out: Document, notes: Map<string, Note>): (wanted: Wanted | Node | string) => Node {
  const make = (wanted: Wanted | Node | string): Node => {
    if (typeof wanted === "string") return out.createTextNode(wanted);
    if ("nodeType" in wanted) return wanted as Node;
    const { ns, tagName, className, lang, style, children } = wanted as Wanted;
    if (tagName === "#fragment") {
      const fragment = out.createDocumentFragment();
      for (const c of children ?? []) fragment.appendChild(make(c));
      return fragment;
    }
    if (tagName === "#comment") return out.createComment("");
    if (tagName === "style") return fontFace(out, String(children?.[0] ?? ""));

    const note = lang === undefined ? undefined : notes.get(lang);
    if (note?.node) return note.node;
    // A drawing comes as a `div`, which ends the paragraph it is in once the HTML is read again.
    const name = tagName === "div" && className !== "docx-wrapper" ? "span" : tagName;
    const el = ns && name === tagName ? out.createElementNS(ns, name) : out.createElement(name);
    const names = note ? note.className : /^docx(-wrapper)?$/.test(className ?? "") ? className : "";
    if (names) el.setAttribute("class", names);
    if (note?.lang) el.setAttribute("lang", note.lang);
    if (note?.stops !== undefined) el.setAttribute("data-stops", note.stops);
    if (style && typeof style === "object") applyStyle(el as HTMLElement, style, tagName);
    copyProperties(el, wanted as Wanted);
    for (const c of children ?? []) el.appendChild(make(c));
    return el;
  };
  return make;
}

function applyStyle(el: HTMLElement, style: Record<string, string>, tagName: string): void {
  if (tagName === "col") el.style.width = style["width"] ?? "";
  else if (tagName === "img" || tagName === "div") for (const [k, v] of Object.entries(style)) if (PICTURE_STYLE.has(k)) el.style.setProperty(k, v);
}

function copyProperties(el: Element, wanted: Wanted): void {
  for (const name of ["colSpan", "rowSpan"] as const) if (typeof wanted[name] === "number") (el as HTMLTableCellElement)[name] = wanted[name];
  if (typeof wanted["id"] === "string") el.id = wanted["id"];
  const href = wanted["href"];
  if (typeof href === "string" && /^(https?:|mailto:|#)/i.test(href)) el.setAttribute("href", href);
}

function fontFace(out: Document, css: string): Node {
  const [, family, data, rest] = EMBEDDED_FONT.exec(css) ?? [];
  if (!family || !data) return out.createComment("");
  const style = out.createElement("style");
  style.textContent = `@font-face{font-family:"${family}";src:url(${data});${rest}}`;
  return style;
}
