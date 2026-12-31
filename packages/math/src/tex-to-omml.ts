// @ts-nocheck
/** TeX to MathML (Temml) to Office MathML. No DOM. */
import temml from "temml";
import { parseXml, isElement, textOf, encodeEntities as esc } from "@markforge/ooxml";

const NARY = new Set([..."∑∏∐∫∬∭⨌∮∯∰⋃⋂⋁⋀⨀⨁⨂⨄⨆"]);
const INTEGRAL = new Set([..."∫∬∭⨌∮∯∰"]);
const NARY_STOP = new Set([..."=≠<>≤≥≈≃≅≡∼∝+−-±∓,;→⇒⟹⇔∈⊂⊆"]);
const ACCENT = { "ˆ": "̂", "^": "̂", "ˇ": "̌", "˜": "̃", "~": "̃", "´": "́", "ˊ": "́", "`": "̀", "ˋ": "̀",
  "˘": "̆", "˙": "̇", ".": "̇", "¨": "̈", "˚": "̊", "→": "⃗", "⃗": "⃗", "←": "⃖", "⃛": "⃛", "⃜": "⃜", "…": "⃛", "….": "⃜", "↔": "⃡" };
const BAR = new Set([..."‾¯_―─"]);
const BRACE = new Set([..."⏞⏟⏠⏡⎴⎵"]);
const ARROW = /^[←-⇿⟵-⟿⥂-⥐⇌⇋]$/u;
const FA = "\u2061";
const kids = (n) => n.children.filter(isElement);
// Text that is actually visible: phantoms are layout, not content.
const vis = (n) => n.children.map((c) => (isElement(c) ? (c.local === "mphantom" ? "" : vis(c)) : c.text)).join("").trim();
const txt = (n) => textOf(n).replace(/\uFE0E|\uFE0F/g, "").replace(/[ \t\r\n]+/g, " ").trim();
const cls = (n) => n.attrs.class ?? "";
const sty = (n) => n.attrs.style ?? "";
const boxed = (n) => /border\s*:/.test(sty(n));
const unwrap = (n) => {
  while (["mrow", "mstyle", "mpadded", "semantics"].includes(n.local) && !boxed(n) && kids(n).length === 1 && !n.attrs.mathcolor) n = kids(n)[0];
  return n;
};

// Mathematical Alphanumeric Symbols -> [m:scr, m:sty]; the letter itself comes from NFKC.
const BLOCKS = [[0x1d400, "", "b"], [0x1d434, "", "i"], [0x1d468, "", "bi"], [0x1d49c, "script", "p"], [0x1d4d0, "script", "b"],
  [0x1d504, "fraktur", "p"], [0x1d538, "double-struck", "p"], [0x1d56c, "fraktur", "b"], [0x1d5a0, "sans-serif", "p"],
  [0x1d5d4, "sans-serif", "b"], [0x1d608, "sans-serif", "i"], [0x1d63c, "sans-serif", "bi"], [0x1d670, "monospace", "p"],
  [0x1d6a8, "", "b"], [0x1d6e2, "", "i"], [0x1d71c, "", "bi"], [0x1d756, "sans-serif", "b"], [0x1d790, "sans-serif", "bi"], [0x1d7ca, "", "b"],
  [0x1d7ce, "", "b"], [0x1d7d8, "double-struck", "p"], [0x1d7e2, "sans-serif", "p"], [0x1d7ec, "sans-serif", "b"], [0x1d7f6, "monospace", "p"], [0x1d800, "", ""]];
const LETTERLIKE = { "ℝ": "double-struck", "ℂ": "double-struck", "ℕ": "double-struck", "ℙ": "double-struck", "ℚ": "double-struck", "ℤ": "double-struck", "ℍ": "double-struck",
  "ℬ": "script", "ℰ": "script", "ℱ": "script", "ℋ": "script", "ℐ": "script", "ℒ": "script", "ℳ": "script", "ℛ": "script", "ℯ": "script", "ℊ": "script", "ℴ": "script",
  "ℭ": "fraktur", "ℌ": "fraktur", "ℑ": "fraktur", "ℜ": "fraktur", "ℨ": "fraktur" };
function alphabet(ch) {
  if (LETTERLIKE[ch]) return [ch.normalize("NFKC"), LETTERLIKE[ch], "p"];
  const cp = ch.codePointAt(0);
  if (cp < 0x1d400 || cp > 0x1d7ff) return undefined;
  let hit; for (const b of BLOCKS) if (cp >= b[0]) hit = b;
  return [ch.normalize("NFKC"), hit[1], hit[2]];
}

export class Writer {
  losses = new Set();
  color = "";
  run(t, style = "", scr = "", nor = false) {
    if (t === "") return "";
    const m = nor ? "<m:nor/>" : (scr ? `<m:scr m:val="${scr}"/>` : "") + (style && style !== "i" ? `<m:sty m:val="${style}"/>` : "");
    const w = `<w:rPr><w:rFonts w:ascii="Cambria Math" w:hAnsi="Cambria Math"/>${style.includes("b") ? "<w:b/>" : ""}${style === "bi" ? "<w:i/>" : ""}${this.color ? `<w:color w:val="${this.color}"/>` : ""}</w:rPr>`;
    return `<m:r>${m ? `<m:rPr>${m}</m:rPr>` : ""}${w}<m:t xml:space="preserve">${esc(t)}</m:t></m:r>`;
  }
  chars(t, fallback) {
    let out = "", buf = "", cur = null;
    const flush = () => { if (buf) out += this.run(buf, cur[1], cur[0]); buf = ""; };
    for (const ch of t) {
      const a = alphabet(ch); const key = a ? [a[1], a[2]] : ["", fallback];
      if (!cur || key.join() !== cur.join()) { flush(); cur = key; }
      buf += a ? a[0] : ch;
    }
    flush(); return out;
  }
  isNary(n) { n = unwrap(n); if (["msub", "msup", "msubsup", "munder", "mover", "munderover"].includes(n.local)) n = unwrap(kids(n)[0]); return n.local === "mo" && NARY.has(txt(n)); }
  seq(list) {
    const ns = []; const flat = (l) => { for (const n0 of l) { const n = unwrap(n0); if (n.local === "mrow" && !boxed(n) && !this.fence(n) && !n.attrs.style && kids(n).length) flat(kids(n)); else if (!(n.local === "mspace" && !n.attrs.width) && !(n.local === "mrow" && !kids(n).length)) ns.push(n); } }; flat(list);
    let out = "", lastLen = -1;
    for (let i = 0; i < ns.length; i++) {
      const n = ns[i];
      if (n.local === "mo" && txt(n) === FA) continue;
      if (this.isNary(n)) {
        const body = []; let j = i + 1;
        while (j < ns.length && !(ns[j].local === "mo" && ns[j].attrs.fence !== "true" && NARY_STOP.has(txt(ns[j])))) body.push(ns[j++]);
        out += this.nary(n, this.seq(body)); i = j - 1; continue;
      }
      if (ns[i + 1]?.local === "mo" && textOf(ns[i + 1]) === FA) {
        const body = []; let j = i + 2;
        while (ns[j]?.local === "mspace") j++;
        while (j < ns.length && ns[j].local !== "mspace" && !(ns[j].local === "mo" && ns[j].attrs.fence !== "true") && !(ns[j + 1]?.local === "mo" && textOf(ns[j + 1]) === FA) && !this.isNary(ns[j])) body.push(ns[j++]);
        const arg = this.seq(body);
        out += arg ? `<m:func><m:fName>${this.conv(n)}</m:fName><m:e>${arg}</m:e></m:func>` : this.conv(n) + (j < ns.length ? this.run("\u2009", "p") : "");
        i = j - 1; continue;
      }
      if (n.local === "msubsup" || n.local === "msub" || n.local === "msup") {
        const k = kids(n);
        const prev = ns[i - 1];
        if (vis(k[0]) === "" && !vis(n)) continue;
        if (vis(k[0]) === "" && prev && out && ["mi", "mn", "mtext", "msub", "msup"].includes(prev.local) && lastLen >= 0) {
          let sub = n.local === "msup" ? "" : this.conv(k[1]), sup = n.local === "msub" ? "" : this.conv(k[k.length - 1]);
          const base = out.slice(lastLen), nx = ns[i + 1]; let e = base;
          if (sub && !sup && nx?.local === "msup" && vis(kids(nx)[0]) === "") { sup = this.conv(kids(nx)[1]); i++; }
          if (sub && sup) e = `<m:sSubSup><m:e>${base}</m:e><m:sub>${sub}</m:sub><m:sup>${sup}</m:sup></m:sSubSup>`;
          else if (sub || sup) e = sub ? `<m:sSub><m:e>${base}</m:e><m:sub>${sub}</m:sub></m:sSub>` : `<m:sSup><m:e>${base}</m:e><m:sup>${sup}</m:sup></m:sSup>`;
          out = out.slice(0, lastLen) + e; continue;
        }
        if (vis(k[0]) === "" && ns[i + 1] && ns[i + 1].local !== "mo") {
          this.noPhantom = true; const sub = n.local === "msup" ? "" : this.conv(k[1]), sup = n.local === "msub" ? "" : this.conv(k[k.length - 1]); this.noPhantom = false;
          out += `<m:sPre><m:sub>${sub || this.run("\u200b", "p")}</m:sub><m:sup>${sup || this.run("\u200b", "p")}</m:sup><m:e>${this.conv(ns[++i])}</m:e></m:sPre>`; continue;
        }
      }
      lastLen = out.length; out += this.conv(n);
    }
    return out;
  }
  nary(n, body) {
    n = unwrap(n); const k = kids(n), op = txt(n.local === "mo" ? n : unwrap(k[0]));
    const under = n.local.startsWith("mu") || n.local === "mover" || (n.local === "mo" && !INTEGRAL.has(op));
    const sub = /^(msub|munder)/.test(n.local) ? this.conv(k[1]) : "", sup = /^(msup|mover)$/.test(n.local) ? this.conv(k[1]) : /^(msubsup|munderover)$/.test(n.local) ? this.conv(k[2]) : "";
    return `<m:nary><m:naryPr><m:chr m:val="${op}"/><m:limLoc m:val="${under ? "undOvr" : "subSup"}"/>${sub ? "" : '<m:subHide m:val="1"/>'}${sup ? "" : '<m:supHide m:val="1"/>'}</m:naryPr><m:sub>${sub}</m:sub><m:sup>${sup}</m:sup><m:e>${body || this.run("\u200b", "p")}</m:e></m:nary>`;
  }
  fence(n) {
    const k = kids(n), a = k[0], z = k[k.length - 1];
    return n.local === "mrow" && k.length >= 2 && a.local === "mo" && a.attrs.fence === "true" && a.attrs.form !== "postfix" && z.local === "mo" && z.attrs.fence === "true" && z.attrs.form !== "prefix" && k.slice(1, -1).every((x) => unwrap(x).local !== "mo" || x.attrs.form || unwrap(x).attrs.fence !== "true" || true);
  }
  d(beg, end, parts, sep) { return `<m:d><m:dPr><m:begChr m:val="${esc(beg)}"/>${sep ? `<m:sepChr m:val="${esc(sep)}"/>` : ""}<m:endChr m:val="${esc(end)}"/></m:dPr>${parts.map((p) => `<m:e>${p}</m:e>`).join("")}</m:d>`; }
  table(n) {
    const tags = []; let tag = ""; const spacer = (c) => /width:\s*50%/.test(sty(c));
    const rows = kids(n).filter((r) => r.local === "mtr" || r.local === "mlabeledtr").map((r, ri) => kids(r).filter((c) => { if (!spacer(c)) return true; const t = txt(c); if (t) { tag = t; tags[ri] = t; } return false; }));
    if (/border-(left|right|top|bottom)/.test(JSON.stringify(n))) this.losses.add("array rules are not drawn");
    const w = Math.max(...rows.map((r) => r.length));
    const align = (c) => (/tml-left/.test(cls(c)) ? "left" : /tml-right/.test(cls(c)) ? "right" : "center");
    const isAlign = /tml-jot/.test(cls(n)) || (rows[0]?.length >= 2 && align(rows[0][0]) === "right" && align(rows[0][1]) === "left");
    const cell = (c) => this.seq(kids(c));
    const amp = this.run("&", "p");
    let rowsX;
    if (w === 1 || isAlign) rowsX = rows.map((r) => r.map((c, i) => (i ? (i % 2 === 0 ? this.run("\u2003", "p") : "") + amp : "") + cell(c)).join(""));
    if (rowsX) {
      rowsX = rowsX.map((r, i) => r + (tags[i] ? this.run("#" + tags[i], "p") : ""));
      if (rowsX.length === 1 && !tag) return rowsX[0];
      return `<m:eqArr>${tag ? '<m:eqArrPr><m:maxDist m:val="1"/></m:eqArrPr>' : ""}${rowsX.map((r) => `<m:e>${r}</m:e>`).join("")}</m:eqArr>`;
    }
    const cols = Array.from({ length: w }, (_, i) => align(rows.find((r) => r[i])?.[i] ?? { attrs: {} }));
    return `<m:m><m:mPr><m:mcs>${cols.map((c) => `<m:mc><m:mcPr><m:count m:val="1"/><m:mcJc m:val="${c}"/></m:mcPr></m:mc>`).join("")}</m:mcs></m:mPr>${rows.map((r) => `<m:mr>${cols.map((_, i) => `<m:e>${r[i] ? cell(r[i]) : ""}</m:e>`).join("")}</m:mr>`).join("")}</m:m>`;
  }
  conv(n0) {
    const n = unwrap(n0); const c = /(?:^|;)\s*color:\s*#([0-9a-f]{6})/i.exec(sty(n))?.[1] ?? /^#([0-9a-f]{6})$/i.exec(n.attrs.mathcolor ?? "")?.[1];
    const prev = this.color; if (c) this.color = c.toUpperCase(); const out = this.conv1(n); this.color = prev; return out;
  }
  conv1(n) {
    const k = kids(n), t = txt(n), E = (i) => this.conv(k[i]) || this.run("\u200b", "p");
    switch (n.local) {
      case "math": case "mrow": case "mstyle": case "mpadded": case "semantics": {
        if (boxed(n)) return `<m:borderBox><m:e>${this.seq(k)}</m:e></m:borderBox>`;
        if (this.fence(n)) {
          const inner = k.slice(1, -1), parts = [[]]; let sep = "";
          const mids = inner.flatMap((x) => { x = unwrap(x); return x.local === "mrow" && !this.fence(x) && !boxed(x) ? kids(x) : [x]; });
          for (const x of mids) { if (x.local === "mo" && x.attrs.fence === "true" && x.attrs.form !== "prefix" && x.attrs.form !== "postfix" && (!sep || sep === txt(x))) { sep = txt(x); parts.push([]); } else parts.at(-1).push(x); }
          return this.d(txt(k[0]), txt(k.at(-1)), parts.map((p) => this.seq(p)), sep);
        }
        return this.seq(k);
      }
      case "annotation": case "annotation-xml": return "";
      case "mi": {
        const v = n.attrs.mathvariant; const single = [...t].length === 1;
        if (v === "normal") return this.chars(t, "p");
        return this.chars(t, single && /\p{L}/u.test(t) ? "i" : "p");
      }
      case "mn": return this.chars(t, "p");
      case "mo": if (/^\p{L}{2,}$/u.test(t)) return this.run("\u2005" + t + "\u2005", "p"); return this.run((t === "|" && n.attrs.lspace ? "∣" : t).replace(/\u2061/g, ""), "p");
      case "mtext": case "ms": return this.run(textOf(n).replace(/\u00a0/g, " "), "", "", true);
      case "mspace": { const w = parseFloat(n.attrs.width ?? "0"); if (w < 0) { this.losses.add("negative space dropped"); return ""; } return w >= 1.8 ? this.run("\u2003\u2003", "p") : w >= 0.9 ? this.run("\u2003", "p") : w >= 0.25 ? this.run("\u2005", "p") : w >= 0.1 ? this.run("\u2009", "p") : ""; }
      case "mphantom": if (this.noPhantom) return ""; return `<m:phant><m:phantPr><m:show m:val="0"/></m:phantPr><m:e>${this.seq(k)}</m:e></m:phant>`;
      case "menclose": {
        const s = { updiagonalstrike: "strikeBLTR", downdiagonalstrike: "strikeTLBR", horizontalstrike: "strikeH", verticalstrike: "strikeV" };
        const on = (n.attrs.notation ?? "box").split(/\s+/), st = Object.keys(s).filter((x) => on.includes(x));
        const pr = (on.includes("box") ? "" : '<m:hideTop m:val="1"/><m:hideBot m:val="1"/><m:hideLeft m:val="1"/><m:hideRight m:val="1"/>') + ["horizontalstrike", "verticalstrike", "updiagonalstrike", "downdiagonalstrike"].filter((x) => st.includes(x)).map((x) => `<m:${s[x]} m:val="1"/>`).join("");
        return `<m:borderBox>${pr ? `<m:borderBoxPr>${pr}</m:borderBoxPr>` : ""}<m:e>${this.seq(k)}</m:e></m:borderBox>`;
      }
      case "mfrac": return `<m:f>${/^0/.test(n.attrs.linethickness ?? "") ? '<m:fPr><m:type m:val="noBar"/></m:fPr>' : ""}<m:num>${this.conv(k[0])}</m:num><m:den>${this.conv(k[1])}</m:den></m:f>`;
      case "msqrt": return `<m:rad><m:radPr><m:degHide m:val="1"/></m:radPr><m:deg/><m:e>${this.seq(k)}</m:e></m:rad>`;
      case "mroot": return `<m:rad><m:deg>${this.conv(k[1])}</m:deg><m:e>${this.conv(k[0])}</m:e></m:rad>`;
      case "msup": return `<m:sSup><m:e>${E(0)}</m:e><m:sup>${E(1)}</m:sup></m:sSup>`;
      case "msub": return `<m:sSub><m:e>${E(0)}</m:e><m:sub>${E(1)}</m:sub></m:sSub>`;
      case "msubsup": return `<m:sSubSup><m:e>${E(0)}</m:e><m:sub>${E(1)}</m:sub><m:sup>${E(2)}</m:sup></m:sSubSup>`;
      case "mover": case "munder": {
        if (k.length > 2) { k.splice(1, k.length - 2); }
        const top = n.local === "mover", o = unwrap(k[1]), ch = txt(o), pos = top ? "top" : "bot", b = unwrap(k[0]);
        if (o.local === "mo" && BRACE.has(ch)) return `<m:groupChr><m:groupChrPr><m:chr m:val="${ch}"/><m:pos m:val="${pos}"/><m:vertJc m:val="${top ? "bot" : "top"}"/></m:groupChrPr><m:e>${E(0)}</m:e></m:groupChr>`;
        if (o.local === "mo" && BAR.has(ch) && (o.attrs.stretchy !== "false" || !top)) return `<m:bar><m:barPr><m:pos m:val="${pos}"/></m:barPr><m:e>${E(0)}</m:e></m:bar>`;
        if (top && o.local === "mo" && (ACCENT[ch] || BAR.has(ch))) return `<m:acc><m:accPr><m:chr m:val="${ACCENT[ch] ?? "̅"}"/></m:accPr><m:e>${E(0)}</m:e></m:acc>`;
        if (b.local === "mo" && ARROW.test(txt(b)) && b.attrs.stretchy !== "false" && !/tml-|chr-/.test("") && k[1].local !== "mo") return this.arrow(txt(b), top ? this.label(k[1]) : "", top ? "" : this.label(k[1]));
        const w = top ? "limUpp" : "limLow";
        return `<m:${w}><m:e>${E(0)}</m:e><m:lim>${E(1)}</m:lim></m:${w}>`;
      }
      case "munderover": {
        const b = unwrap(k[0]);
        if (b.local === "mo" && ARROW.test(txt(b))) return this.arrow(txt(b), this.label(k[2]), this.label(k[1]));
        return `<m:limUpp><m:e><m:limLow><m:e>${E(0)}</m:e><m:lim>${E(1)}</m:lim></m:limLow></m:e><m:lim>${E(2)}</m:lim></m:limUpp>`;
      }
      case "mtable": return this.table(n);
      case "none": case "mprescripts": return "";
      case "mmultiscripts": {
        const i = k.findIndex((c) => c.local === "mprescripts"), post = k.slice(1, i < 0 ? undefined : i), pre = i < 0 ? [] : k.slice(i + 1);
        if (post.length > 2 || pre.length > 2) this.losses.add("only one level of side scripts is kept");
        let b = this.conv(k[0]); if (this.isNary(k[0])) b = this.nary(k[0], "");
        if (post.length) b = `<m:sSubSup><m:e>${b}</m:e><m:sub>${this.conv(post[0])}</m:sub><m:sup>${this.conv(post[1])}</m:sup></m:sSubSup>`;
        return pre.length ? `<m:sPre><m:sub>${this.conv(pre[0])}</m:sub><m:sup>${this.conv(pre[1])}</m:sup><m:e>${b}</m:e></m:sPre>` : b;
      }
      default: this.losses.add(`<${n.local}> flattened`); return this.seq(k);
    }
  }
  label(n) { n = unwrap(n); if ((n.local === "mover" || n.local === "munder") && kids(n)[1].local === "mspace") n = unwrap(kids(n)[0]); return this.seq((n.local === "mrow" ? kids(n) : [n]).filter((x) => x.local !== "mspace")); }
  arrow(ch, over, under) {
    const g = `<m:groupChr><m:groupChrPr><m:chr m:val="${ch}"/><m:vertJc m:val="bot"/></m:groupChrPr><m:e>${over || this.run("\u2003", "p")}</m:e></m:groupChr>`;
    return `<m:box><m:boxPr><m:opEmu m:val="1"/></m:boxPr><m:e>${under ? `<m:limLow><m:e>${g}</m:e><m:lim>${under}</m:lim></m:limLow>` : g}</m:e></m:box>`;
  }
}

/** { ok:true, omml, losses } or { ok:false, reason }. Never throws. */
export function texToOmml(tex, { display = false, macros = {} } = {}) {
  if (tex.trim() === "") return { ok: false, reason: "empty expression" };
  try {
    const w = new Writer();
    let src = tex.replace(/\\label\s*\{[^}]*\}/g, () => { w.losses.add("\\label removed"); return ""; })
      .replace(/\\(?:eq)?ref\s*\{([^}]*)\}/g, (_, l) => { w.losses.add("reference shown as its label"); return `\\text{(${l})}`; });
    const go = (s) => temml.renderToString(s, { xml: true, displayMode: display, throwOnError: true, trust: false, maxExpand: 1000, macros: { ...macros } });
    let mml; try { mml = go(src); } catch (e) { if (!/attempting to redefine/.test(e.message)) throw e; mml = go(src.replace(/\\newcommand/g, "\\renewcommand")); }
    const root = parseXml(mml.replace(/&nbsp;/g, "\u00a0"));
    const body = w.seq(kids(root));
    if (!body) return { ok: false, reason: "nothing to typeset" };
    const m = `<m:oMath>${body}</m:oMath>`;
    return { ok: true, omml: display ? `<m:oMathPara>${m}</m:oMathPara>` : m, losses: [...w.losses] };
  } catch (e) { return { ok: false, reason: String(e.message).split("\n")[0].trim() }; }
}
