/**
 * `numbering.xml` — where list semantics actually live.
 *
 * This module exists because of a specific, measured defect. Inspecting real
 * documents (docs/CORPUS.md §2.3) found that **all 50 list items across two files
 * used `ListParagraph` + `numPr`**. The style name says nothing about whether a list
 * is ordered; that information is only in the numbering definition this file
 * resolves. An adapter that reads `w:pStyle` and ignores `w:numPr` therefore turns
 * every numbered list into a bullet list — which is precisely the defect
 * `word-to-markdown-js` documents in its own README.
 *
 * Resolution order for a list item at (numId, ilvl):
 *   w:num[numId] -> w:lvlOverride[ilvl]?     (per-instance override, incl. startOverride)
 *                -> w:abstractNumId
 *   w:abstractNum[abstractNumId] -> w:lvl[ilvl]
 */
import type { NumberingDefinition } from "@markforge/ir";

/** One level of a numbering definition, as the schema declares it. */
export type NumberingLevel = NumberingDefinition["levels"][number];

/** Twentieths of a point to points. */
const twipsToPt = (n: number): number => n / 20;
import { attr, boolVal, childNamed, childrenNamed, intVal, table, val, type XmlElement } from "./xml.js";

/**
 * `w:numFmt` values that render as an unordered marker. Everything else — decimal,
 * lowerRoman, upperLetter, ordinal, chicago, the CJK and Hebrew formats — is ordered.
 *
 * Defaulting to *ordered* for unrecognised formats is deliberate: OOXML defines
 * dozens of numbering formats and new ones appear, but the unordered set is closed
 * and small. Guessing "bullet" for an unknown format would reintroduce exactly the
 * bug this module exists to prevent.
 */
const UNORDERED_FORMATS = new Set(["bullet", "none"]);

export function isOrderedFormat(numFmt: string | undefined): boolean {
  if (!numFmt) return false;
  return !UNORDERED_FORMATS.has(numFmt);
}

/** `w:ilvl` of the deepest list Word has: nine levels, counted from 0. */
export const DEEPEST_LEVEL = 8;

/** A level as Word takes it. A larger one would size a table by whatever number the file names. */
export function clampLevel(level: number | undefined): number {
  return level === undefined || Number.isNaN(level) ? 0 : Math.min(DEEPEST_LEVEL, Math.max(0, level));
}

const levelOf = (el: XmlElement): number => clampLevel(Number.parseInt(attr(el, "ilvl") ?? "0", 10));

function parseLevel(lvl: XmlElement): NumberingLevel {
  const ilvl = levelOf(lvl);
  const numFmt = val(childNamed(lvl, "numFmt"));
  const lvlText = val(childNamed(lvl, "lvlText"));
  const start = intVal(childNamed(lvl, "start"));
  const isLgl = boolVal(childNamed(lvl, "isLgl"));
  const restartAfter = intVal(childNamed(lvl, "lvlRestart"));

  const pPr = childNamed(lvl, "pPr");
  const ind = pPr ? childNamed(pPr, "ind") : undefined;
  const leftRaw = ind ? (attr(ind, "left") ?? attr(ind, "start")) : undefined;
  const hangingRaw = ind ? attr(ind, "hanging") : undefined;

  const out: NumberingLevel = { ilvl, format: numFmt ?? "bullet" };
  // Word allows 31 characters. It is repeated for every item, so its length is not left to the file.
  if (lvlText !== undefined) out.levelText = lvlText.slice(0, 100);
  if (start !== undefined) out.startAt = start;
  if (isLgl) out.isLegal = true;
  if (restartAfter !== undefined) out.restartAfterLevel = restartAfter;
  if (leftRaw !== undefined) {
    const n = Number.parseInt(leftRaw, 10);
    if (Number.isFinite(n)) out.indentLeftPt = twipsToPt(n);
  }
  if (hangingRaw !== undefined) {
    const n = Number.parseInt(hangingRaw, 10);
    if (Number.isFinite(n)) out.hangingIndentPt = twipsToPt(n);
  }
  return out;
}

export interface ParsedNumbering {
  /** Keyed by `w:numId`, which is what a paragraph's `w:numPr` references. */
  definitions: Record<string, NumberingDefinition>;
  /** Abstract definitions, kept for renderers that write numbering back out. */
  abstract: Record<string, NumberingLevel[]>;
  /**
   * `w:startOverride` per `w:numId`, then per level. Word restarts the count the first time a
   * paragraph uses that `w:num`; without one, every `w:num` of an abstract definition shares a
   * single running count.
   */
  restarts: Record<string, Record<number, number>>;
  /** Style id to level, per `w:numId`: `Heading 2` can be level 2 without saying so itself. */
  styleLevels: Record<string, Record<string, number>>;
}

export function parseNumbering(
  numberingRoot: XmlElement | undefined,
  /** The `w:numId` a list style names, for the definitions that only point at one. */
  numIdOfStyle: (styleId: string) => string | undefined = () => undefined,
): ParsedNumbering {
  const abstract = table<NumberingLevel[]>();
  const definitions = table<NumberingDefinition>();
  const restarts: ParsedNumbering["restarts"] = table();
  const styleLevels: ParsedNumbering["styleLevels"] = table();
  if (!numberingRoot) return { definitions, abstract, restarts, styleLevels };

  const links = new Map<string, string>();
  const levelStyles = new Map<string, Record<string, number>>();
  for (const an of childrenNamed(numberingRoot, "abstractNum")) {
    const id = attr(an, "abstractNumId");
    if (!id) continue;
    const levels = childrenNamed(an, "lvl");
    abstract[id] = levels.map(parseLevel);
    const link = val(childNamed(an, "numStyleLink"));
    if (link !== undefined) links.set(id, link);
    const styles = table<number>();
    for (const lvl of levels) {
      const style = val(childNamed(lvl, "pStyle"));
      if (style !== undefined) styles[style] = levelOf(lvl);
    }
    levelStyles.set(id, styles);
  }

  const abstractOf = new Map<string, string>();
  for (const num of childrenNamed(numberingRoot, "num")) {
    const numId = attr(num, "numId");
    const abstractId = val(childNamed(num, "abstractNumId"));
    if (numId !== undefined && abstractId !== undefined) abstractOf.set(numId, abstractId);
  }
  /** A definition with `w:numStyleLink` has no levels; they are in the one its style names. */
  const followLink = (id: string): string => {
    const style = links.get(id);
    const target = style === undefined ? undefined : abstractOf.get(numIdOfStyle(style) ?? "");
    return target !== undefined && !links.has(target) ? target : id;
  };

  for (const num of childrenNamed(numberingRoot, "num")) {
    const numId = attr(num, "numId");
    if (!numId) continue;
    const named = abstractOf.get(numId);
    const abstractId = named === undefined ? undefined : followLink(named);
    const base = (abstractId !== undefined ? abstract[abstractId] : undefined) ?? [];
    // Copy before applying overrides: two w:num entries can share one abstractNum,
    // and mutating the shared array would leak one list's override into the other.
    const levels: NumberingLevel[] = base.map((l) => ({ ...l }));

    for (const ov of childrenNamed(num, "lvlOverride")) {
      const ilvl = levelOf(ov);
      const idx = levels.findIndex((l) => l.ilvl === ilvl);
      const replacement = childNamed(ov, "lvl");
      const startOverride = intVal(childNamed(ov, "startOverride"));

      if (replacement) {
        const parsed = parseLevel(replacement);
        parsed.ilvl = ilvl;
        if (idx === -1) levels.push(parsed);
        else levels[idx] = parsed;
      }
      if (startOverride !== undefined) {
        (restarts[numId] ??= {})[ilvl] = startOverride;
        const target = levels.findIndex((l) => l.ilvl === ilvl);
        if (target === -1) {
          levels.push({ ilvl, format: "decimal", startAt: startOverride });
        } else {
          levels[target] = { ...levels[target]!, startAt: startOverride };
        }
      }
    }

    levels.sort((a, b) => a.ilvl - b.ilvl);
    const def: NumberingDefinition = { numberingId: numId, levels };
    if (abstractId !== undefined) {
      def.abstractId = abstractId;
      const styles = levelStyles.get(abstractId);
      if (styles !== undefined) styleLevels[numId] = styles;
    }
    definitions[numId] = def;
  }

  return { definitions, abstract, restarts, styleLevels };
}

/** What Word prints in front of a paragraph. */
export interface ListNumber {
  /** The count at the paragraph's own level. */
  value: number;
  /** The whole marker as Word shows it, such as `2.1.` or `(b)`. Empty for a bullet. */
  label: string;
}

/**
 * Counts numbered paragraphs the way Word does.
 *
 * The counters belong to the *abstract* definition, not to the list a reader sees: a list
 * interrupted by a picture carries on at 3 because nothing restarted it, and a heading at
 * level 1 resets level 2 even when a page of text sits between them. So one counter object
 * must see every numbered paragraph of the document, in order.
 */
export class ListCounter {
  private readonly counts = new Map<string, (number | undefined)[]>();
  private readonly seen = new Set<string>();

  constructor(private readonly numbering: ParsedNumbering) {}

  next(numberingId: string, level: number): ListNumber {
    const ilvl = clampLevel(level);
    const def = this.numbering.definitions[numberingId];
    const levelAt = (i: number): NumberingLevel | undefined => def?.levels.find((l) => l.ilvl === i);
    const key = def?.abstractId ?? `num:${numberingId}`;
    const counts = this.counts.get(key) ?? [];
    this.counts.set(key, counts);

    const override = this.numbering.restarts[numberingId]?.[ilvl];
    const first = `${numberingId}/${ilvl}`;
    const restart = override !== undefined && !this.seen.has(first);
    this.seen.add(first);

    const current = counts[ilvl];
    const value = restart ? override : current === undefined ? (levelAt(ilvl)?.startAt ?? 1) : current + 1;
    counts[ilvl] = value;
    for (let i = ilvl + 1; i < counts.length; i += 1) {
      if (levelAt(i)?.restartAfterLevel !== 0) counts[i] = undefined;
    }
    // A level that was skipped shows, and then counts from, its first number.
    for (let i = 0; i < ilvl; i += 1) counts[i] ??= levelAt(i)?.startAt ?? 1;

    const own = levelAt(ilvl);
    if (own === undefined || !isOrderedFormat(own.format)) return { value, label: "" };
    const label = (own.levelText ?? `%${ilvl + 1}.`).replace(/%([1-9])/g, (_, d: string) => {
      const i = Number(d) - 1;
      const format = own.isLegal === true ? "decimal" : (levelAt(i)?.format ?? "decimal");
      return formatNumber(counts[i] ?? 1, format);
    });
    return { value, label: label.trim() };
  }
}

/** One count in a `w:numFmt` style. Formats beyond the Latin ones are shown as digits. */
export function formatNumber(n: number, format: string): string {
  switch (format) {
    case "none":
    case "bullet":
      return "";
    case "decimalZero":
      return n < 10 ? `0${n}` : String(n);
    case "lowerLetter":
    case "upperLetter": {
      if (n < 1) return String(n);
      // Word repeats the letter past z: 27 is `aa`, 28 is `bb`.
      const letter = String.fromCharCode(97 + ((n - 1) % 26)).repeat(Math.min(20, Math.ceil(n / 26)));
      return format === "upperLetter" ? letter.toUpperCase() : letter;
    }
    case "lowerRoman":
    case "upperRoman": {
      if (n < 1 || n > 3999) return String(n);
      let rest = n;
      let out = "";
      for (const [value, digits] of ROMAN) while (rest >= value) { out += digits; rest -= value; }
      return format === "upperRoman" ? out : out.toLowerCase();
    }
    case "ordinal": {
      const teen = n % 100 >= 11 && n % 100 <= 13;
      return `${n}${teen ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th")}`;
    }
    default:
      return String(n);
  }
}

const ROMAN: [number, string][] = [
  [1000, "M"], [900, "CM"], [500, "D"], [400, "CD"], [100, "C"], [90, "XC"],
  [50, "L"], [40, "XL"], [10, "X"], [9, "IX"], [5, "V"], [4, "IV"], [1, "I"],
];

export interface ListItemInfo {
  numberingId: string;
  level: number;
  isOrdered: boolean;
  format: string;
  /** Present when this item restarts numbering (w:startOverride). */
  restartsAt?: number;
  indentLeftPt?: number;
  /** The marker pattern, such as `%1.%2.`, or the bullet character. */
  levelText?: string;
  /** Two `w:num` entries with the same abstract definition are one list to a reader. */
  abstractId?: string;
}

/**
 * Resolves a paragraph's list membership. Returns undefined when the paragraph is
 * not a list item.
 *
 * A `numId` of "0" means "explicitly not numbered" in OOXML — it is how Word
 * removes list membership inherited from a style. Treating it as a real list is a
 * subtle bug that produces stray single-item lists.
 */
export function resolveListItem(
  numbering: ParsedNumbering,
  numberingId: string | undefined,
  level: number | undefined,
): ListItemInfo | undefined {
  if (numberingId === undefined || numberingId === "0") return undefined;
  const def = numbering.definitions[numberingId];
  if (!def) return undefined;
  const ilvl = clampLevel(level);
  const lvl = def.levels.find((l) => l.ilvl === ilvl) ?? def.levels[0];
  if (!lvl) return undefined;

  const info: ListItemInfo = {
    numberingId,
    level: ilvl,
    // The decision this whole module exists for: ordered-vs-unordered comes from
    // numFmt, never from the paragraph's style name.
    isOrdered: isOrderedFormat(lvl.format),
    format: lvl.format,
  };
  if (lvl.startAt !== undefined && lvl.startAt !== 1) info.restartsAt = lvl.startAt;
  if (lvl.indentLeftPt !== undefined) info.indentLeftPt = lvl.indentLeftPt;
  if (lvl.levelText !== undefined) info.levelText = lvl.levelText;
  if (def.abstractId !== undefined) info.abstractId = def.abstractId;
  return info;
}
