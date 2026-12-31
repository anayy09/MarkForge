/**
 * Unicode characters and the TeX commands for them.
 *
 * Written out instead of being computed from Temml when the module loads, because that would
 * cost every page that merely imports this package. A test compares each entry with Temml, so
 * both directions keep agreeing.
 */
const TABLE = `
  α alpha, β beta, γ gamma, δ delta, ϵ epsilon, ε varepsilon, ζ zeta, η eta, θ theta, ϑ vartheta,
  ι iota, κ kappa, ϰ varkappa, λ lambda, μ mu, ν nu, ξ xi, π pi, ϖ varpi, ρ rho, ϱ varrho, σ sigma,
  ς varsigma, τ tau, υ upsilon, ϕ phi, φ varphi, χ chi, ψ psi, ω omega, Γ Gamma, Δ Delta, Θ Theta,
  Λ Lambda, Ξ Xi, Π Pi, Σ Sigma, Υ Upsilon, Φ Phi, Ψ Psi, Ω Omega, ∞ infty, ∂ partial, ∇ nabla,
  ∀ forall, ∃ exists, ∄ nexists, ∅ emptyset, ℏ hbar, ℓ ell, ℜ Re, ℑ Im, ℵ aleph, ℶ beth, ℘ wp, ∠ angle,
  ∡ measuredangle, △ triangle, ± pm, ∓ mp, × times, ÷ div, ⋅ cdot, ∗ ast, ⋆ star, ∘ circ, ∙ bullet,
  ⊕ oplus, ⊖ ominus, ⊗ otimes, ⊘ oslash, ⊙ odot, † dagger, ‡ ddagger, ∩ cap, ∪ cup, ⊎ uplus, ⊓ sqcap,
  ⊔ sqcup, ∨ vee, ∧ wedge, ∖ setminus, ≀ wr, ⨿ amalg, ⋉ ltimes, ⋊ rtimes, ⋈ bowtie, ≤ leq, ≥ geq,
  ≠ neq, ≡ equiv, ∼ sim, ≃ simeq, ≈ approx, ≅ cong, ∝ propto, ≺ prec, ≻ succ, ⪯ preceq, ⪰ succeq, ≪ ll,
  ≫ gg, ⋘ lll, ⋙ ggg, ⊂ subset, ⊃ supset, ⊆ subseteq, ⊇ supseteq, ⊊ subsetneq, ⊋ supsetneq,
  ⊈ nsubseteq, ⊑ sqsubseteq, ⊒ sqsupseteq, ∈ in, ∋ ni, ∉ notin, ⊢ vdash, ⊣ dashv, ⊨ vDash, ⟂ perp,
  ∥ parallel, ∤ nmid, ∦ nparallel, ≍ asymp, ≐ doteq, ≜ triangleq, ≲ lesssim, ≳ gtrsim, ≰ nleq, ≱ ngeq,
  ≮ nless, ≯ ngtr, ← leftarrow, → to, ↔ leftrightarrow, ⇐ Leftarrow, ⇒ Rightarrow,
  ⇔ Leftrightarrow, ↑ uparrow, ↓ downarrow, ↕ updownarrow, ⇑ Uparrow, ⇓ Downarrow, ⇕ Updownarrow,
  ↦ mapsto, ↪ hookrightarrow, ↩ hookleftarrow, ⟶ longrightarrow, ⟵ longleftarrow, ⟷ longleftrightarrow,
  ⟹ Longrightarrow, ⟸ Longleftarrow, ⟺ Longleftrightarrow, ⟼ longmapsto, ⇀ rightharpoonup,
  ⇁ rightharpoondown, ↼ leftharpoonup, ↽ leftharpoondown, ⇌ rightleftharpoons, ⇋ leftrightharpoons,
  ⇝ leadsto, ↗ nearrow, ↘ searrow, ↙ swarrow, ↖ nwarrow, ⇄ rightleftarrows, ↠ twoheadrightarrow,
  ↛ nrightarrow, ⇏ nRightarrow, … ldots, ⋯ cdots, ⋮ vdots, ⋱ ddots, ∴ therefore, ∵ because, ⟨ langle,
  ⟩ rangle, ⌈ lceil, ⌉ rceil, ⌊ lfloor, ⌋ rfloor, ∑ sum, ∏ prod, ∐ coprod, ∫ int, ∬ iint, ∭ iiint,
  ∮ oint, ∯ oiint, ∰ oiiint, ⋃ bigcup, ⋂ bigcap, ⋁ bigvee, ⋀ bigwedge, ⨁ bigoplus, ⨂ bigotimes,
  ⨀ bigodot, ⨄ biguplus, ⨆ bigsqcup, ⊤ top, ⊥ bot, ¬ neg, ✓ checkmark, □ square, ■ blacksquare,
  ⋄ diamond, ◊ lozenge, ♣ clubsuit, ♡ heartsuit, ♠ spadesuit, ♢ diamondsuit, ♭ flat, ♯ sharp,
  ♮ natural, ∁ complement, ℧ mho, ı imath, ȷ jmath,
`;

/** Characters whose TeX is not a command of their own, or not the one Temml prints them from. */
const SPECIAL: Record<string, string> = {
  "−": "-", "·": "\\cdot", "•": "\\bullet", "∣": "\\mid", "‖": "\\|", "∗": "*", "°": "^{\\circ}",
  "′": "'", "″": "''", "‴": "'''", "⁗": "''''",
  "\u2003": "\\quad", "\u2002": "\\enspace", "\u2005": "\\;", "\u2004": "\\;", "\u2009": "\\,", "\u2006": "\\,", "\u200a": "\\,",
  "\u00a0": "~", "\u200b": "", "\u2061": "", "\u2062": "", "\u2063": "",
  // Letters Word writes as single characters, where TeX uses an alphabet.
  "ℝ": "\\mathbb{R}", "ℂ": "\\mathbb{C}", "ℕ": "\\mathbb{N}", "ℙ": "\\mathbb{P}", "ℚ": "\\mathbb{Q}", "ℤ": "\\mathbb{Z}", "ℍ": "\\mathbb{H}",
  "ℒ": "\\mathcal{L}", "ℋ": "\\mathcal{H}", "ℱ": "\\mathcal{F}", "ℬ": "\\mathcal{B}", "ℰ": "\\mathcal{E}", "ℳ": "\\mathcal{M}", "ℛ": "\\mathcal{R}", "ℐ": "\\mathcal{I}",
};

export const COMMAND_NAMES: ReadonlyMap<string, string> = new Map(
  TABLE.trim().split(/,\s*/).filter(Boolean).map((pair) => pair.split(" ") as [string, string]),
);

/** TeX for a character, or undefined when it stands for itself. */
export function commandFor(char: string): string | undefined {
  if (Object.hasOwn(SPECIAL, char)) return SPECIAL[char];
  const name = COMMAND_NAMES.get(char);
  return name === undefined ? undefined : `\\${name}`;
}

/** Function names TeX has a command for. Any other name goes through `\operatorname`. */
export const FUNCTIONS: ReadonlySet<string> = new Set(
  ("sin cos tan cot sec csc arcsin arccos arctan sinh cosh tanh coth log ln lg exp lim limsup liminf " +
    "max min sup inf det gcd dim ker hom arg deg Pr").split(" "),
);
