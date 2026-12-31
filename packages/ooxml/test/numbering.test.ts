import { describe, expect, it } from "vitest";
import { ListCounter, formatNumber, parseNumbering, resolveListItem } from "../src/numbering.js";
import { parseXml } from "../src/xml.js";

const lvl = (i: number, format: string, text: string, extra = ""): string =>
  `<w:lvl w:ilvl="${i}"><w:start w:val="1"/><w:numFmt w:val="${format}"/><w:lvlText w:val="${text}"/>${extra}</w:lvl>`;
const numbering = parseNumbering(
  parseXml(
    `<w:numbering>` +
      `<w:abstractNum w:abstractNumId="0">${lvl(0, "decimal", "%1.")}${lvl(1, "lowerLetter", "%1%2)")}${lvl(2, "lowerRoman", "%1.%2.%3", "<w:isLgl/>")}</w:abstractNum>` +
      `<w:abstractNum w:abstractNumId="1"><w:numStyleLink w:val="Outline"/></w:abstractNum>` +
      `<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>` +
      `<w:num w:numId="2"><w:abstractNumId w:val="0"/></w:num>` +
      `<w:num w:numId="3"><w:abstractNumId w:val="0"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="1"/></w:lvlOverride></w:num>` +
      `<w:num w:numId="4"><w:abstractNumId w:val="1"/></w:num>` +
      `</w:numbering>`,
  ),
  (style) => (style === "Outline" ? "1" : undefined),
);

describe("ListCounter", () => {
  const labels = (...steps: [string, number][]): string[] => {
    const counter = new ListCounter(numbering);
    return steps.map(([id, level]) => counter.next(id, level).label);
  };

  it("counts by level, resets deeper levels and writes each in its own style", () => {
    expect(labels(["1", 0], ["1", 1], ["1", 1], ["1", 2], ["1", 0], ["1", 1])).toEqual(["1.", "1a)", "1b)", "1.2.1", "2.", "2a)"]);
  });

  it("goes on across two lists of one definition, and restarts where the file says so, once", () => {
    expect(labels(["1", 0], ["2", 0], ["3", 0], ["3", 0], ["1", 0])).toEqual(["1.", "2.", "1.", "2.", "3."]);
  });

  it("starts a skipped level at its first number", () => {
    expect(labels(["1", 2], ["1", 0])).toEqual(["1.1.1", "2."]);
  });

  it("follows a definition that only points at a list style", () => {
    expect(labels(["4", 0], ["1", 0])).toEqual(["1.", "2."]);
  });
});

describe("numbering in a file made to cause harm", () => {
  const read = (id: string, level: string): ReturnType<typeof parseNumbering> =>
    parseNumbering(
      parseXml(
        `<w:numbering><w:abstractNum w:abstractNumId="${id}">${lvl(0, "decimal", "%1.")}</w:abstractNum><w:num w:numId="${id}"><w:abstractNumId w:val="${id}"/>` +
          `<w:lvlOverride w:ilvl="${level}"><w:startOverride w:val="3"/></w:lvlOverride></w:num></w:numbering>`,
      ),
    );

  // One such file made every later conversion in the same process fail.
  it.each(["__proto__", "constructor", "toString"])("takes %s as an ordinary id", (id) => {
    const counter = new ListCounter(read(id, "0"));
    expect([counter.next(id, 0).label, counter.next(id, 0).label]).toEqual(["3.", "4."]);
    expect(Object.keys(Object.prototype)).toEqual([]);
    expect(({} as Record<number, unknown>)[0]).toBeUndefined();
  });

  // The level sized a table: a file of 700 bytes used up all memory.
  it("keeps a level inside the nine there are", () => {
    const parsed = read("1", "1000000000");
    expect(parsed.definitions["1"]!.levels.map((l) => l.ilvl)).toEqual([0, 8]);
    expect(new ListCounter(parsed).next("1", 1_000_000_000).value).toBe(3);
    expect(resolveListItem(parsed, "1", -5)?.level).toBe(0);
  });
});

it("writes numbers the way Word does", () => {
  expect([formatNumber(28, "lowerLetter"), formatNumber(1994, "upperRoman"), formatNumber(12, "ordinal"), formatNumber(22, "ordinal"), formatNumber(7, "decimalZero"), formatNumber(3, "japaneseCounting")]).toEqual(["bb", "MCMXCIV", "12th", "22nd", "07", "3"]);
});
