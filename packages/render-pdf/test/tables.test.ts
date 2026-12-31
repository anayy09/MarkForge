/** Words have to stay in their own column, whatever the table holds. */
import { describe, expect, it } from "vitest";
import type { AnyNode } from "@markforge/ir";
import { toTypst } from "../src/typst.js";
import { doc, fonts, node, para, printed, readPdf, render, text } from "./helpers.js";

const cell = (children: AnyNode[], fields: Record<string, unknown> = {}): AnyNode => node("tableCell", { colSpan: 1, rowSpan: 1, isHeader: false, ...fields }, children);
const row = (...cells: AnyNode[]): AnyNode => node("tableRow", {}, cells);
const table = (...rows: AnyNode[]): AnyNode => node("table", { headerRowCount: 1 }, rows);
const plain = (...values: string[]): AnyNode => row(...values.map((v) => cell([text(v)])));

const RIGHT = 595.28 - 72;

/** Where the columns start and end on the page, from the widths given to Typst. */
function edges(source: string, left: number): number[] {
  const widths = /columns: \(((?:[\d.]+fr, ?)+)\)/.exec(source.replace(/fr,\)/g, "fr, )"))![1]!.split(",").map(parseFloat).filter((n) => n > 0);
  const total = widths.reduce((a, b) => a + b, 0);
  return widths.reduce((at, w) => [...at, at.at(-1)! + (w / total) * (RIGHT - left)], [left]);
}

/** Text that reaches past the end of the columns its cell covers. */
async function escaping(t: AnyNode, left = 72, wrap = (n: AnyNode): AnyNode => n): Promise<string[]> {
  const d = doc([wrap(t)]);
  const at = edges(toTypst(d, { fonts }).source, left);
  return (await readPdf((await render(d)).bytes)).flatMap((page) => page.items)
    .filter((i) => i.y > 50 && i.text.trim() !== "")
    .filter((i) => i.x + i.width > at.find((edge) => edge > i.x + 0.5)!)
    .map((i) => i.text);
}

describe("columns of a table", () => {
  it("fit their longest word beside columns with much more to say", async () => {
    const long = "The level counts readings from more than a day before the flood, which the rule scores as false";
    const t = table(plain("id", "severity", "location", "problem", "fix", "evidence", "effort"), plain("A1", "major", "Part V, Tables 8 and 9", long, long, long, "a week"));
    expect(await escaping(t)).toEqual([]);
    const { source } = toTypst(doc([t]), { fonts });
    expect(source).not.toContain("\\n");
    expect(source).not.toContain("mf-small-table(8");
  });

  it("use smaller text before they break a word", async () => {
    const months = plain("Station", "January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November");
    const t = table(months, plain("Riverside", ...Array<string>(11).fill("1,204.5")));
    expect(await escaping(t)).toEqual([]);
    const { source } = toTypst(doc([t]), { fonts });
    expect(source).toContain("mf-small-table(");
    expect(source).not.toContain("\\n");
  });

  it("break after a hyphen, but never inside a date", () => {
    const { source } = toTypst(doc([table(plain(...Array<string>(14).fill("well-known 2026-01-05")))]), { fonts });
    expect(source).toContain("well-known");
    const wide = toTypst(doc([table(plain(...Array<string>(6).fill("2026-01-05")))]), { fonts }).source;
    expect(wide).toContain('"2026-01-05"');
  });

  it("keep everything a long word says when it has to break", async () => {
    const address = "https://example.org/a/very/long/address/that/does/not/end/anywhere/soon.html";
    const t = table(plain("a", "b", "c"), row(cell([node("inlineCode", { value: address })]), cell([text("x")]), cell([text(address)])));
    expect(await escaping(t)).toEqual([]);
    expect(await printed(doc([t]))).toContain(address);
  });

  it("hold in quotes, merged cells, lists and headings", async () => {
    const wide = "RESPONSIBILITY internationalisation WWWWWWWWWW";
    const columns = Array.from({ length: 9 }, (_, i) => cell([text(i % 2 ? "id" : wide)]));
    const t = table(
      row(...columns),
      row(cell([text(wide)], { colSpan: 3 }), cell([node("list", { ordered: false }, [node("listItem", {}, [para(wide)])])], { colSpan: 2 }), cell([node("heading", { depth: 1 }, [text(wide)])], { colSpan: 4 })),
    );
    // Within the first row every cell is one column, so an edge missed is a word in the next one.
    expect(await escaping(table(row(...columns)), 86, (n) => node("blockquote", {}, [n]))).toEqual([]);
    const d = doc([t]);
    const right = Math.max(...(await readPdf((await render(d)).bytes))[0]!.items.map((i) => i.x + i.width));
    expect(right).toBeLessThan(RIGHT);
  });

  it("hold for tables nobody thought of", async () => {
    let seed = 7;
    const random = (): number => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
    const pick = <T,>(from: readonly T[]): T => from[Math.floor(random() * from.length)]!;
    const words = ["id", "severity", "WWWWWWW", "HTTP", "RESPONSIBILITY", "a", "river", "2026-01-05", "6,000-patient", "sens/spec/PPV", "1,204.5", "8\u20139", "https://example.org/a/b/c/d", "Größenordnung", "mmmmmm", "Привет", "ΑΒΓΔΕ"];
    const any = (): AnyNode => {
      const value = Array.from({ length: pick([1, 1, 1, 2, 3, 12]) }, () => pick(words)).join(" ");
      return cell([pick([text(value), text(value), node("inlineCode", { value }), node("strong", {}, [text(value)])])]);
    };
    for (let n = 0; n < 40; n++) {
      const columns = 2 + Math.floor(random() * 11);
      const t = table(...Array.from({ length: 3 }, () => row(...Array.from({ length: columns }, any))));
      expect(await escaping(t), `table ${n}`).toEqual([]);
    }
  });
});
