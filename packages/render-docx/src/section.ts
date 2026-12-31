/** The page: its size and margins, and what is printed at the top and bottom of it. */
import { attr, childElements, childNamed, encodeEntities, isElement, resolveTarget, serializeElement, type XmlElement } from "@markforge/ooxml";
import type { StyleBook, TextArea } from "./context.js";
import { DECLARATION, ROOT_ATTRIBUTES, fragment, type DocxPackage } from "./package-parts.js";

export interface PageSetup {
  size?: "letter" | "a4";
  orientation?: "portrait" | "landscape";
  marginMm?: number;
}

export interface PageFurniture {
  header?: string;
  footer?: string;
  pageNumbers?: boolean;
}

const PORTRAIT = { letter: [12240, 15840], a4: [11906, 16838] } as const;
const DEFAULT =
  `<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/>` +
  `<w:cols w:space="720"/></w:sectPr>`;

/** The template's own section with whatever the caller asked for changed, or a plain one. */
export function sectionFor(template: XmlElement | undefined, page: PageSetup = {}): XmlElement {
  const section = template ?? fragment(DEFAULT)[0]!;
  let size = childNamed(section, "pgSz");
  let margins = childNamed(section, "pgMar");
  if (!size || !margins) {
    const usual = fragment(DEFAULT)[0]!;
    const missing = [...(size ? [] : [childNamed(usual, "pgSz")!]), ...(margins ? [] : [childNamed(usual, "pgMar")!])];
    const at = section.children.findIndex((c) => isElement(c) && !["headerReference", "footerReference", "footnotePr", "endnotePr", "type", "pgSz"].includes(c.local));
    section.children.splice(at === -1 ? section.children.length : at, 0, ...missing);
    size = childNamed(section, "pgSz")!;
    margins = childNamed(section, "pgMar")!;
  }

  let width = twips(size, "w", 12240);
  let height = twips(size, "h", 15840);
  if (page.size) [width, height] = width > height ? [PORTRAIT[page.size][1], PORTRAIT[page.size][0]] : PORTRAIT[page.size];
  if (page.orientation && (page.orientation === "landscape") !== width > height) [width, height] = [height, width];
  if (page.size || page.orientation) {
    size.attrs = { "w:w": String(width), "w:h": String(height), ...(width > height ? { "w:orient": "landscape" } : {}) };
  }
  if (page.marginMm !== undefined && Number.isFinite(page.marginMm)) {
    // More than a third of the page on each side would leave no room for text.
    const margin = Math.round(Math.min(Math.max(0, page.marginMm) * 56.6929, Math.min(width, height) / 3));
    for (const side of ["top", "right", "bottom", "left"]) margins.attrs[`w:${side}`] = String(margin);
    for (const side of ["header", "footer"]) margins.attrs[`w:${side}`] = String(Math.min(twips(margins, side, 720), Math.round(margin / 2)));
  }
  return section;
}

const twips = (el: XmlElement, name: string, fallback: number): number => {
  const n = Number.parseInt(attr(el, name) ?? "", 10);
  return Number.isFinite(n) ? Math.abs(n) : fallback;
};

/** The room for text: one column's width where there are several. */
export function textArea(section: XmlElement): TextArea {
  const size = childNamed(section, "pgSz")!;
  const margins = childNamed(section, "pgMar")!;
  const width = twips(size, "w", 12240) - twips(margins, "left", 1440) - twips(margins, "right", 1440) - twips(margins, "gutter", 0);
  const height = twips(size, "h", 15840) - twips(margins, "top", 1440) - twips(margins, "bottom", 1440);
  const columns = childNamed(section, "cols");
  const count = columns ? Math.max(1, twips(columns, "num", 1)) : 1;
  const gap = columns ? twips(columns, "space", 720) : 0;
  return { width: Math.max(1440, Math.floor((width - gap * (count - 1)) / count)), height: Math.max(1440, height) };
}

/** Adds the header and footer asked for. The template's own stay unless they are replaced. */
export function addFurniture(section: XmlElement, furniture: PageFurniture, pkg: DocxPackage, styles: StyleBook, area: TextArea): void {
  const { header, footer, pageNumbers } = furniture;
  if (header) attach("header", `<w:p>${pPr("header")}${run(header)}</w:p>`);

  const current = reference("footer");
  const target = pkg.relationshipsOf(pkg.documentPath).all().find((r) => r.id === current?.attrs["r:id"])?.target;
  const path = target === undefined ? undefined : resolveTarget(pkg.documentPath, target);
  const existing = path === undefined ? undefined : pkg.xml(path);
  if (footer) {
    const number = pageNumbers ? `<w:r><w:tab/></w:r>${PAGE_NUMBER}` : "";
    attach("footer", `<w:p>${pPr("footer", pageNumbers ? `<w:tabs><w:tab w:val="right" w:pos="${area.width}"/></w:tabs>` : "")}${run(footer)}${number}</w:p>`);
  } else if (pageNumbers) {
    const numbered = existing && /\bPAGE\b/.test(serializeElement(existing));
    const line = `<w:p>${pPr("footer", "", '<w:jc w:val="center"/>')}${PAGE_NUMBER}</w:p>`;
    // A template's footer keeps its text and gains the number, unless it has one.
    const kept = existing ? childElements(existing).filter((el) => el.local !== "p" || /<w:(t|drawing|pict|fldChar|fldSimple)\b/.test(serializeElement(el))) : [];
    if (path === undefined || !existing || kept.length === 0) attach("footer", line);
    else if (!numbered) {
      existing.children.push(...fragment(line));
      pkg.setPart("footer", path, existing);
    }
  }

  function reference(kind: string): XmlElement | undefined {
    return childElements(section).find((el) => el.local === `${kind}Reference` && (attr(el, "type") ?? "default") === "default");
  }
  function attach(kind: "header" | "footer", content: string): void {
    const tag = kind === "header" ? "hdr" : "ftr";
    const part = pkg.freePath(kind);
    const id = pkg.setPart(kind, part, `${DECLARATION}<w:${tag}${ROOT_ATTRIBUTES}>${content}</w:${tag}>`);
    section.children = section.children.filter((c) => c !== reference(kind));
    section.children.unshift(...fragment(`<w:${kind}Reference w:type="default" r:id="${id}"/>`));
  }
  function pPr(role: string, before = "", after = ""): string {
    const style = styles.id(role);
    return `<w:pPr>${style === undefined ? "" : `<w:pStyle w:val="${encodeEntities(style)}"/>`}${before}${after}</w:pPr>`;
  }
  function run(text: string): string {
    return `<w:r><w:t xml:space="preserve">${encodeEntities(text.replace(/\s+/g, " "))}</w:t></w:r>`;
  }
}

const PAGE_NUMBER =
  `<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> PAGE </w:instrText></w:r>` +
  `<w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>1</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>`;
