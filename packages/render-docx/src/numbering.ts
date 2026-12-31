/**
 * List numbering.
 *
 * Each list has its own definition, so no list can continue another's count. A list nested in
 * one of the same kind shares its parent's definition and is told apart by level alone, which
 * is how Word writes it and what a reader groups by.
 */
import { attr, childElements, isElement, type XmlElement } from "@markforge/ooxml";
import { DECLARATION, ROOT_ATTRIBUTES, fragment, type DocxPackage } from "./package-parts.js";

export type ListKind = "bullet" | "ordered" | "task";

interface Definition {
  id: number;
  abstractId: number;
  kind: ListKind;
  /** The level it was started at. Formats are counted from there: a list nested in bullets starts at 1. */
  base: number;
  start: number;
  hanging: number;
}

export const LIST_INDENT = 720;
export const LIST_STEP = 360;
export const DEEPEST_LEVEL = 8;
/** Narrower than a bullet's, so the text beside a checkbox lines up with the text beside a bullet. */
const TASK_HANGING = 280;

/** Word's own three bullets, in the fonts Word uses for them. */
const BULLETS = [
  ["\uf0b7", "Symbol"],
  ["o", "Courier New"],
  ["\uf0a7", "Wingdings"],
] as const;

export class NumberingTable {
  private readonly definitions: Definition[] = [];
  private nextId: number;
  private nextAbstract: number;

  /** Continues after whatever the template already numbers. */
  constructor(existing: XmlElement | undefined) {
    const highest = (local: string, id: string): number =>
      Math.max(0, ...(existing ? childElements(existing) : []).filter((el) => el.local === local).map((el) => Number(attr(el, id)) || 0));
    this.nextId = highest("num", "numId") + 1;
    this.nextAbstract = highest("abstractNum", "abstractNumId") + 1;
  }

  add(kind: ListKind, base: number, start: number, items: number): number {
    const id = this.nextId++;
    const digits = String(start + items).length;
    const hanging = kind === "task" ? TASK_HANGING : digits > 2 ? Math.min(LIST_INDENT, 240 + 110 * digits) : LIST_STEP;
    this.definitions.push({ id, abstractId: this.nextAbstract++, kind, base, start, hanging });
    return id;
  }

  hanging(id: number): number {
    return this.definitions.find((d) => d.id === id)?.hanging ?? LIST_STEP;
  }

  write(pkg: DocxPackage): void {
    const path = pkg.partOfKind("numbering");
    const root = path === undefined ? undefined : pkg.xml(path);
    const abstracts = this.definitions.map(abstractXml).join("");
    const nums = this.definitions.map((d) => `<w:num w:numId="${d.id}"><w:abstractNumId w:val="${d.abstractId}"/></w:num>`).join("");
    if (path === undefined || !root) {
      pkg.setPart("numbering", "word/numbering.xml", `${DECLARATION}<w:numbering${ROOT_ATTRIBUTES}>${abstracts}${nums}</w:numbering>`);
      return;
    }
    // Word insists on the order: every definition, then every list, then the clean-up mark.
    const insertBefore = (locals: string[], xml: string): void => {
      const at = root.children.findIndex((c) => isElement(c) && locals.includes(c.local));
      root.children.splice(at === -1 ? root.children.length : at, 0, ...fragment(xml));
    };
    if (this.definitions.length > 0) {
      insertBefore(["num", "numIdMacAtCleanup"], abstracts);
      insertBefore(["numIdMacAtCleanup"], nums);
    }
    pkg.setPart("numbering", path, root);
  }
}

function abstractXml(d: Definition): string {
  const levels = Array.from({ length: DEEPEST_LEVEL + 1 }, (_, i) => {
    const depth = Math.max(0, i - d.base);
    const hanging = i === d.base ? d.hanging : d.kind === "task" ? TASK_HANGING : LIST_STEP;
    const ind = `<w:pPr><w:ind w:left="${LIST_INDENT + LIST_STEP * i}" w:hanging="${hanging}"/></w:pPr>`;
    const level = (format: string, text: string, extra = "", after = ""): string =>
      `<w:lvl w:ilvl="${i}"><w:start w:val="${i === d.base ? d.start : 1}"/><w:numFmt w:val="${format}"/>${extra}` +
      `<w:lvlText w:val="${text}"/><w:lvlJc w:val="left"/>${ind}${after}</w:lvl>`;
    if (d.kind === "ordered") return level(["decimal", "lowerLetter", "lowerRoman"][depth % 3]!, `%${i + 1}.`);
    if (d.kind === "task") return level("bullet", "", `<w:suff w:val="nothing"/>`);
    const [glyph, font] = BULLETS[depth % 3]!;
    return level("bullet", glyph, "", `<w:rPr><w:rFonts w:ascii="${font}" w:hAnsi="${font}" w:cs="${font}" w:hint="default"/></w:rPr>`);
  });
  return `<w:abstractNum w:abstractNumId="${d.abstractId}"><w:multiLevelType w:val="multilevel"/>${levels.join("")}</w:abstractNum>`;
}
