/** What the page itself decides: its theme, its colours, its advice, and where old addresses lead. */
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { cleanAssistantText } from "../../../packages/adapters-md/src/clean.js";
import { themeScript } from "@/components/site/theme";
import { checksOf } from "@/lib/checks";
import type { Finding } from "@/lib/engine-protocol";
import { defaultSettings, pdfDesign, type FlavorData } from "@/lib/formats";
import { hasLostFormatting, problemsInText, withoutCitationMarks } from "@/lib/paste-help";
import nextConfig from "../next.config";

describe("the theme", () => {
  /** Runs the script of the first paint in a browser that prefers dark. */
  const opened = (stored: string | null, storage = { getItem: () => stored }): string => {
    let theme = "";
    runInNewContext(themeScript, {
      localStorage: storage,
      matchMedia: () => ({ matches: true }),
      document: { documentElement: { setAttribute: (_: string, value: string) => (theme = value) } },
    });
    return theme;
  };

  it("is light for everyone who did not choose dark here, whatever their system prefers", () => {
    expect(opened(null)).toBe("light");
    expect(opened("system")).toBe("light");
    expect(opened("light")).toBe("light");
    expect(opened("dark")).toBe("dark");
  });

  it("is light where storage cannot be read", () => {
    const blocked = { getItem: (): string | null => { throw new Error("blocked"); } };
    expect(opened(null, blocked)).toBe("light");
  });

  it("asks nobody's system in the styles either", () => {
    expect(css).not.toMatch(/prefers-color-scheme/);
  });
});

const css = readFileSync(new URL("../src/app/globals.css", import.meta.url), "utf8");

describe("the colours", () => {
  const theme = (selector: string): Record<string, string> => {
    const block = css.slice(css.indexOf(`${selector} {`), css.indexOf("}", css.indexOf(`${selector} {`)));
    return Object.fromEntries([...block.matchAll(/--([\w-]+): (#[0-9a-f]{6});/g)].map((m) => [m[1]!, m[2]!]));
  };
  const luminance = (hex: string): number => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  };
  const contrast = (a: string, b: string): number => {
    const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (light! + 0.05) / (dark! + 0.05);
  };

  it.each([[":root"], ['[data-theme="dark"]']])("can be read in %s", (selector) => {
    const c = theme(selector);
    const text: [string, string][] = [
      ["ink", "desk"], ["ink", "sheet"], ["ink", "track"], ["muted", "desk"], ["muted", "sheet"], ["muted", "track"],
      ["on-fill", "fill"], ["action", "sheet"], ["action", "picked"], ["good", "sheet"], ["warn", "sheet"], ["warn", "warn-wash"], ["ink", "danger-wash"],
    ];
    for (const [on, under] of text) expect(contrast(c[on]!, c[under]!), `${on} on ${under}`).toBeGreaterThanOrEqual(4.5);
    // An edge or a switch has to be seen, not read.
    expect(contrast(c["control"]!, c["sheet"]!)).toBeGreaterThanOrEqual(3);
  });
});

describe("text from an AI chat", () => {
  const MARKS = [
    "\u30104\u2020source\u3011", "\u301012:3\u2020report.pdf\u3011", ":contentReference[oaicite:2]{index=2}", "[oaicite:7]",
    "\ue200cite\ue202turn0search1\ue201", "citeturn0search3turn0news1", "[cite_start]", "[cite: 1, 2]",
  ];

  it.each(MARKS)("finds and removes %j, as the converter's own clean-up does", (mark) => {
    const text = `Sales grew ${mark} this quarter.`;
    expect(problemsInText(text)).toMatchObject([{ kind: "marks", count: 1 }]);
    expect(problemsInText(withoutCitationMarks(text))).toEqual([]);
    expect(withoutCitationMarks(text)).toBe(cleanAssistantText(text));
  });

  it("notices lines that would run together", () => {
    expect(hasLostFormatting("Report\nSales grew this quarter.\nResults\nAgree the budget\nHire two people")).toBe(true);
    expect(hasLostFormatting("Region\tSales\nNorth\t1,204\nSouth\t980")).toBe(true);
  });

  it("leaves ordinary text and Markdown alone", () => {
    const prose = "A long line of prose that an editor wrapped at seventy characters, as many\ndo, and which goes on for a while so that there are enough lines of it to\nlook like something else, which it is not, because every one of the lines\nis as long as the others and ends where the next one begins.";
    for (const text of ["", "One line.", prose, "One paragraph.\n\nAnother.\n\nA third.", "# Title\nText\nText\nText\nText", "- a\n- b\n- c\n- d", "| a | b |\n| - | - |\n| 1 | 2 |\n| 3 | 4 |"]) {
      expect(problemsInText(text), text.slice(0, 30)).toEqual([]);
    }
  });

  it("does not search through a book on every key", () => {
    expect(problemsInText(`${"word ".repeat(100_000)}${MARKS[0]}`)).toEqual([]);
  });
});

describe("what to check", () => {
  const finding = (over: Partial<Finding>): Finding => ({ code: "MF-X-0001", severity: "info", lossy: false, degraded: false, message: "m", places: [], count: 1, ...over });
  const settings = defaultSettings({ defaults: { flavor: "gfm", tables: "auto", comments: false, revisionMode: "clean" }, presets: [] } as unknown as FlavorData);

  it("offers the other way for a table with merged cells, and that way leads back", () => {
    const [asHtml] = checksOf([finding({ code: "MF-RENDER-0007" })], "md").checks;
    const split = asHtml!.fix!.apply(settings);
    expect(split.markdown.tables).toBe("gfm");
    const [flat] = checksOf([finding({ code: "MF-RENDER-0006", lossy: true })], "md").checks;
    expect(flat!.fix!.apply(split).markdown.tables).toBe("auto");
  });

  it("offers no fix that this result has no use for", () => {
    expect(checksOf([finding({ code: "MF-RENDER-0007" })], "html").checks[0]!.fix).toBeUndefined();
    const tracked = finding({ lossy: true, message: "Left out text marked as deleted with tracked changes." });
    expect(checksOf([tracked], "docx").checks[0]!.fix!.apply(settings).docx.revisionMode).toBe("showAll");
    expect(checksOf([tracked], "pdf").checks[0]!.fix).toBeUndefined();
  });

  it("keeps remarks apart from what needs a look", () => {
    const { checks, remarks } = checksOf([finding({}), finding({ lossy: true })], "md");
    expect([checks.length, remarks.length]).toEqual([1, 1]);
  });
});

describe("a PDF", () => {
  const word = defaultSettings({ defaults: { flavor: "gfm", tables: "auto", comments: false, revisionMode: "clean" }, presets: [] } as unknown as FlavorData).docx;

  it("follows the choices made for Word", () => {
    expect(pdfDesign(word, "letter")).toEqual({ look: "report", page: { size: "letter" }, pageNumbers: false });
    const chosen = { ...word, look: "academic", orientation: "landscape", margins: "narrow", header: " Biology 101 ", pageNumbers: true, titleBlock: false } as const;
    expect(pdfDesign(chosen, "a4")).toEqual({
      look: "academic", page: { size: "a4", orientation: "landscape", marginMm: 12.7 }, header: "Biology 101", pageNumbers: true, titleBlock: false,
    });
  });

  it("says plainly which letters it cannot show", () => {
    const message = "12 characters, such as \u6e2f \u53e3, are not in the fonts MarkForge puts in a PDF, so they may look different or show as empty boxes. Word output does not have this limit.";
    const [check] = checksOf([{ code: "MF-X-0001", severity: "warning", lossy: false, degraded: true, message, places: [], count: 1 }], "pdf").checks;
    expect(check!.text).toBe("Some characters, such as \u6e2f \u53e3, show as empty boxes in this PDF. A Word file shows them.");
  });
});

it("finds both problems of a text at once", () => {
  const text = "Findings\nPier one\nPier two\nPier three\u30104\u2020source\u3011";
  expect(problemsInText(text).map((p) => p.kind)).toEqual(["marks", "lost"]);
});

it("leads the old addresses to the new pages", async () => {
  const redirects = (await nextConfig.redirects?.()) ?? [];
  expect(redirects).toEqual([
    { source: "/forge", destination: "/", permanent: true },
    { source: "/compile", destination: "/agents", permanent: true },
  ]);
});
