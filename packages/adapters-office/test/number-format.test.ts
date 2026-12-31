import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { formatNumber, formatText, general, serialOf } from "../src/number-format.js";

/** Format, stored value, and what Excel showed for it, recorded from Excel itself. */
const RECORDED = JSON.parse(readFileSync(new URL("../../../fixtures/office/number-formats.json", import.meta.url), "utf8")) as [string, number | string, string][];

/** Excel pads with spaces and fills the column with `*x`. Neither belongs in running text. */
const asText = (format: string, shown: string): string =>
  (/\*/.test(format) ? shown.replace(/(-)-{5,}/, "").replace(/\$ +/, "$") : shown).replace(/ +/g, " ").trim();

describe("number formats, against what Excel showed", () => {
  it.each(RECORDED)("%s of %s", (format, value, shown) => {
    const text = typeof value === "number" ? formatNumber(value, format).text : formatText(value, format);
    expect(text).toBe(asText(format, shown));
  });
});

describe("number formats beyond the recording", () => {
  it("counts days from 1904 when the workbook does", () => {
    expect(formatNumber(44919, "yyyy-mm-dd", true).text).toBe("2026-12-25");
  });

  it("says when a date's form depends on the reader's region", () => {
    expect(formatNumber(46381, "[$-F800]dddd, mmmm dd, yyyy").regional).toBe(true);
    expect(formatNumber(46381, "[$-407]mmmm yyyy").regional).toBe(true);
    expect(formatNumber(46381, "[$-409]mmmm yyyy").regional).toBe(false);
  });

  it("falls back to the plain number for a date no calendar has", () => {
    expect(formatNumber(-5, "yyyy-mm-dd").text).toBe("-5");
    expect(formatNumber(1e9, "yyyy-mm-dd").text).toBe("1000000000");
  });

  it("switches General to scientific at the ends of its range", () => {
    expect([99999999999, 1e11, 9.999999e11, 1.5e-10, 1e-9, 12345678901.5].map(general)).toEqual(["99999999999", "1E+11", "1E+12", "1.5E-10", "0.000000001", "12345678902"]);
  });

  it("reads an ISO date back to a serial number", () => {
    expect(serialOf("2026-12-25T12:00:00", false)).toBe(46381.5);
    expect(serialOf("2026-12-25", true)).toBe(44919);
  });

  it("never throws on a format that makes no sense", () => {
    for (const f of ["", ";;;", "[", '"', "\\", "/", "E+", "0/0/0", ".", "%", ",", "[$", "?/", "yyyy[", "*", "_"]) {
      expect(() => formatNumber(1.5, f)).not.toThrow();
      expect(() => formatText("x", f)).not.toThrow();
    }
  });
});
