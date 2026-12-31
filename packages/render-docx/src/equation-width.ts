/**
 * Whether a numbered equation leaves room for its number.
 *
 * Word breaks a long equation at an operator, but not one that has its number beside it: that is
 * one row of a table to Word, and it runs off the page with the number on its end.
 */
import { attr, childElements, childNamed, descendantsNamed, parseXml, serializeElement, textOf, type XmlElement } from "@markforge/ooxml";

/** Splits off the number when the two do not fit in `room`, given in ems. Nothing means they do. */
export function numberBelow(omml: string, room: number): { equation: string; number: string } | undefined {
  if (!omml.includes("maxDist")) return undefined;
  const root = parseXml(omml);
  const maths = descendantsNamed(root, "oMath")[0];
  const array = maths && childElements(maths).length === 1 ? childNamed(maths, "eqArr") : undefined;
  const rows = array ? childElements(array).filter((el) => el.local === "e") : [];
  // Several rows are lined up with each other, and each is as short as its author made it.
  if (!maths || rows.length !== 1) return undefined;
  const parts = childElements(rows[0]!);
  const number = parts.length > 1 ? textOf(parts.at(-1)!).trim() : "";
  if (!number.startsWith("#")) return undefined;
  const equation = parts.slice(0, -1);
  // The equation is centred between the margins, so the number's width counts on both sides.
  if (sum(equation.map(width)) + number.length * 1.1 <= room) return undefined;
  maths.children = equation;
  return { equation: serializeElement(root), number: number.slice(1) };
}

const sum = (values: readonly number[]): number => values.reduce((a, b) => a + b, 0);
const SMALL = 0.72;

/** A rough width in ems, a little generous. */
function width(el: XmlElement): number {
  const part = (name: string): number => {
    const child = childNamed(el, name);
    return child ? sum(childElements(child).map(width)) : 0;
  };
  switch (el.local) {
    case "r": {
      const text = childElements(el).filter((c) => c.local === "t").map(textOf).join("");
      return sum([...text].map((c) => (/[=<>\u2190-\u21ff\u2248-\u228b+\u2212\u00b1\u00d7]/.test(c) ? 1.25 : /[\s,.;:'|()[\]iljt\u2009]/.test(c) ? 0.33 : /[mwMW\u2210-\u2211\u222b]/.test(c) ? 0.9 : 0.58)));
    }
    case "f": return Math.max(part("num"), part("den")) * 0.85 + 0.3;
    case "sSub": case "sSup": case "sSubSup": case "sPre": return part("e") + SMALL * Math.max(part("sub"), part("sup"));
    case "nary": return Math.max(1.1, SMALL * Math.max(part("sub"), part("sup"))) + part("e") + 0.2;
    case "limLow": case "limUpp": return Math.max(part("e"), SMALL * part("lim"));
    case "rad": return part("e") + 0.9;
    case "d": return sum(childElements(el).filter((c) => c.local === "e").map((c) => sum(childElements(c).map(width)))) + 0.8;
    case "m": case "eqArr": {
      const rows = el.local === "m" ? childElements(el).filter((c) => c.local === "mr").map((r) => childElements(r)) : childElements(el).filter((c) => c.local === "e").map((e) => [e]);
      const columns = Math.max(0, ...rows.map((r) => r.length));
      return sum(Array.from({ length: columns }, (_, i) => Math.max(...rows.map((r) => (r[i] ? sum(childElements(r[i]).map(width)) : 0))) + 0.8));
    }
    default:
      return /Pr$/.test(el.local) || attr(el, "val") !== undefined ? 0 : sum(childElements(el).map(width));
  }
}
