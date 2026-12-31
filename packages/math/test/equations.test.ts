/**
 * Enforces ADR-0023: TeX is what the document stores, Word markup is made from it and read back
 * into it, and an equation that cannot be converted says why instead of disappearing.
 *
 * The expressions are the audit's set of real and awkward TeX. The Word equations were typed in
 * Word itself, so they hold what Word writes and not what we imagine it writes.
 */
import { readFileSync } from "node:fs";
import { childElements, parseXml, textOf, type XmlElement } from "@markforge/ooxml";
import temml from "temml";
import { describe, expect, it } from "vitest";
import { collectMacros, isOnlyDefinitions, ommlToTex, replaceReferences, resolveEquations, texToMathml, texToOmml, texToTypst } from "../src/index.js";
import { COMMAND_NAMES } from "../src/symbols.js";

const fixture = <T>(name: string): T => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8")) as T;
const EXPRESSIONS = fixture<Record<string, string>>("expressions.json");
const WORD_EQUATIONS = fixture<string[]>("word-equations.json");
const REFUSED = ["unknown", "malformed1", "malformed2", "malformed3", "empty"];
const VALID = Object.entries(EXPRESSIONS).filter(([name]) => !REFUSED.includes(name));

const omml = (tex: string, display = true): string => {
  const r = texToOmml(tex, { display });
  if (!r.ok) throw new Error(`${tex}: ${r.reason}`);
  return r.value;
};
const back = (tex: string): string => {
  const r = ommlToTex(omml(tex));
  if (!r.ok) throw new Error(`${tex}: ${r.reason}`);
  return r.value;
};
/** Element names in order, which is the structure without the letters. */
const shape = (xml: string): string => {
  const names: string[] = [];
  const walk = (n: XmlElement): void => {
    if (/^(?:f|sSub|sSup|sSubSup|sPre|rad|nary|d|m|mr|eqArr|func|acc|bar|groupChr|limLow|limUpp|borderBox|box|phant)$/.test(n.local)) names.push(n.local);
    childElements(n).forEach(walk);
  };
  walk(parseXml(xml));
  return names.join(" ");
};
const letters = (xml: string): string => textOf(parseXml(xml)).replace(/[\s\u200b]/g, "");

describe("TeX to Word", () => {
  it.each(VALID)("%s becomes well-formed markup with nothing empty", (_, tex) => {
    const xml = omml(tex);
    const walk = (n: XmlElement): void => {
      // Word draws a dotted box for an empty slot, and refuses an unknown element.
      expect(n.name).toMatch(/^[mw]:/);
      if (/^(?:e|num|den|lim|fName)$/.test(n.local)) expect(childElements(n).length, xml).toBeGreaterThan(0);
      childElements(n).forEach(walk);
    };
    walk(parseXml(xml));
    expect(letters(xml)).not.toBe("");
  });

  it.each([
    ["\\frac{a}{b}", "f"],
    ["x_i^2", "sSubSup"],
    ["\\sqrt[3]{x}", "rad"],
    ["\\sum_{i=1}^n x_i", "nary sSub"],
    ["\\int_0^1 f", "nary"],
    ["\\begin{pmatrix}a&b\\\\c&d\\end{pmatrix}", "d m mr mr"],
    ["\\begin{cases}a&b\\\\c&d\\end{cases}", "d m mr mr"],
    ["\\begin{aligned}a&=b\\\\&=c\\end{aligned}", "eqArr"],
    ["\\hat{x}", "acc"],
    ["\\overline{AB}", "bar"],
    ["\\underbrace{a}_{n}", "limLow groupChr"],
    ["\\lim_{n\\to\\infty} a_n", "func limLow sSub"],
    ["\\sin x", "func"],
    ["\\binom{n}{k}", "d f"],
    ["{}^{14}_{6}C", "sPre"],
    ["\\ce{H2O}", "sSub"],
    ["A \\xrightarrow[g]{f} B", "box limLow groupChr"],
    ["\\boxed{x}", "borderBox"],
    ["\\cancel{x}", "borderBox"],
    ["\\phantom{x}y", "phant"],
  ])("%s has the structure %s", (tex, expected) => expect(shape(omml(tex))).toBe(expected));

  it("keeps the body of a sum up to the next relation", () => {
    const nary = childElements(childElements(parseXml(omml("\\sum_i a_i + b = c", false)))[0]!).find((c) => c.local === "e")!;
    expect(textOf(nary)).toBe("ai");
  });

  it("draws the rules of an array", () => {
    const xml = omml("\\left[\\begin{array}{cc|c}1&2&3\\\\4&5&6\\end{array}\\right]");
    expect(xml).toContain('<m:sepChr m:val="|"/>');
    expect(shape(xml)).toBe("d m mr mr m mr mr");
    const boxed = texToOmml("\\begin{array}{|c|c|}\\hline a&b\\\\\\hline c&d\\\\\\hline\\end{array}");
    expect(boxed).toMatchObject({ ok: true, notes: [expect.stringContaining("horizontal lines between rows")] });
  });

  it("keeps the sizes of \\big and its relatives both ways", () => {
    for (const tex of ["\\bigl(x\\bigr)", "\\Bigl[x\\Bigr]", "\\biggl(x\\biggr)", "\\Biggl(x\\Biggr)", "x\\Big|"]) expect(back(tex)).toBe(tex);
  });

  it("puts an equation number at the margin", () => {
    const xml = omml("E = mc^2 \\tag{1}");
    expect(xml).toContain('<m:maxDist m:val="1"/>');
    expect(letters(xml)).toBe("E=mc2#(1)");
  });

  it("cannot be used to inject markup", () => {
    const xml = omml("\\text{</m:t><w:x/> \\& \u0001}");
    expect(xml).toContain("&lt;/m:t&gt;&lt;w:x/&gt; &amp;");
    expect(xml).not.toMatch(/[\u0000-\u0008]/);
    expect(() => parseXml(xml)).not.toThrow();
  });
});

describe("Word to TeX", () => {
  it.each(VALID)("%s comes back as TeX that means the same", (_, tex) => {
    // The same markup from the returned TeX is stronger than TeX that merely parses.
    const again = back(tex);
    const second = back(again);
    expect(second).toBe(again);
    // Brackets are attributes in one form and characters in the other, so they are not compared.
    const content = (t: string): string => letters(omml(t)).replace(/#.*|[|⟨⟩‖]/g, "");
    expect(content(again)).toBe(content(tex));
  });

  it("reads every equation typed in Word", () => {
    const read = WORD_EQUATIONS.map((xml) => {
      const r = ommlToTex(xml);
      if (!r.ok) throw new Error(r.reason);
      expect(() => temml.renderToString(r.value, { throwOnError: true, displayMode: true })).not.toThrow();
      return r.value;
    });
    expect(read).toHaveLength(24);
    expect(read).toContain("x=\\frac{-b\\pm\\sqrt{b^2-4ac}}{2a}");
    expect(read).toContain("\\int_0^\\infty e^{-x^2}dx=\\frac{\\sqrt{\\pi}}{2}");
    expect(read).toContain("A=\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}");
    expect(read).toContain("E=mc^2 \\tag{1}");
    expect(read).toContain("\\begin{aligned} a &=b \\\\ c &=d \\end{aligned}");
  });

  it("writes TeX a person would write", () => {
    expect(back("\\frac{-b \\pm \\sqrt{b^2-4ac}}{2a}")).toBe("\\frac{-b\\pm\\sqrt{b^2-4ac}}{2a}");
    expect(back("(x+1)^2 + x_i^2 y")).toBe("(x+1)^2+x_i^2 y");
    expect(back("a \\equiv b \\pmod{n} \\implies c")).toBe("a\\equiv b\\pmod{n}\\implies c");
    expect(back("\\limsup_{n\\to\\infty} a_n")).toBe("\\limsup_{n\\to\\infty}a_n");
    expect(back("\\textcolor{red}{x+y}")).toBe("\\textcolor{#FF0000}{x+y}");
  });

  it("skips tracked deletions and reports what it cannot name", () => {
    const run = (t: string): string => `<m:r><m:t>${t}</m:t></m:r>`;
    expect(ommlToTex(`<m:oMath>${run("a")}<w:del>${run("b")}</w:del></m:oMath>`)).toMatchObject({ value: "a" });
    const odd = ommlToTex(`<m:oMath>${run("a")}<m:novel>${run("50%")}</m:novel></m:oMath>`);
    expect(odd).toMatchObject({ ok: true, value: "a\\text{50\\%}", notes: [expect.stringContaining("plain words")] });
    expect(ommlToTex("<m:oMath/>")).toMatchObject({ ok: false });
  });

  it("uses command names Temml agrees with", () => {
    for (const [char, name] of COMMAND_NAMES) {
      const printed = temml.renderToString(`\\${name}`, { throwOnError: true }).replace(/<[^>]*>|[\ufe0e\ufe0f\u2061]/g, "").trim();
      expect(printed, name).toBe(char);
    }
  });
});

describe("refusals", () => {
  it.each([
    ["open brace", "\\frac{a}{b", "before everything in it is closed"],
    ["double script", "x^2^3", "two superscripts"],
    ["open bracket", "\\left( x", "no matching \\right"],
    ["unknown command", "x + \\foobar{y}", "\\foobar is not known"],
    ["unknown environment", "\\begin{foo}a\\end{foo}", '"foo" is not known'],
    ["nothing", "", "empty"],
    ["definitions alone", "\\newcommand{\\R}{x}", "only defines commands"],
    ["endless macro", "\\def\\x{\\x}\\x", "expand without end"],
    ["deep braces", `${"{".repeat(3000)}x${"}".repeat(3000)}`, "nested too deeply"],
    ["deep fractions", `${"\\frac{1}{".repeat(100)}x${"}".repeat(100)}`, "nested too deeply"],
    ["very long", "x+".repeat(20_000), "the limit is"],
  ])("%s", (_, tex, reason) => {
    for (const convert of [texToOmml, texToTypst, texToMathml]) {
      expect(convert(tex)).toMatchObject({ ok: false, reason: expect.stringContaining(reason) as string });
    }
  });

  it("stops macro bombs quickly", () => {
    const doubling = [..."abcdefghijk"].map((c, i, all) => `\\def\\${c}{${i === 10 ? "xx" : `\\${all[i + 1]}\\${all[i + 1]}`}}`).join("");
    const wide = `\\def\\a{${"x".repeat(295)}}${"\\a".repeat(800)}`;
    const macros = { "\\a": "\\frac12".repeat(40) };
    const start = performance.now();
    expect(texToOmml(`${doubling}\\a`)).toMatchObject({ ok: false });
    expect(texToOmml(wide)).toMatchObject({ ok: false });
    expect(texToOmml("\\a".repeat(900), { macros })).toMatchObject({ ok: false });
    expect(performance.now() - start).toBeLessThan(10_000);
  });

  it("keeps one equation's definitions out of the next", () => {
    const macros = { "\\R": "\\mathbb{R}" };
    texToOmml("\\gdef\\zz{q}\\zz", { macros });
    expect(texToOmml("\\zz", { macros }).ok).toBe(false);
    expect(Object.keys(macros)).toEqual(["\\R"]);
  });
});

describe("definitions shared across a document", () => {
  it("collects every form and applies them elsewhere", () => {
    const macros = collectMacros([
      "\\newcommand{\\R}{\\mathbb{R}}",
      "\\newcommand\\norm[1]{\\left\\|#1\\right\\|} \\def\\v#1{\\mathbf{#1}} x",
      "\\DeclareMathOperator*{\\argmin}{arg\\,min} \\DeclareMathOperator{\\Tr}{Tr}",
      "\\renewcommand{\\R}{\\mathbf{R}}",
    ]);
    expect(macros).toEqual({
      "\\R": "\\mathbf{R}",
      "\\norm": "\\left\\|#1\\right\\|",
      "\\v": "\\mathbf{#1}",
      "\\argmin": "\\operatorname*{arg\\,min}",
      "\\Tr": "\\operatorname{Tr}",
    });
    const r = texToOmml("\\argmin_x \\norm{\\v{x}} \\in \\R, \\Tr A", { macros });
    expect(r.ok && letters(r.value)).toBe("argminxx∈R,TrA");
  });

  it("knows an equation that prints nothing", () => {
    expect(isOnlyDefinitions("\\newcommand{\\R}{\\mathbb{R}}\n\\def\\x{y}")).toBe(true);
    expect(isOnlyDefinitions("\\newcommand{\\R}{\\mathbb{R}} \\R")).toBe(false);
    expect(isOnlyDefinitions("")).toBe(false);
  });
});

describe("equation numbers", () => {
  const display = (value: string) => ({ value, display: true });

  it("adds none when nothing asks for one", () => {
    const values = ["\\begin{equation}a\\end{equation}", "x"];
    expect(resolveEquations(values.map(display))).toEqual({ values, labels: {} });
  });

  it("numbers like TeX once a label exists, and resolves references before and after", () => {
    const { values, labels } = resolveEquations([
      { value: "\\eqref{eq:b}" },
      display("\\begin{equation} a = b \\end{equation}"),
      display("\\begin{align} c &= d \\label{eq:b} \\\\ e &= \\begin{pmatrix}1\\\\2\\end{pmatrix} \\nonumber \\\\ f &= g \\end{align}"),
      display("h = i \\label{eq:c}"),
      display("j = k"),
      display("l = m \\tag{A} \\label{eq:d}"),
      display("\\text{by } \\ref{eq:d} \\text{ and } \\eqref{nope}"),
    ]);
    expect({ ...labels }).toEqual({ "eq:b": "2", "eq:c": "4", "eq:d": "A" });
    expect(values[0]).toBe("\\text{(2)}");
    expect(values[1]).toContain("\\tag{1}");
    expect(values[2]!.match(/\\tag\{\d\}/g)).toEqual(["\\tag{2}", "\\tag{3}"]);
    expect(values[3]).toBe("h = i \\tag{4}");
    expect(values[4]).toBe("j = k");
    expect(values[6]).toBe("\\text{by } \\text{A} \\text{ and } \\eqref{nope}");
    for (const value of values) expect(texToOmml(value, { display: true }).ok, value).toBe(true);
    expect(replaceReferences("see \\eqref{eq:c}", labels)).toBe("see (4)");
  });

  it("ignores names every object has", () => {
    expect(replaceReferences("\\ref{constructor}", resolveEquations([display("x \\label{a}")]).labels)).toBe("\\ref{constructor}");
  });
});

describe("signs with a stroke, and scripts that are commands", () => {
  // Temml writes a sign and a combining stroke, which Word draws as two things side by side.
  it.each([
    ["a \\not= b", "≠", "a\\neq b"],
    ["a \\not\\in B", "∉", "a\\notin B"],
    ["A \\not\\subset B", "⊄", "A\\not\\subset B"],
    ["A \\not\\equiv B", "≢", "A\\not\\equiv B"],
    ["\\not x", "x\u0338", "\\not x"],
  ])("%s is one character in Word and comes back", (tex, sign, tidy) => {
    expect(letters(omml(tex))).toContain(sign);
    expect(back(tex)).toBe(tidy);
  });

  // `x_\min` stops with an error in TeX: a script takes one token, and `\min` is several.
  it.each(["x_{\\min}", "x^{\\max}", "y_{\\log}", "a_{\\ldots}"])("keeps the braces of %s", (tex) => {
    expect(back(tex)).toBe(tex);
  });

  it("still writes a plain symbol without them", () => expect(back("x_{\\infty}^{\\alpha}")).toBe("x_\\infty^\\alpha"));
});

describe("TeX to Typst", () => {
  const typst = (tex: string): string => {
    const r = texToTypst(tex, { display: true });
    if (!r.ok) throw new Error(r.reason);
    return r.value;
  };

  it("leaves no character of the source in a position to be read as code", () => {
    const hostile = 'x \\text{"); \\#read("a") \\$} \\#\\$ @a / * ` ; , : . ( [ \\verb|#eval("1")|';
    // Outside strings, a sign that means something to Typst may only appear escaped or in the
    // calls this package writes itself.
    const outside = typst(hostile).replace(/"(?:[^"\\]|\\.)*"/g, '""').replace(/\\./gu, "");
    expect(outside).toMatch(/^[\p{L}\p{N}\s()",#=:%.;+&-]*$/u);
    expect(outside).not.toMatch(/read|eval/);
  });

  it("returns a single number apart from the equation", () => {
    expect(texToTypst("x \\tag{7}", { display: true })).toMatchObject({ value: "x", tag: "(7)" });
  });
});

it("gives browsers MathML", () => {
  expect(texToMathml("\\frac{a}{b}")).toMatchObject({ ok: true, value: expect.stringMatching(/^<math.*<mfrac>/s) as string });
});
