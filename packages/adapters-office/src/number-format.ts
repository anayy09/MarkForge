/**
 * What Excel shows in a cell, from the number it stores and the format on it.
 *
 * A date is stored as 46381 and a share as 0.256, so without this a converted sheet is not the
 * sheet its author sees. The rules follow ECMA-376 18.8.30, and the cases in the test were
 * recorded from Excel itself, including the ones the standard leaves open.
 */

/** Formats a file refers to by number only. Those marked by region are 14 and 22. */
const BUILT_IN = new Map<number, string>([
  [0, "General"], [1, "0"], [2, "0.00"], [3, "#,##0"], [4, "#,##0.00"],
  [5, "$#,##0_);($#,##0)"], [6, "$#,##0_);($#,##0)"], [7, "$#,##0.00_);($#,##0.00)"], [8, "$#,##0.00_);($#,##0.00)"],
  [9, "0%"], [10, "0.00%"], [11, "0.00E+00"], [12, "# ?/?"], [13, "# ??/??"],
  [14, "m/d/yyyy"], [15, "d-mmm-yy"], [16, "d-mmm"], [17, "mmm-yy"], [18, "h:mm AM/PM"], [19, "h:mm:ss AM/PM"],
  [20, "h:mm"], [21, "h:mm:ss"], [22, "m/d/yyyy h:mm"],
  [37, "#,##0_);(#,##0)"], [38, "#,##0_);(#,##0)"], [39, "#,##0.00_);(#,##0.00)"], [40, "#,##0.00_);(#,##0.00)"],
  [41, '_(* #,##0_);_(* (#,##0);_(* "-"_);_(@_)'], [42, '_($* #,##0_);_($* (#,##0);_($* "-"_);_(@_)'],
  [43, '_(* #,##0.00_);_(* (#,##0.00);_(* "-"??_);_(@_)'], [44, '_($* #,##0.00_);_($* (#,##0.00);_($* "-"??_);_(@_)'],
  [45, "mm:ss"], [46, "[h]:mm:ss"], [47, "mm:ss.0"], [48, "##0.0E+0"], [49, "@"],
]);

export const builtInFormat = (id: number): string | undefined =>
  // 27 to 36 and 50 to 58 are East Asian dates whose spelling depends on the reader's Excel.
  BUILT_IN.get(id) ?? ((id >= 27 && id <= 36) || (id >= 50 && id <= 58) ? "yyyy/m/d" : undefined);

export interface Shown {
  text: string;
  /** The form depends on the region set on the reader's computer, so this is one of several. */
  regional: boolean;
}

type Token =
  | { t: "text"; v: string }
  | { t: "digit"; v: string }
  | { t: "point" } | { t: "comma" } | { t: "percent" } | { t: "slash" } | { t: "at" } | { t: "general" } | { t: "ampm"; v: string }
  | { t: "exp"; plus: boolean }
  | { t: "date"; v: string }
  | { t: "elapsed"; v: string }
  | { t: "denominator"; v: number };

interface Section {
  tokens: Token[];
  condition?: { op: string; value: number };
  isDate: boolean;
  /** Locale number of `[$-409]`, when there is one. */
  locale?: number;
}

const cache = new Map<string, Section[]>();

function parseFormat(format: string): Section[] {
  const known = cache.get(format);
  if (known) return known;
  const sections: Section[] = [];
  let s: Section = { tokens: [], isDate: false };
  const text = (v: string): void => { s.tokens.push({ t: "text", v }); };
  for (let i = 0; i < format.length; i++) {
    const ch = format[i]!;
    const rest = format.slice(i, i + 8);
    if (ch === ";") { sections.push(s); s = { tokens: [], isDate: false }; }
    else if (ch === '"') {
      const end = format.indexOf('"', i + 1);
      text(format.slice(i + 1, end === -1 ? undefined : end));
      i = end === -1 ? format.length : end;
    }
    else if (ch === "\\") text(format[++i] ?? "");
    // `_x` leaves the width of x, `*x` fills the column with x. In running text: a space, and nothing.
    else if (ch === "_") { i++; text(" "); }
    else if (ch === "*") i++;
    else if (ch === "[") {
      const end = format.indexOf("]", i);
      const inner = format.slice(i + 1, end === -1 ? undefined : end);
      i = end === -1 ? format.length : end;
      const condition = /^(<=|>=|<>|<|>|=)\s*(-?[\d.]+)$/.exec(inner);
      const currency = /^\$([^-]*)(?:-([0-9a-f]+))?/i.exec(inner);
      if (condition) s.condition = { op: condition[1]!, value: Number(condition[2]) };
      else if (/^(?:h+|m+|s+)$/i.test(inner)) { s.tokens.push({ t: "elapsed", v: inner.toLowerCase() }); s.isDate = true; }
      else if (currency) {
        if (currency[1]) text(currency[1]);
        if (currency[2]) s.locale = Number.parseInt(currency[2], 16);
      }
      // Anything else is a colour.
    }
    else if (/^general/i.test(rest)) { s.tokens.push({ t: "general" }); i += 6; }
    else if (/^am\/pm/i.test(rest)) { s.tokens.push({ t: "ampm", v: "AM/PM" }); s.isDate = true; i += 4; }
    else if (/^a\/p/i.test(rest)) { s.tokens.push({ t: "ampm", v: "A/P" }); s.isDate = true; i += 2; }
    else if (/^e[+-]/i.test(rest)) { s.tokens.push({ t: "exp", plus: rest[1] === "+" }); i++; }
    else if (/[ymdhse]/i.test(ch)) {
      let end = i + 1;
      while (format[end]?.toLowerCase() === ch.toLowerCase()) end++;
      s.tokens.push({ t: "date", v: format.slice(i, end).toLowerCase() });
      s.isDate = true;
      i = end - 1;
    }
    else if (ch === "0" || ch === "#" || ch === "?") s.tokens.push({ t: "digit", v: ch });
    else if (ch === ".") s.tokens.push({ t: "point" });
    else if (ch === ",") s.tokens.push({ t: "comma" });
    else if (ch === "%") s.tokens.push({ t: "percent" });
    else if (ch === "@") s.tokens.push({ t: "at" });
    else if (ch === "/") {
      s.tokens.push({ t: "slash" });
      const fixed = /^[1-9]\d*/.exec(format.slice(i + 1, i + 6));
      if (fixed && !s.isDate) { s.tokens.push({ t: "denominator", v: Number(fixed[0]) }); i += fixed[0].length; }
    }
    else text(ch);
  }
  sections.push(s);
  cache.set(format, sections);
  return sections;
}

const tidy = (s: string): string => s.replace(/ {2,}/g, " ").trim();

export function formatText(value: string, format: string): string {
  const sections = parseFormat(format);
  const section = sections[3] ?? sections.find((s) => s.tokens.some((t) => t.t === "at"));
  if (!section) return value;
  return section.tokens.map((t) => (t.t === "at" ? value : t.t === "text" ? t.v : "")).join("");
}

export function formatNumber(value: number, format: string, date1904 = false): Shown {
  if (!Number.isFinite(value)) return { text: String(value), regional: false };
  const sections = parseFormat(format).slice(0, 3);
  let index: number;
  if (sections.some((s) => s.condition)) {
    index = sections.findIndex((s) => !s.condition || holds(value, s.condition));
    if (index === -1) return { text: general(value), regional: false };
  } else if (sections.length === 1) index = 0;
  else index = value < 0 ? 1 : value === 0 && sections.length > 2 ? 2 : 0;

  const section = sections[index]!;
  // The second section is for negatives and shows its own sign, usually brackets.
  const unsigned = index === 1 && !section.condition && sections.length > 1 && !sections[0]!.condition;
  if (section.isDate) {
    const text = formatDate(value, section, date1904);
    if (text === undefined) return { text: general(value), regional: false };
    const english = section.locale === undefined || (section.locale & 0xff) === 0x09;
    const named = section.tokens.some((t) => t.t === "date" && /^(?:m{3,}|d{3,})$/.test(t.v));
    return { text: tidy(text), regional: section.locale !== undefined && (section.locale >= 0xf000 || (!english && named)) };
  }
  if (section.tokens.some((t) => t.t === "general")) {
    return { text: tidy(section.tokens.map((t) => (t.t === "general" ? general(unsigned ? Math.abs(value) : value) : t.t === "text" ? t.v : "")).join("")), regional: false };
  }
  if (section.tokens.some((t) => t.t === "at")) return { text: general(value), regional: false };
  if (!section.tokens.some((t) => t.t === "digit")) {
    const only = section.tokens.map((t) => (t.t === "text" ? t.v : t.t === "percent" ? "%" : "")).join("");
    return { text: tidy(value < 0 && !unsigned && only !== "" ? `-${only}` : only), regional: false };
  }
  const { text, zero } = section.tokens.some((t) => t.t === "slash") ? formatFraction(Math.abs(value), section.tokens)
    : section.tokens.some((t) => t.t === "exp") ? formatExponent(Math.abs(value), section.tokens)
    : formatDecimal(Math.abs(value), section.tokens);
  // Excel shows no minus on a number that rounds to nothing.
  return { text: tidy(value < 0 && !unsigned && !zero ? `-${text}` : text), regional: false };
}

function holds(value: number, c: { op: string; value: number }): boolean {
  switch (c.op) {
    case "<": return value < c.value;
    case ">": return value > c.value;
    case "<=": return value <= c.value;
    case ">=": return value >= c.value;
    case "<>": return value !== c.value;
    default: return value === c.value;
  }
}

// --- Decimal digits ------------------------------------------------------------------------
// Excel works with 15 significant digits and rounds halves up in decimal, so 1.005 shows as 1.01.
// Doing that on the digits avoids every surprise of binary fractions.

/** The number is 0.DIGITS times ten to the POINT. */
interface Digits { digits: string; point: number }

function digitsOf(value: number): Digits {
  if (value === 0) return { digits: "0", point: 1 };
  const [mantissa, exponent] = Math.abs(value).toExponential(14).split("e") as [string, string];
  return { digits: mantissa.replace(".", ""), point: Number(exponent) + 1 };
}

function round({ digits, point }: Digits, decimals: number): { whole: string; fraction: string } {
  const keep = point + decimals;
  let kept = keep <= 0 ? "" : digits.slice(0, keep).padEnd(keep, "0");
  if ((keep < 0 ? "0" : digits[keep] ?? "0") >= "5") {
    let i = kept.length - 1;
    while (i >= 0 && kept[i] === "9") i--;
    kept = i < 0 ? `1${"0".repeat(kept.length)}` : kept.slice(0, i) + String(Number(kept[i]) + 1) + "0".repeat(kept.length - i - 1);
  }
  kept = kept.padStart(decimals + 1, "0");
  const at = kept.length - decimals;
  return { whole: kept.slice(0, at).replace(/^0+(?=\d)/, ""), fraction: kept.slice(at) };
}

/** `General`: as many digits as fit in eleven characters, then scientific. */
export function general(value: number): string {
  const sign = value < 0 ? "-" : "";
  const size = Math.abs(value);
  if (size === 0) return "0";
  const d = digitsOf(size);
  const needed = Math.max(0, d.digits.replace(/0+$/, "").length - d.point);
  if (size >= 1e11 || (size < 1e-4 && needed > 9)) {
    const { whole, fraction } = round({ digits: d.digits, point: 1 }, 5);
    const carried = whole.length > 1;
    const exponent = d.point - 1 + (carried ? 1 : 0);
    const tail = (carried ? "" : fraction).replace(/0+$/, "");
    return `${sign}${whole[0]!}${tail === "" ? "" : `.${tail}`}E${exponent < 0 ? "-" : "+"}${String(Math.abs(exponent)).padStart(2, "0")}`;
  }
  const { whole, fraction } = round(d, Math.min(needed, Math.max(0, 10 - Math.max(1, d.point))));
  const tail = fraction.replace(/0+$/, "");
  return `${sign}${whole}${tail === "" ? "" : `.${tail}`}`;
}

interface Numeric { text: string; zero: boolean }

/** Puts digits into the places left of the point, from the right. Extra digits go to the first. */
function fillWhole(tokens: Token[], whole: string, grouped: boolean): string {
  let left = whole === "0" ? "" : whole;
  let places = tokens.filter((t) => t.t === "digit").length;
  let count = 0;
  const out: string[] = [];
  const put = (ch: string): void => {
    if (grouped && count > 0 && count % 3 === 0 && ch !== " ") out.unshift(",");
    out.unshift(ch);
    count++;
  };
  for (let i = tokens.length - 1; i >= 0; i--) {
    const t = tokens[i]!;
    if (t.t === "text") out.unshift(t.v);
    else if (t.t === "percent") out.unshift("%");
    if (t.t !== "digit") continue;
    places--;
    const take = places === 0 ? left.length : 1;
    if (left === "") {
      if (t.v === "0") put("0");
      else if (t.v === "?") put(" ");
      continue;
    }
    for (let k = 0; k < take; k++) put(left[left.length - 1 - k]!);
    left = left.slice(0, left.length - take);
  }
  return out.join("");
}

function fillFraction(tokens: Token[], fraction: string): string {
  const significant = fraction.replace(/0+$/, "").length;
  let at = 0;
  return tokens.map((t) => {
    if (t.t === "text") return t.v;
    if (t.t === "percent") return "%";
    if (t.t !== "digit") return "";
    const i = at++;
    if (i < significant || t.v === "0") return fraction[i] ?? "0";
    return t.v === "?" ? " " : "";
  }).join("");
}

const count = (tokens: Token[], kind: Token["t"]): number => tokens.filter((t) => t.t === kind).length;

function formatDecimal(size: number, tokens: Token[]): Numeric {
  const point = tokens.findIndex((t) => t.t === "point");
  const whole = point === -1 ? tokens : tokens.slice(0, point);
  const fraction = point === -1 ? [] : tokens.slice(point + 1);

  // A comma between digits groups them by thousands. One after the last digit divides by a thousand.
  const lastDigit = tokens.reduce((at, t, i) => (t.t === "digit" ? i : at), -1);
  const lastWhole = whole.reduce((at, t, i) => (t.t === "digit" ? i : at), -1);
  let scale = 0;
  for (let i = lastDigit + 1; tokens[i]?.t === "comma"; i++) scale++;
  if (point !== -1) for (let i = lastWhole + 1; whole[i]?.t === "comma"; i++) scale++;
  const grouped = whole.some((t, i) => t.t === "comma" && i < lastWhole && whole.slice(0, i).some((x) => x.t === "digit"));

  const d = digitsOf(size);
  d.point += size === 0 ? 0 : count(tokens, "percent") * 2 - scale * 3;
  const r = round(d, count(fraction, "digit"));
  const text = fillWhole(whole, r.whole, grouped) + (point === -1 ? "" : `.${fillFraction(fraction, r.fraction)}`);
  return { text, zero: /^0*$/.test(r.whole + r.fraction) };
}

function formatExponent(size: number, tokens: Token[]): Numeric {
  const at = tokens.findIndex((t) => t.t === "exp");
  const mantissa = tokens.slice(0, at);
  const point = mantissa.findIndex((t) => t.t === "point");
  const places = Math.max(1, count(point === -1 ? mantissa : mantissa.slice(0, point), "digit"));
  const decimals = point === -1 ? 0 : count(mantissa.slice(point), "digit");
  const d = digitsOf(size);
  let exponent = size === 0 ? 0 : d.point - 1;
  // `##0.0E+0` moves in steps of three, as engineers write it.
  exponent = Math.floor(exponent / places) * places;
  if (size !== 0 && round({ digits: d.digits, point: d.point - exponent }, decimals).whole.length > places) exponent += places;
  const shifted: Token[] = mantissa.filter((t) => t.t !== "comma");
  const r = round({ digits: d.digits, point: size === 0 ? 1 : d.point - exponent }, decimals);
  const cut = shifted.findIndex((t) => t.t === "point");
  const text = fillWhole(cut === -1 ? shifted : shifted.slice(0, cut), r.whole, false) + (cut === -1 ? "" : `.${fillFraction(shifted.slice(cut + 1), r.fraction)}`);
  const plus = (tokens[at] as { plus: boolean }).plus;
  return { text: `${text}E${exponent < 0 ? "-" : plus ? "+" : ""}${fillWhole(tokens.slice(at + 1), String(Math.abs(exponent)), false)}`, zero: size === 0 };
}

function formatFraction(size: number, tokens: Token[]): Numeric {
  const slash = tokens.findIndex((t) => t.t === "slash");
  // The numerator is the run of places touching the slash. Places before a space are the whole part.
  let from = slash;
  while (from > 0 && tokens[from - 1]!.t === "digit") from--;
  const before = tokens.slice(0, from);
  const hasWhole = before.some((t) => t.t === "digit");
  const fixed = tokens[slash + 1];
  const limit = 10 ** Math.min(4, Math.max(1, tokens.slice(slash + 1).filter((t) => t.t === "digit").length)) - 1;

  let whole = hasWhole ? Math.floor(size) : 0;
  let [n, d] = fixed?.t === "denominator" ? [Math.round((size - whole) * fixed.v), fixed.v] : convergent(size - whole, limit);
  if (hasWhole && n === d) { whole++; n = 0; }
  [n, d] = [n ?? 0, d ?? 1];
  const lead = hasWhole ? fillWhole(before, String(whole), false) : before.map((t) => (t.t === "text" ? t.v : "")).join("");
  const showWhole = whole === 0 && n === 0 && hasWhole ? "0" : lead;
  const tail = tokens.slice(slash + 1).map((t) => (t.t === "text" ? t.v : "")).join("");
  return { text: hasWhole && n === 0 ? `${showWhole}${tail}` : `${lead}${n}/${d}${tail}`, zero: whole === 0 && n === 0 };
}

/** The last continued fraction step whose denominator fits: Excel's choice, though not always the nearest. */
function convergent(x: number, limit: number): [number, number] {
  let [n0, d0, n1, d1] = [0, 1, 1, 0];
  let rest = x;
  for (let i = 0; i < 20; i++) {
    const a = Math.floor(rest + 1e-9);
    const [n2, d2] = [a * n1 + n0, a * d1 + d0];
    if (d2 > limit) break;
    [n0, d0, n1, d1] = [n1, d1, n2, d2];
    if (rest - a < 1e-9) break;
    rest = 1 / (rest - a);
  }
  return [n1, d1 || 1];
}

// --- Dates -----------------------------------------------------------------------------------

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const pad = (n: number, width: number): string => String(n).padStart(width, "0");

function formatDate(value: number, section: Section, date1904: boolean): string | undefined {
  const tokens = section.tokens;
  let fractionPlaces = 0;
  for (let i = 0; i < tokens.length; i++) if (tokens[i]!.t === "point") while (tokens[i + 1 + fractionPlaces]?.t === "digit") fractionPlaces++;
  const elapsed = tokens.some((t) => t.t === "elapsed");
  if (!elapsed && (value < 0 || value >= 2958466)) return undefined;

  // Times are rounded to what is shown first, so 23:59:59.9 becomes the next midnight.
  const unit = 10 ** fractionPlaces;
  const ticks = Math.round(Math.abs(value) * 86400 * unit);
  const seconds = Math.floor(ticks / unit);
  const day = Math.floor(seconds / 86400) + (date1904 ? 1462 : 0);
  const [hour, minute, second] = [Math.floor(seconds / 3600) % 24, Math.floor(seconds / 60) % 60, seconds % 60];
  const [year, month, date] = calendar(day);
  const twelve = tokens.some((t) => t.t === "ampm");

  const near = (from: number, step: number): string => {
    for (let i = from + step; tokens[i]; i += step) {
      const t = tokens[i]!;
      if (t.t === "date" || t.t === "elapsed") return t.v[0]!;
    }
    return "";
  };
  let inFraction = false;
  const text = tokens.map((t, i): string => {
    if (t.t !== "digit") inFraction = false;
    switch (t.t) {
      case "text": return t.v;
      case "slash": return "/";
      case "comma": return ",";
      case "point":
        inFraction = tokens[i + 1]?.t === "digit";
        return inFraction ? `.${pad(ticks % unit, fractionPlaces)}` : ".";
      case "digit": return "";
      case "ampm": return t.v === "A/P" ? (hour < 12 ? "A" : "P") : hour < 12 ? "AM" : "PM";
      case "elapsed": {
        const total = { h: Math.floor(seconds / 3600), m: Math.floor(seconds / 60), s: seconds }[t.v[0] as "h" | "m" | "s"];
        return pad(total, t.v.length);
      }
      case "date": {
        const n = t.v.length;
        switch (t.v[0]) {
          case "y": return n <= 2 ? pad(year % 100, 2) : String(year);
          case "e": return String(year);
          case "d": return n <= 2 ? pad(date, n) : n === 3 ? DAYS[(day + 6) % 7]!.slice(0, 3) : DAYS[(day + 6) % 7]!;
          case "h": return pad(twelve ? hour % 12 || 12 : hour, n);
          case "s": return pad(second, Math.min(n, 2));
          default: {
            if (n <= 2 && (near(i, -1) === "h" || near(i, 1) === "s")) return pad(minute, n);
            const name = MONTHS[month - 1]!;
            return n <= 2 ? pad(month, n) : n === 3 ? name.slice(0, 3) : n === 5 ? name[0]! : name;
          }
        }
      }
      default: return "";
    }
  }).join("");
  return value < 0 ? `-${text}` : text;
}

/** Year, month and day of a serial number, with the 29 February 1900 that Excel believes in. */
function calendar(day: number): [number, number, number] {
  if (day === 60) return [1900, 2, 29];
  if (day === 0) return [1900, 1, 0];
  const at = new Date(Date.UTC(1899, 11, day < 60 ? 31 : 30) + day * 86_400_000);
  return [at.getUTCFullYear(), at.getUTCMonth() + 1, at.getUTCDate()];
}

/** The serial number of an ISO date, for the rare file that stores one (`t="d"`). */
export function serialOf(iso: string, date1904: boolean): number | undefined {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2}(?:\.\d+)?))?)?/.exec(iso);
  if (!m) return undefined;
  const days = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / 86_400_000 + 25569;
  return days - (date1904 ? 1462 : 0) + (Number(m[4] ?? 0) * 3600 + Number(m[5] ?? 0) * 60 + Number(m[6] ?? 0)) / 86400;
}
