/**
 * Fonts whose letters are pictures.
 *
 * `Insert > Symbol` stores a character code and a font, and the code means nothing without the
 * font: 0xFC is a tick in Wingdings and `ü` everywhere else. Rarely supported Unicode arrows
 * and boxes are replaced by the common ones that look the same, because a Markdown file is
 * shown in whatever font the reader has.
 */

type Table = Map<number, string>;

/** Lays `glyphs` out from `start`, one code each. A full-width space leaves a gap. */
function lay(table: Table, start: number, glyphs: string): void {
  [...glyphs].forEach((g, i) => {
    if (g !== "\u3000") table.set(start + i, g);
  });
}

const symbol: Table = new Map();
lay(symbol, 0x20, " !∀#∃%&∋()∗+,−./0123456789:;<=>?");
lay(symbol, 0x40, "≅ΑΒΧΔΕΦΓΗΙϑΚΛΜΝΟΠΘΡΣΤΥςΩΞΨΖ[∴]⊥_‾αβχδεφγηιϕκλμνοπθρστυϖωξψζ{|}∼");
lay(symbol, 0xa0, "€ϒ′≤⁄∞ƒ♣♦♥♠↔←↑→↓°±″≥×∝∂•÷≠≡≈…⏐⎯↵ℵℑℜ℘⊗⊕∅∩∪⊃⊇⊄⊂⊆∈∉∠∇®©™∏√⋅¬∧∨⇔⇐⇑⇒⇓◊⟨®©™∑⎛⎜⎝⎡⎢⎣⎧⎨⎩⎪");
lay(symbol, 0xf1, "⟩∫⌠⎮⌡⎞⎟⎠⎤⎥⎦⎫⎬⎭");

const wingdings: Table = new Map();
lay(wingdings, 0x20, " ✏✂✁👓🔔📖🕯☎✆✉🖃📪📫📬📭📁📂📄📄📄🗄⏳⌨🖱🖲💻💾💾💾✇✍");
lay(wingdings, 0x40, "✍✌👌👍👎☜☞☝☟✋☺😐☹💣☠⚑⚐✈☼💧❄✝✞✝✠✡☪☯ॐ☸♈♉♊♋♌♍♎♏♐♑♒♓&&●○■□□❑❒⬧⧫◆❖⬥☒⍓⌘❀✿“”");
lay(wingdings, 0x80, "⓪①②③④⑤⑥⑦⑧⑨⑩⓿❶❷❸❹❺❻❼❽❾❿");
lay(wingdings, 0x9e, "·•▪○○○◉◎○▪☐▲✦★✶✴✹✵");
lay(wingdings, 0xb1, "⌖◇⌑\u3000✪✰🕐🕑🕒🕓🕔🕕🕖🕗🕘🕙🕚🕛");
lay(wingdings, 0xd5, "⌫⌦◀➢▲▼←→↑↓←→↑↓↖↗↙↘←→↑↓↖↗↙↘⇦⇨⇧⇩⇔⇕⇖⇗⇙⇘▭▫✗✓☒☑");

const wingdings2: Table = new Map();
lay(wingdings2, 0x4f, "✗✓☒☑☒☒");
lay(wingdings2, 0xa3, "☐");

const webdings: Table = new Map();
lay(webdings, 0x61, "✓");
lay(webdings, 0x63, "☐");
lay(webdings, 0x72, "✗");

const FONTS: Record<string, Table> = {
  symbol,
  wingdings,
  "wingdings 2": wingdings2,
  webdings,
  "wingdings 3": new Map(),
};

/** The table key for a symbol font's name, or `undefined` for an ordinary font. */
export function symbolFor(family: string | undefined): string | undefined {
  const name = family?.toLowerCase().trim() ?? "";
  return Object.hasOwn(FONTS, name) ? name : undefined;
}

/**
 * Ordinary characters for text set in a symbol font. A character the table does not hold is
 * returned in Unicode's private area, for the caller to replace and report.
 */
export function symbolText(font: string, text: string): string {
  const table = FONTS[font]!;
  return [...text]
    .map((ch) => {
      const cp = ch.codePointAt(0)!;
      const code = cp >= 0xf000 && cp <= 0xf0ff ? cp - 0xf000 : cp;
      if (code > 0xff) return ch;
      return table.get(code) ?? (code <= 0x20 ? ch : String.fromCharCode(0xf000 + code));
    })
    .join("");
}
