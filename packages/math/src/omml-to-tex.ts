// @ts-nocheck
/** Office MathML to TeX. */
import temml from "temml";
import { parseXml, isElement, textOf } from "@markforge/ooxml";

// Unicode -> TeX, derived from Temml itself so both directions agree. In the product this is a generated file.
const NAMES = `alpha beta gamma delta epsilon varepsilon zeta eta theta vartheta iota kappa lambda mu nu xi pi varpi rho varrho sigma varsigma tau upsilon phi varphi chi psi omega
Gamma Delta Theta Lambda Xi Pi Sigma Upsilon Phi Psi Omega infty partial nabla forall exists nexists emptyset hbar ell Re Im aleph wp angle triangle
pm mp times div cdot ast star circ bullet oplus ominus otimes oslash odot dagger ddagger cap cup uplus sqcap sqcup vee wedge setminus wr amalg
leq geq neq equiv sim simeq approx cong propto prec succ preceq succeq ll gg subset supset subseteq supseteq nsubseteq in ni notin vdash dashv models perp parallel mid nmid asymp doteq
leftarrow rightarrow leftrightarrow Leftarrow Rightarrow Leftrightarrow uparrow downarrow updownarrow Uparrow Downarrow mapsto hookrightarrow hookleftarrow longrightarrow longleftarrow longleftrightarrow Longrightarrow Longleftarrow Longleftrightarrow rightharpoonup rightleftharpoons leadsto nearrow searrow swarrow nwarrow
ldots cdots vdots ddots prime therefore because langle rangle lceil rceil lfloor rfloor Vert sum prod coprod int iint iiint oint bigcup bigcap bigvee bigwedge bigoplus bigotimes top bot neg checkmark square diamond lozenge`.split(/\s+/);
const SYM = new Map();
for (const n of NAMES) { try { const t = textOf(parseXml(temml.renderToString("\\" + n, { xml: true }))).replace(/\\\w+$/, "").trim(); if ([...t].length === 1 && !SYM.has(t) && t.codePointAt(0) > 127) SYM.set(t, "\\" + n); } catch {} }
for (const [a, b] of [["−", "-"], ["ϕ", "\\phi"], ["φ", "\\varphi"], ["ϵ", "\\epsilon"], ["ε", "\\varepsilon"], ["∣", "\\mid"], ["↓", "\\downarrow"], ["°", "^{\\circ}"], ["‖", "\\|"], ["∥", "\\parallel"], ["∗", "*"], ["′", "'"], ["″", "''"], ["…", "\\ldots"], ["⋯", "\\cdots"], ["∅", "\\emptyset"], ["\u2003", "\\quad "], ["\u2005", "\\; "], ["\u2009", "\\, "], ["\u2006", "\\, "], ["\u00a0", "~"], ["\u200b", ""], ["\u2061", ""], ["·", "\\cdot"], ["⋅", "\\cdot"], ["¬", "\\neg"], ["∖", "\\setminus"], ["ℏ", "\\hbar"], ["ℓ", "\\ell"]]) SYM.set(a, b);
const FN = new Set("sin cos tan cot sec csc arcsin arccos arctan sinh cosh tanh coth log ln lg exp lim limsup liminf max min sup inf det gcd dim ker hom arg deg Pr".split(" "));
const ACC = { "̂": "hat", "̌": "check", "̃": "tilde", "́": "acute", "̀": "grave", "̆": "breve", "̇": "dot", "̈": "ddot", "⃛": "dddot", "̊": "mathring", "⃗": "vec", "⃖": "overleftarrow", "̅": "bar", "¯": "bar", "‾": "bar", "⃡": "overleftrightarrow", "⃜": "ddddot", "…": "dddot", "^": "hat", "~": "tilde", "→": "vec" };
const WIDE = { hat: "widehat", tilde: "widetilde", vec: "overrightarrow", bar: "overline" };
const NARYTEX = { "∫": "\\int", "∬": "\\iint", "∭": "\\iiint", "∮": "\\oint", "∑": "\\sum", "∏": "\\prod", "∐": "\\coprod", "⋃": "\\bigcup", "⋂": "\\bigcap", "⋁": "\\bigvee", "⋀": "\\bigwedge", "⨁": "\\bigoplus", "⨂": "\\bigotimes", "⨀": "\\bigodot", "⨄": "\\biguplus", "⨆": "\\bigsqcup" };
const DELIM = { "(": "(", ")": ")", "[": "[", "]": "]", "{": "\\{", "}": "\\}", "|": "|", "∣": "|", "‖": "\\|", "∥": "\\|", "⟨": "\\langle", "⟩": "\\rangle", "〈": "\\langle", "〉": "\\rangle", "⌊": "\\lfloor", "⌋": "\\rfloor", "⌈": "\\lceil", "⌉": "\\rceil", "/": "/", "": "." };
const XARR = { "→": "xrightarrow", "←": "xleftarrow", "⇒": "xRightarrow", "⇐": "xLeftarrow", "↔": "xleftrightarrow", "⟶": "xrightarrow", "⟵": "xleftarrow", "⇌": "xrightleftharpoons", "↪": "xhookrightarrow", "↩": "xhookleftarrow", "↦": "xmapsto" };
const kids = (n) => n.children.filter(isElement);
const one = (n, l) => n && kids(n).find((c) => c.local === l);
const val = (n, d) => (n ? (n.attrs["m:val"] ?? n.attrs["w:val"] ?? n.attrs.val ?? "") : d);
const on = (n) => n !== undefined && !/^(0|off|false)$/.test(val(n, ""));
const escText = (s) => s.replace(/[\\{}$%#_&^~]/g, (c) => ({ "\\": "\\textbackslash{}", "^": "\\^{}", "~": "\\~{}" }[c] ?? "\\" + c));
const join = (a, b) => (a && b && /\\[a-zA-Z]+$/.test(a) && /^[a-zA-Z]/.test(b) ? a + " " + b : a + b);
const cat = (l) => l.reduce(join, "");

export class Reader {
  losses = new Set(); inArr = 0; tag = ""; tags = []; rowTags = new Map();
  chars(t) {
    return cat([...t].map((ch) => SYM.get(ch) ?? (this.inArr && ch === "&" ? "&" : this.inArr && ch === "#" ? "\u0001" : /[#$%&_{}]/.test(ch) ? "\\" + ch : ch === "\\" ? "\\backslash" : ch === "^" ? "\\hat{}" : ch === "~" ? "\\sim" : ch)));
  }
  r(n) {
    const pr = one(n, "rPr"), mpr = kids(n).find((c) => c.name === "m:rPr") ?? (pr?.name === "m:rPr" ? pr : undefined), w = kids(n).find((c) => c.name === "w:rPr");
    let t = kids(n).filter((c) => c.local === "t").map(textOf).join("");
    if (!t) return "";
    const color = val(one(w, "color"), "");
    let out;
    if (on(one(mpr, "nor"))) out = `\\text{${escText(t)}}`;
    else {
      const scr = val(one(mpr, "scr"), ""), sty = val(one(mpr, "sty"), "i");
      
      const alpha = /[\p{L}]/u.test(t);
      const cmd = { "double-struck": "mathbb", script: "mathcal", fraktur: "mathfrak", "sans-serif": "mathsf", monospace: "mathtt" }[scr];
      // A styled run can hold operators as well as letters: only its letters take the command.
      const split = (cmdName, re = /([\p{L}\p{N}]+)/u) => cat(t.split(re).filter(Boolean).map((s) => (re.test(s) ? `\\${cmdName}{${this.chars(s)}}` : this.chars(s))));
      if (cmd) out = split(cmd);
      else if (sty === "b" && alpha || sty === "b" && /\d/.test(t)) out = split(/[α-ωΑ-Ω]/u.test(t) ? "boldsymbol" : "mathbf");
      else if (sty === "bi") out = split("boldsymbol");
      else if (sty === "p" && alpha) {
        const bare = t.trim(); if (/^\p{L}+[\s\u2009\u00a0]\p{L}+$/u.test(bare)) return `\\operatorname{${bare.replace(/\s/gu, "\\,")}}`;
        out = FN.has(bare) ? "\\" + bare : /^\p{Script=Greek}$/u.test(bare) || SYM.has(bare) ? this.chars(t) : split("mathrm", /((?:(?![ℏℓ])\p{Script=Latin})+)/u);
      } else out = this.chars(t);
    }
    return color && !/^(auto|000000)$/i.test(color) ? `\\textcolor{#${color}}{${out}}` : out;
  }
  seq(n) { return n ? cat(kids(n).map((c) => this.conv(c))) : ""; }
  // A script base: one atom may stand bare, everything else is braced.
  base(n) { const s = this.seq(n); return /^(?:[^\\{}\s]|\\[a-zA-Z]+|\\(?:mathbb|mathbf|mathrm|mathcal|boldsymbol|hat|vec|bar|text)\{[^{}]*\})$/u.test(s) ? s : `{${s}}`; }
  grp(s) { return `{${s}}`; }
  fnName(n) {
    const c = kids(n).filter((x) => x.local !== "ctrlPr");
    const s = this.seq(n);
    if (c.length === 1 && c[0].local === "r") { const m = /^\\mathrm\{(.*)\}$/.exec(s); if (m) return `\\operatorname{${m[1]}}`; }
    return s.replace(/^\\(limsup|liminf)$/, "\\$1");
  }
  matrix(m) { return kids(m).filter((c) => c.local === "mr").map((r) => kids(r).filter((c) => c.local === "e").map((e) => this.seq(e)).join(" & ")).join(" \\\\ "); }
  rows(a) { this.inArr++; const r = kids(a).filter((c) => c.local === "e").map((e) => { let s = this.seq(e).replace(/(?:\\quad )?\s*&\s*/g, " & ").trim(); const i = s.lastIndexOf("\u0001"); if (i >= 0) { const g = s.slice(i + 1).replace(/^\((.*)\)$/s, "$1").replace(/\\(?:mathrm|text)\{([^{}]*)\}/g, "$1"); s = s.slice(0, i).trim(); this.tags.push(g); this.tag = g; this.rowTags.set(s, g); } return s; }); this.inArr--; return r; }
  conv(n) {
    const pr = one(n, n.local + "Pr"), e = one(n, "e");
    switch (n.local) {
      case "r": return this.r(n);
      case "oMath": case "oMathPara": case "e": case "sdtContent": case "ins": case "moveTo": case "smartTag": case "hyperlink": return this.seq(n);
      case "sdt": return this.seq(one(n, "sdtContent"));
      case "del": case "moveFrom": case "ctrlPr": case "oMathParaPr": case "argPr": case "bookmarkStart": case "bookmarkEnd": case "proofErr": case "rPr": return "";
      case "f": {
        const t = val(one(pr, "type"), "bar"), a = this.seq(one(n, "num")), b = this.seq(one(n, "den"));
        return t === "noBar" ? `\\genfrac{}{}{0pt}{}{${a}}{${b}}` : t === "lin" ? `{${a}}/{${b}}` : `\\frac{${a}}{${b}}`;
      }
      case "sSup": { const s = this.seq(one(n, "sup")); return this.base(e) + (/^'+$/.test(s) ? s : `^{${s}}`); }
      case "sSub": return `${this.base(e)}_{${this.seq(one(n, "sub"))}}`;
      case "sSubSup": { const s = this.seq(one(n, "sup")); return `${this.base(e)}_{${this.seq(one(n, "sub"))}}` + (/^'+$/.test(s) ? s : `^{${s}}`); }
      case "sPre": return `{}_{${this.seq(one(n, "sub"))}}^{${this.seq(one(n, "sup"))}}${this.base(e)}`;
      case "rad": { const d = this.seq(one(n, "deg")); return on(one(pr, "degHide")) || !d ? `\\sqrt{${this.seq(e)}}` : `\\sqrt[${d}]{${this.seq(e)}}`; }
      case "nary": {
        const ch = val(one(pr, "chr"), "∫"), loc = val(one(pr, "limLoc"), ""), integral = /[∫∬∭⨌∮∯∰]/.test(ch);
        const s = this.seq(one(n, "sub")).replace(/^\\begin\{gathered\} (.*) \\end\{gathered\}$/s, "\\substack{$1}"), p = this.seq(one(n, "sup"));
        const lim = loc === "undOvr" && integral ? "\\limits" : loc === "subSup" && !integral && (s || p) ? "\\nolimits" : "";
        return `${NARYTEX[ch] ?? this.chars(ch)}${lim}${s ? `_{${s}}` : ""}${p ? `^{${p}}` : ""} ${this.seq(e)}`;
      }
      case "d": {
        const b = val(one(pr, "begChr"), "("), z = val(one(pr, "endChr"), ")"), sep = val(one(pr, "sepChr"), "|"), es = kids(n).filter((c) => c.local === "e");
        const only = es.length === 1 && kids(es[0]).filter((c) => c.local !== "ctrlPr"), x = only?.length === 1 ? only[0] : undefined;
        if (x?.local === "f" && val(one(one(x, "fPr"), "type"), "") === "noBar" && b === "(") return `\\binom{${this.seq(one(x, "num"))}}{${this.seq(one(x, "den"))}}`;
        if (x?.local === "m") {
          const env = { "()": "pmatrix", "[]": "bmatrix", "{}": "Bmatrix", "||": "vmatrix", "‖‖": "Vmatrix", "∥∥": "Vmatrix", "{": "cases" }[b + z];
          if (env) return `\\begin{${env}} ${this.matrix(x)} \\end{${env}}`;
        }
        if (x?.local === "eqArr" && b === "{" && z === "") return `\\begin{cases} ${this.rows(x).join(" \\\\ ")} \\end{cases}`;
        const L = (c) => { const v = DELIM[c] ?? this.chars(c); return /[a-zA-Z]$/.test(v) ? v + " " : v; };
        const body = es.map((q) => this.seq(q)), tall = /\\(frac|sum|int|prod|begin|sqrt|genfrac|binom|over|under|lim)/.test(body.join()) || b === "" || z === "" || es.length > 1;
        if (!tall) return `${L(b)}${body[0]}${L(z).trim()}`;
        return `\\left${L(b)}${body.join(` \\middle${L(sep)} `)}\\right${L(z).trim()}`;
      }
      case "m": return `\\begin{matrix} ${this.matrix(n)} \\end{matrix}`;
      case "eqArr": {
        this.tags = []; this.rowTags.clear(); const r = this.rows(n);
        if (this.tags.length && r.length > 1) { this.tag = ""; return `\\begin{align} ${r.map((x) => x + (this.rowTags.has(x) ? ` \\tag{${this.rowTags.get(x)}}` : " \\notag")).join(" \\\\ ")} \\end{align}`; }
        if (r.length === 1 && !r[0].includes("&")) return r[0];
        return r.some((x) => x.includes("&")) ? `\\begin{aligned} ${r.join(" \\\\ ")} \\end{aligned}` : `\\begin{gathered} ${r.join(" \\\\ ")} \\end{gathered}`;
      }
      case "func": return join(this.fnName(one(n, "fName")), this.seq(e)).replace(/^(\\[a-zA-Z]+)(?=[^\sa-zA-Z{(\\^_[])/, "$1 ");
      case "acc": { const c = ACC[val(one(pr, "chr"), "̂")], b = this.seq(e), wide = [...textOf(e)].filter((x) => x.trim()).length > 1; if (!c) { this.losses.add("unknown accent"); return b; } return `\\${wide ? WIDE[c] ?? c : c}{${b}}`; }
      case "bar": return `\\${val(one(pr, "pos"), "bot") === "top" ? "overline" : "underline"}{${this.seq(e)}}`;
      case "groupChr": {
        const ch = val(one(pr, "chr"), "⏟"), b = this.seq(e);
        if (ch === "⏟") return `\\underbrace{${b}}`; if (ch === "⏞") return `\\overbrace{${b}}`;
        if (XARR[ch]) return `\\${XARR[ch]}{${b.replace(/^\\quad\s*$/, "")}}`;
        this.losses.add(`group character ${ch}`); return b;
      }
      case "limLow": case "limUpp": {
        const low = n.local === "limLow", l = this.seq(one(n, "lim")), b = this.seq(e), mk = low ? "_" : "^";
        const x = /^\\(xrightarrow|xleftarrow|xRightarrow|xLeftarrow|xleftrightarrow|xrightleftharpoons)(\{.*\})$/s.exec(b);
        if (low && x) return `\\${x[1]}[${l}]${x[2]}`;
        if (/^\\(under|over)brace\{/.test(b) || /^\\(lim|limsup|liminf|max|min|sup|inf|det|gcd|Pr)\b/.test(b)) return `${b}${mk}{${l}}`;
        const f = /^\\(?:mathrm|operatorname)\{(.*)\}$/.exec(b);
        if (f && [...f[1]].length > 1 && low) return `\\operatorname*{${f[1]}}_{${l}}`;
        return `\\${low ? "underset" : "overset"}{${l}}{${b}}`;
      }
      case "borderBox": {
        const b = this.seq(e); if (!on(one(pr, "hideTop"))) return `\\boxed{${b}}`;
        return on(one(pr, "strikeBLTR")) && on(one(pr, "strikeTLBR")) ? `\\xcancel{${b}}` : on(one(pr, "strikeBLTR")) ? `\\cancel{${b}}` : on(one(pr, "strikeTLBR")) ? `\\bcancel{${b}}` : on(one(pr, "strikeH")) ? `\\sout{${b}}` : b;
      }
      case "phant": return on(one(pr, "show") ?? { attrs: { "m:val": "1" } }) ? this.seq(e) : `\\phantom{${this.seq(e)}}`;
      case "box": return this.seq(e);
      default: if (n.name.startsWith("m:") && n.local.endsWith("Pr")) return ""; this.losses.add(`<${n.name}> read as text`); return `\\text{${escText(textOf(n))}}`;
    }
  }
}
/** Accepts m:oMath or m:oMathPara. */
export function ommlToTex(xml) {
  const root = typeof xml === "string" ? parseXml(xml) : xml; const maths = root.local === "oMathPara" ? kids(root).filter((c) => c.local === "oMath") : [root];
  const rd = new Reader(); const parts = maths.map((m) => { rd.tag = ""; const s = rd.conv(m).trim().replace(/[ ]{2,}/g, " "); return rd.tag ? `${s} \\tag{${rd.tag}}` : s; });
  return { tex: parts.length > 1 ? `\\begin{gathered} ${parts.join(" \\\\ ")} \\end{gathered}` : parts[0], losses: [...rd.losses] };
}
