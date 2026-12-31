/**
 * Colours for dark paper.
 *
 * A colour is moved by what it is used for, without looking at what is next to it. Every fill ends
 * up no lighter than `FILL_LIMIT` and every text no darker than `TEXT_LIMIT`, so any text can be
 * read on any fill, in any file. Hue is kept: a blue heading stays blue.
 */
export type Use = "text" | "fill" | "line";
export type Paper = "white" | "dark";
export type Paint = (hex: string, use: Use) => string;

export const PAPER = { white: { page: "#ffffff", text: "#000000" }, dark: { page: "#212121", text: "#ececec" } } as const;

const FILL_LIMIT = 0.05;
/** 4.5 to 1 against the lightest fill, and a little over for rounding. */
const TEXT_LIMIT = 4.6 * (FILL_LIMIT + 0.05) - 0.05;

type Triple = [number, number, number];

const toLinear = (c: number): number => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const fromLinear = (c: number): number => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);

function channels(hex: string): Triple {
  const n = Number.parseInt(hex.slice(1), 16);
  return [toLinear((n >> 16) / 255), toLinear(((n >> 8) & 255) / 255), toLinear((n & 255) / 255)];
}

export function luminance(hex: string): number {
  const [r, g, b] = channels(hex);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a: string, b: string): number {
  const [dark, light] = [luminance(a), luminance(b)].sort((x, y) => x - y) as [number, number];
  return (light + 0.05) / (dark + 0.05);
}

/** Lightness, strength and hue in OKLCH, where equal steps look equal. */
function toLch(hex: string): Triple {
  const [r, g, b] = channels(hex);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const bb = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, Math.hypot(a, bb), Math.atan2(bb, a)];
}

/** Back to a colour a screen has. The strength gives way until it fits. */
function toHex(lightness: number, strength: number, hue: number): string {
  for (let c = strength; ; c = c < 0.004 ? 0 : c * 0.92) {
    const a = c * Math.cos(hue);
    const b = c * Math.sin(hue);
    const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
    const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
    const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;
    const rgb = [
      4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
      -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
      -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
    ];
    if (c > 0 && rgb.some((v) => v < -0.0005 || v > 1.0005)) continue;
    return `#${rgb.map((v) => Math.round(fromLinear(Math.min(1, Math.max(0, v))) * 255).toString(16).padStart(2, "0")).join("")}`;
  }
}

function darkText([l, c, h]: Triple): string {
  // Black becomes nearly white and white stays so. What was in between stays quieter than both.
  let lightness = l < 0.6 ? 0.943 - 0.3 * l : 0.763 + (l - 0.6) * 0.45;
  let hex = toHex(lightness, c, h);
  while (luminance(hex) < TEXT_LIMIT) hex = toHex((lightness += 0.01), c, h);
  return hex;
}

function darkFill([l, c, h]: Triple): string {
  // White is the page itself. The palest grey already stands out from it.
  if (l > 0.995) return PAPER.dark.page;
  let lightness = Math.min(0.37, 0.3 + (1 - l) * 0.3);
  let hex = toHex(lightness, c, h);
  while (luminance(hex) > FILL_LIMIT) hex = toHex((lightness -= 0.01), c, h);
  return hex;
}

function darkLine([l, c, h]: Triple): string {
  // White lines separate filled cells, so they become the page showing through.
  return l > 0.97 ? PAPER.dark.page : toHex(Math.max(0.41, 0.55 - 0.18 * l), c, h);
}

export function painter(paper: Paper): Paint {
  if (paper === "white") return (hex) => hex.toLowerCase();
  const known = new Map<string, string>();
  const change = { text: darkText, fill: darkFill, line: darkLine };
  return (hex, use) => {
    const key = use + hex;
    let made = known.get(key);
    if (made === undefined) known.set(key, (made = change[use](toLch(hex))));
    return made;
  };
}

/** `amount` of `a` in `b`. */
export function mix(a: string, b: string, amount: number): string {
  const [x, y] = [a, b].map((hex) => Number.parseInt(hex.slice(1), 16)) as [number, number];
  const part = (shift: number): string =>
    Math.round(((x >> shift) & 255) * amount + ((y >> shift) & 255) * (1 - amount)).toString(16).padStart(2, "0");
  return `#${part(16)}${part(8)}${part(0)}`;
}
