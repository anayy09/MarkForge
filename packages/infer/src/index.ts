/**
 * @markforge/infer — deterministic structure inference.
 *
 * Adapters record evidence (rule A5); this package turns evidence into structure.
 * The separation matters because inference is the part that can be *wrong*, and
 * keeping it in one package means every guess is made in one place, scored the same
 * way, and explainable by the same log.
 *
 * Two hard constraints from docs/SPEC.md §5:
 *
 *   - **Deterministic.** No model, no randomness, no wall clock. The same evidence
 *     always produces the same decision, so `--no-llm` output and LLM-assisted
 *     output differ only where a model was explicitly consulted.
 *   - **Explainable.** Every decision records its candidates, their scores, and the
 *     rule that decided. `convert --explain` prints this. A confident wrong answer
 *     with no explanation is worse than an ambiguity report.
 */
import {
  DiagnosticBag,
  DiagnosticCode,
  SKIP,
  STOP,
  assignIds,
  normalize,
  visit,
  type AnyNode,
  type MarkForgeDocument,
  type StyleEvidence,
} from "@markforge/ir";
import {
  followHeadings,
  headingAddresses,
  inferCaptionsAndDefinitions,
  inferTableHeaders,
  inferTypedLists,
  resolveCrossReferences,
} from "./structure.js";

const INFERRER = { kind: "rule" as const, name: "@markforge/infer", version: "0.1.0" };

export interface InferOptions {
  headings?: boolean;
  lists?: boolean;
  tables?: boolean;
  /**
   * Score gap below which a decision is declared ambiguous rather than taken
   * silently. Ambiguity is reported, not resolved by coin-flip.
   */
  ambiguityMargin?: number;
}

export const DEFAULT_INFER_OPTIONS: Required<InferOptions> = {
  headings: true,
  lists: true,
  tables: true,
  ambiguityMargin: 0.15,
};

/** One candidate interpretation and why it scored what it did. */
export interface Candidate {
  interpretation: string;
  score: number;
  reasons: string[];
}

/** The full record of one decision, for `--explain`. */
export interface Decision {
  nodeId: string;
  question: string;
  candidates: Candidate[];
  chosen: string;
  /** The rule that broke the tie, named so a wrong answer is traceable. */
  decidedBy: string;
  ambiguous: boolean;
}

export interface InferResult {
  decisions: Decision[];
  diagnostics: DiagnosticBag;
  /** Number of nodes whose type changed. */
  changed: number;
  /**
   * The decisions that were too close to call, in document order.
   *
   * Empty on almost every document, and the only place the LLM is permitted to touch a
   * conversion (SPEC §5.1, §6.2). Carries the node itself so a tie-break can be applied
   * without a second traversal, which is why this is not part of the serialisable
   * `Decision` record.
   */
  ambiguous: AmbiguousDecision[];
}

/**
 * One decision the deterministic scorer declined to make confidently.
 *
 * Everything a tie-breaker is allowed to see is here, and it is deliberately the same
 * evidence the rules used plus local context — not the whole document. A tie-breaker that
 * received the document could be tempted to reorganise it, and this one is only ever
 * asked to pick from `candidates`.
 */
export interface AmbiguousDecision {
  nodeId: string;
  question: string;
  candidates: Candidate[];
  /** What the deterministic path chose, and what stands if no tie-breaker answers. */
  chosenByRule: string;
  /** Score gap between the top two candidates. Below `ambiguityMargin` by definition. */
  margin: number;
  text: string;
  /** Resolved levels of the headings above this node, nearest last. */
  precedingHeadings: number[];
  followingText: string;
  /** The live node. Not serialised. */
  node: AnyNode;
  /**
   * The node's children before promotion stripped a whole-node mark, so demoting back to
   * a paragraph restores the bold that was the evidence rather than silently dropping it.
   */
  originalChildren: AnyNode[];
}

/**
 * Chooses between the candidates of one ambiguous decision.
 *
 * Returning `undefined` means "no answer" — the deterministic choice stands. That is the
 * contract that keeps `--no-llm` and a failed LLM call producing the same document.
 *
 * Injected rather than imported: `@markforge/infer` must stay deterministic and
 * dependency-free, and ADR-0009's rule that the LLM cannot reach the conversion path is
 * only real if the packages on that path cannot import it.
 */
export type HeadingTiebreaker = (
  decision: AmbiguousDecision,
) => Promise<TiebreakAnswer | undefined>;

export interface TiebreakAnswer {
  /** Must be one of the decision's candidate interpretations. */
  chosen: string;
  /** Named for the decision log: which model, which prompt version. */
  decidedBy: string;
  /** Recorded into the node's provenance, so a model's touch is machine-checkable. */
  producedBy: { kind: "model"; model: string; promptVersion: string };
}

/**
 * Promotes paragraphs to headings using style evidence.
 *
 * The evidence, in priority order:
 *
 *   1. `outlineLevel` — Word's own answer. A paragraph with outlineLvl 0 *is* a
 *      level-1 heading, whatever it looks like. This is not inference, it is
 *      reading, and it dominates everything below.
 *   2. A style named `heading N` or `Heading N`. Also close to reading.
 *   3. Direct formatting: larger than body text, bold, short, no terminal period.
 *      This is the actual guess, and it only runs when `origin` is
 *      `directFormatting` — the schema's documented signal that the author
 *      formatted by hand rather than using styles.
 *
 * The third case is the reason this package exists. It is also the case most likely
 * to be wrong, which is why it is scored rather than decided by a chain of ifs, and
 * why a close call is reported as ambiguous instead of silently resolved.
 */
export function inferHeadings(
  doc: MarkForgeDocument,
  options: InferOptions = {},
): InferResult {
  const opts = { ...DEFAULT_INFER_OPTIONS, ...options };
  const diagnostics = new DiagnosticBag(INFERRER);
  const decisions: Decision[] = [];
  const ambiguous: AmbiguousDecision[] = [];
  let changed = 0;

  if (!opts.headings) return { decisions, diagnostics, changed, ambiguous };

  const bodySize = bodyTextSize(doc);
  const guesses: Guess[] = [];

  // Heading levels resolved so far, which is the context a tie-break needs: whether a
  // paragraph is a level 3 depends on what came above it.
  const seenLevels: number[] = [];

  visit(doc.body as unknown as AnyNode, (n) => {
    if (n.type === "heading") {
      const existing = typeof n["resolvedLevel"] === "number" ? n["resolvedLevel"] : undefined;
      if (existing !== undefined) seenLevels.push(existing);
      return;
    }
    // Large text in a cell, an item or a quote is large text. The outline runs past them.
    if (NO_OUTLINE.has(n.type)) return SKIP;
    if (n.type !== "paragraph" || typeof n.id !== "string") return;
    const evidence = doc.sidecar[n.id];
    if (!evidence) return;

    const candidates = scoreHeading(n, evidence, bodySize);
    if (candidates.length === 0) return;

    candidates.sort((a, b) => b.score - a.score);
    const best = candidates[0]!;
    const runnerUp = candidates[1];
    const margin = runnerUp ? best.score - runnerUp.score : 1;
    const isAmbiguous = margin < opts.ambiguityMargin;

    if (best.interpretation === "paragraph") return;

    const level = Number.parseInt(best.interpretation.replace("heading", ""), 10);
    if (!Number.isFinite(level)) return;

    const decision: Decision = {
      nodeId: n.id,
      question: "Is this paragraph a heading, and at what level?",
      candidates,
      chosen: best.interpretation,
      decidedBy: best.reasons[0] ?? "score",
      ambiguous: isAmbiguous,
    };
    decisions.push(decision);

    if (isAmbiguous) {
      // Recorded for a possible tie-break *before* the promotion below mutates the node,
      // so `originalChildren` is what the author actually wrote. Restoring it is what
      // makes a demotion back to a paragraph lossless.
      ambiguous.push({
        nodeId: n.id,
        question: "Is this paragraph a heading, and at what level?",
        candidates,
        chosenByRule: best.interpretation,
        margin,
        text: textOf(n),
        precedingHeadings: [...seenLevels],
        followingText: "",
        node: n,
        originalChildren: Array.isArray(n.children) ? [...(n.children as AnyNode[])] : [],
      });
    }

    n.type = "heading";
    n["depth"] = Math.min(6, level);
    n["resolvedLevel"] = level;
    seenLevels.push(level);
    unwrapEvidenceMarks(n);
    changed++;
    if (evidence.outlineLevel === undefined && best.score < 1 && !DECLARED.test(evidence.sourceStyleName ?? evidence.sourceStyleId ?? "")) {
      guesses.push({ node: n, sizePt: evidence.font?.sizePt ?? bodySize, ambiguous: isAmbiguous, decision });
    }
  });

  settleGuessedLevels(doc, guesses);
  for (const { node, ambiguous: close, decision } of guesses) {
    Object.assign(decision, atLevel(decision, Number(node["resolvedLevel"])));
    if (!close) continue;
    // Reported, not hidden: this is the guess most likely to be wrong, and the reader can tell.
    const text = textOf(node);
    diagnostics.degraded(
      DiagnosticCode.INFER_AMBIGUOUS_HEADING,
      "paragraph",
      `"${text.length > 60 ? `${text.slice(0, 57)}...` : text}" was made a level ${String(node["resolvedLevel"])} heading because of how it looks, but it may be ordinary text. ` +
        `To be certain, give it a heading style in Word.`,
      typeof node.id === "string" ? { nodeId: node.id } : {},
    );
  }

  fillFollowingText(doc, ambiguous);

  // A document whose headings skip a level is not an error — it is common, and
  // sample002.docx does exactly this (docs/CORPUS.md §2.3). Reported so a renderer
  // that assumes contiguous levels has been warned.
  reportLevelSkips(doc, diagnostics);

  return { decisions, diagnostics, changed, ambiguous };
}

/** Containers whose large text is not part of the document's outline. */
const NO_OUTLINE = new Set(["listItem", "tableCell", "blockquote", "admonition", "footnoteDefinition", "figure"]);

/** Style names that say the level themselves. */
const DECLARED = /^heading\s*[1-9]$/i;

/** Styles that say what a paragraph is, and it is not a heading however large it is set. */
const NOT_A_HEADING = /^(caption|table caption|image caption|author|date|subtitle|abstract|toc |table of |definition|footnote|endnote|quote|signature|closing|header|footer|page number)/i;

interface Guess {
  node: AnyNode;
  sizePt: number;
  ambiguous: boolean;
  decision: Decision;
}

/**
 * A decision for a heading, naming the level the heading ended up at. The scorer names one from a
 * single paragraph, and the level depends on all of them. The candidates are copied, because a
 * tie-breaker is still going to be asked about the original ones.
 */
function atLevel<T extends { candidates: Candidate[]; chosen: string }>(decision: T, level: number): Pick<T, "candidates" | "chosen"> {
  const { chosen, candidates } = decision;
  if (!chosen.startsWith("heading")) return { chosen, candidates };
  const named = `heading${level}`;
  return { chosen: named, candidates: candidates.map((c) => (c.interpretation === chosen ? { ...c, interpretation: named } : c)) };
}

/**
 * The size most of the text is set in, by characters.
 *
 * Counting paragraphs instead lets a page of short headings outvote the body, and an average
 * is dragged up by one 48pt title. Bold paragraphs are left out while there are any others:
 * they are the ones being judged.
 */
function bodyTextSize(doc: MarkForgeDocument): number {
  const plain = new Map<number, number>();
  const bold = new Map<number, number>();
  visit(doc.body as unknown as AnyNode, (n) => {
    if (n.type !== "paragraph" || typeof n.id !== "string") return;
    const font = doc.sidecar[n.id]?.font;
    if (typeof font?.sizePt !== "number") return;
    const characters = (font.weight ?? 400) >= 600 ? bold : plain;
    characters.set(font.sizePt, (characters.get(font.sizePt) ?? 0) + textOf(n).length);
  });
  // A tie goes to the smaller size: body text is never the larger of the two.
  return [...(plain.size > 0 ? plain : bold)].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0] ?? 11;
}

/**
 * Numbers guessed headings by their order of size, not by how many times larger than the body
 * each one is. A title and one size of section heading are levels 1 and 2 whatever the sizes.
 * Beside headings the document declares, a guess takes the level of the nearest size.
 */
function settleGuessedLevels(doc: MarkForgeDocument, guesses: Guess[]): void {
  if (guesses.length === 0) return;
  const guessed = new Set(guesses.map((g) => g.node));
  const declared: { size: number; level: number }[] = [];
  visit(doc.body as unknown as AnyNode, (n) => {
    if (n.type !== "heading" || guessed.has(n) || typeof n.id !== "string") return;
    const size = doc.sidecar[n.id]?.font?.sizePt;
    if (typeof size === "number") declared.push({ size, level: Number(n["resolvedLevel"]) });
  });

  const sizes: number[] = [];
  for (const size of [...new Set(guesses.map((g) => g.sizePt))].sort((a, b) => b - a)) {
    // Half a point apart is one size with a slip in it.
    if (sizes.length === 0 || sizes[sizes.length - 1]! - size > 0.5) sizes.push(size);
  }
  const deepest = Math.max(0, ...declared.map((d) => d.level));
  for (const { node, sizePt } of guesses) {
    const rank = sizes.findIndex((s) => s - sizePt <= 0.5) + 1;
    const peers = declared.filter((d) => d.size <= sizePt + 0.5).map((d) => d.level);
    const level = declared.length === 0 ? rank : peers.length > 0 ? Math.min(...peers) : deepest + 1;
    node["resolvedLevel"] = level;
    node["depth"] = Math.min(6, level);
  }
}

/**
 * Removes an inline mark that spans a promoted heading entirely.
 *
 * When a paragraph is promoted because it is bold and large, that bold *was the
 * evidence*. Leaving it as an inline mark too renders `## **PROJECT STATUS REPORT**` —
 * the formatting counted twice, and on the way back to DOCX it becomes direct run
 * formatting inside a heading style, which is the defect SPEC §4.2 exists to remove.
 *
 * Only a mark covering the whole heading is removed. Bold on three words inside a
 * heading is genuine emphasis the author added on top, and unwrapping that would be
 * losing information rather than de-duplicating it.
 */
function unwrapEvidenceMarks(heading: AnyNode): void {
  const EVIDENCE_MARKS = new Set(["strong", "emphasis", "smallCaps"]);
  for (;;) {
    const kids = heading.children;
    if (!Array.isArray(kids) || kids.length !== 1) return;
    const only = kids[0]!;
    if (!EVIDENCE_MARKS.has(only.type)) return;
    if (!Array.isArray(only.children)) return;
    heading.children = only.children;
  }
}

function scoreHeading(node: AnyNode, evidence: StyleEvidence, bodySize: number): Candidate[] {
  const out: Candidate[] = [];
  const text = textOf(node);

  // --- 1. outlineLevel: Word's own answer, so this is reading, not inference.
  if (typeof evidence.outlineLevel === "number" && evidence.outlineLevel <= 8) {
    out.push({
      interpretation: `heading${evidence.outlineLevel + 1}`,
      score: 1,
      reasons: [`outlineLevel ${evidence.outlineLevel} declares this a heading`],
    });
    return out;
  }

  // --- 2. A style whose name is "heading N".
  const styleName = evidence.sourceStyleName ?? "";
  const named = /^heading\s*([1-9])$/i.exec(styleName.trim());
  if (named) {
    out.push({
      interpretation: `heading${named[1]}`,
      score: 0.95,
      reasons: [`style name "${styleName}" declares a heading level`],
    });
    return out;
  }

  // --- 2b. A style *id* of "HeadingN" whose definition is missing from styles.xml.
  //
  // Found by the Mammoth differential test (ADR-0005, docs/MAMMOTH-DIFF.md): on
  // `messy-inconsistent-cascade.docx` Mammoth recovers an `<h4>` where we produced a
  // paragraph. The document references `w:pStyle w:val="Heading4"` and never defines it,
  // so there is no style *name* to match on and no inherited `outlineLevel` — but the id
  // itself states the author's intent, and dropping it loses a heading that Word would
  // also render unstyled yet every human reader would call a heading.
  //
  // Scored below the resolved-name case rather than equal to it. An id is a weaker
  // witness than a definition: it could be a coincidental name, and nothing corroborates
  // the level. That gap is what makes this a candidate the tie-breaker can revisit rather
  // than a fact, which is the right status for a recovery from missing data.
  const styleId = evidence.sourceStyleId ?? "";
  const byId = /^heading\s*([1-9])$/i.exec(styleId.trim());
  if (byId) {
    out.push({
      interpretation: `heading${byId[1]}`,
      score: 0.8,
      reasons: [
        `style id "${styleId}" names a heading level, though styles.xml does not define it`,
      ],
    });
    return out;
  }

  // --- 3. Direct formatting. Only when the schema says the author formatted by
  // hand: `origin === "directFormatting"` is the documented signal that inference
  // is needed, and running this branch on styled text would second-guess the author.
  if (evidence.origin !== "directFormatting") return out;
  if (NOT_A_HEADING.test(styleName)) return out;
  // A price or a figure set large is a call-out, and a dozen plain words are a lead-in.
  if (!/\p{L}/u.test(text)) return out;
  if ((evidence.font?.weight ?? 400) < 600 && text.split(/\s+/).length > 12) return out;

  const size = evidence.font?.sizePt;
  const weight = evidence.font?.weight ?? 400;
  const reasons: string[] = [];
  let score = 0;

  if (typeof size === "number" && size > bodySize) {
    // Ratio, not absolute difference: 2pt above body text means something different
    // in a 9pt document than in a 20pt one.
    const ratio = size / bodySize;
    const contribution = Math.min(0.5, (ratio - 1) * 1.5);
    score += contribution;
    reasons.push(`font ${size}pt is ${ratio.toFixed(2)}x body text (${bodySize}pt)`);
  }
  if (weight >= 600) {
    score += 0.2;
    reasons.push("bold");
  }
  if (evidence.font?.allCaps || evidence.font?.smallCaps) {
    score += 0.1;
    reasons.push("all caps or small caps");
  }
  if (text.length > 0 && text.length <= 80) {
    score += 0.1;
    reasons.push(`short (${text.length} chars)`);
  }
  if (!/[.!?;:,]\s*$/.test(text)) {
    score += 0.1;
    reasons.push("no terminal punctuation");
  }
  if (evidence.paragraph?.keepWithNext) {
    // "Keep with next" is what headings are for. Weak evidence alone, but it rarely
    // appears on body paragraphs.
    score += 0.15;
    reasons.push("keepWithNext set");
  }
  if (text.length > 200) {
    score -= 0.4;
    reasons.push(`long (${text.length} chars), unlikely to be a heading`);
  }

  const paragraphScore = 1 - score;
  out.push({ interpretation: "paragraph", score: paragraphScore, reasons: ["default interpretation"] });

  if (score > 0.5) {
    // Level from size: the bigger relative to body text, the higher the level.
    // Coarse on purpose — finer buckets would imply a precision the evidence does
    // not support.
    const ratio = typeof size === "number" ? size / bodySize : 1;
    const level = ratio >= 1.6 ? 1 : ratio >= 1.35 ? 2 : ratio >= 1.15 ? 3 : 4;
    out.push({ interpretation: `heading${level}`, score, reasons });
  }

  return out;
}

/**
 * Fills in the text of the block after each ambiguous node.
 *
 * A heading introduces what follows it, so the following block is the single most useful
 * piece of context for "is this a label or a sentence?". Done in a second pass because
 * during the first one the following node has not been visited yet.
 */
function fillFollowingText(doc: MarkForgeDocument, ambiguous: AmbiguousDecision[]): void {
  if (ambiguous.length === 0) return;
  const byNode = new Map<AnyNode, AmbiguousDecision>();
  for (const decision of ambiguous) byNode.set(decision.node, decision);

  const walk = (parent: AnyNode): void => {
    const kids = parent.children;
    if (!Array.isArray(kids)) return;
    for (const [index, child] of (kids as AnyNode[]).entries()) {
      const decision = byNode.get(child);
      if (decision) {
        const next = kids[index + 1] as AnyNode | undefined;
        // Capped: a tie-break needs the shape of what follows, not all of it, and a
        // whole chapter in the prompt is tokens spent to make the answer worse.
        decision.followingText = next ? textOf(next).slice(0, 300) : "";
      }
      walk(child);
    }
  };
  walk(doc.body as unknown as AnyNode);
}

/**
 * Applies a tie-breaker to the decisions the rules declined to make.
 *
 * The only path by which anything outside this package can change a conversion, and it
 * is narrow on purpose:
 *
 *   - Only nodes already marked ambiguous are offered.
 *   - The answer must be one of that node's own candidates; anything else is refused
 *     here as well as being rejected by the schema at the call site.
 *   - A tie-breaker that returns `undefined`, throws, or answers off-menu leaves the
 *     deterministic outcome exactly as it was. `--no-llm` and a failed call produce the
 *     same document, which is what makes the LLM layer optional rather than load-bearing.
 *   - Every applied answer is recorded twice: as a `Decision` for `--explain`, and in the
 *     node's provenance as `producedBy: {kind: "model", …}`.
 */
export async function resolveAmbiguities(
  doc: MarkForgeDocument,
  ambiguous: AmbiguousDecision[],
  tiebreak: HeadingTiebreaker,
): Promise<{ decisions: Decision[]; diagnostics: DiagnosticBag; applied: number; changed: number }> {
  const diagnostics = new DiagnosticBag(INFERRER);
  const decisions: Decision[] = [];
  let applied = 0;
  let changed = 0;
  const addresses = headingAddresses(doc);

  for (const decision of ambiguous) {
    let answer: TiebreakAnswer | undefined;
    try {
      answer = await tiebreak(decision);
    // degradation: caller-diagnoses — @markforge/cli emits MF-LLM-0001 per failure. This layer cannot tell budget from transport from schema; the caller can. That promise was NOT kept until 2026-08-01, which is why check-degradation.mjs exists
    } catch (error) {
      // The caller diagnoses the failure with its own vocabulary (it knows whether this
      // was a budget, transport, or schema problem). Here it is simply "no answer".
      void error;
      answer = undefined;
    }
    if (!answer) continue;

    const legal = decision.candidates.some((c) => c.interpretation === answer.chosen);
    if (!legal) {
      diagnostics.degraded(
        DiagnosticCode.LLM_CALL_FAILED,
        "heading",
        `A tie-breaker answered "${answer.chosen}", which is not among this node's ` +
          `candidates (${decision.candidates.map((c) => c.interpretation).join(", ")}). ` +
          `Refused: the deterministic choice "${decision.chosenByRule}" stands. SPEC §5.1 ` +
          `allows a model to choose among candidates and never to invent one.`,
        { nodeId: decision.nodeId },
      );
      continue;
    }

    applied++;
    const applies = applyChoice(decision, answer.chosen);
    decisions.push({
      nodeId: decision.nodeId,
      question: decision.question,
      ...atLevel({ candidates: decision.candidates, chosen: answer.chosen }, Number(decision.node["resolvedLevel"])),
      decidedBy: answer.decidedBy,
      ambiguous: true,
    });

    const words = decision.text.length > 60 ? `${decision.text.slice(0, 57)}...` : decision.text;
    if (applies) {
      changed++;
      const [now, before] = answer.chosen === "paragraph" ? ["ordinary text", "a heading"] : ["a heading", "ordinary text"];
      diagnostics.info(
        DiagnosticCode.LLM_TIEBREAK_APPLIED,
        `"${words}" is now ${now}, decided by ${answer.decidedBy} Without a model it is ${before}.`,
        { nodeId: decision.nodeId },
      );
    } else {
      diagnostics.info(
        DiagnosticCode.LLM_TIEBREAK_APPLIED,
        `"${words}" stays as it was, confirmed by ${answer.decidedBy}`,
        { nodeId: decision.nodeId },
      );
    }

    // Provenance records the model even when it agreed, because "did a model influence
    // this node?" and "did the output change?" are different questions and only the first
    // one is answerable from the document (SPEC §2.5).
    const existing = doc.provenance[decision.nodeId];
    if (existing) doc.provenance[decision.nodeId] = { ...existing, producedBy: answer.producedBy };
  }

  if (changed > 0) followHeadings(doc, addresses);
  return { decisions, diagnostics, applied, changed };
}

/** Rewrites the node to match the chosen interpretation. */
function applyChoice(decision: AmbiguousDecision, chosen: string): boolean {
  const node = decision.node;
  if (chosen === "paragraph") {
    if (node.type === "paragraph") return false;
    node.type = "paragraph";
    delete node["depth"];
    delete node["resolvedLevel"];
    // The bold that was the promotion's evidence was unwrapped on the way in. Demoting
    // without restoring it would silently drop formatting the author wrote, which is a
    // worse outcome than the wrong heading level.
    node.children = decision.originalChildren;
    return true;
  }
  // The question is whether it is a heading. Its level follows from the sizes of all of them, so
  // a level named here, for this one alone, would put it out of step with its neighbours.
  if (node.type === "heading") return false;
  const level = Number.parseInt(chosen.replace("heading", ""), 10);
  if (!Number.isFinite(level)) return false;
  node.type = "heading";
  node["depth"] = Math.min(6, level);
  node["resolvedLevel"] = level;
  return true;
}

function reportLevelSkips(doc: MarkForgeDocument, diagnostics: DiagnosticBag): void {
  let previous = 0;
  visit(doc.body as unknown as AnyNode, (n) => {
    if (n.type !== "heading") return;
    const level = typeof n["resolvedLevel"] === "number" ? n["resolvedLevel"] : 1;
    if (previous > 0 && level > previous + 1) {
      diagnostics.info(
        DiagnosticCode.INFER_HEADING_LEVEL_SKIP,
        `A heading goes from level ${previous} straight to level ${level}. It was kept as it is in the document.`,
        ...(typeof n.id === "string" ? [{ nodeId: n.id }] : []),
      );
    }
    previous = level;
  });
}

function textOf(node: AnyNode): string {
  let out = "";
  const walk = (n: AnyNode): void => {
    if (n.type === "text" && typeof n["value"] === "string") out += n["value"];
    if (Array.isArray(n.children)) for (const c of n.children) walk(c as AnyNode);
  };
  walk(node);
  return out.trim();
}

/**
 * Every inference pass, in the order they must run.
 *
 * Headings first, because a large bold "1. Introduction" is a heading and not the start of a
 * list. Links last, because what a link inside the document can point at is a heading.
 */
export function inferAll(doc: MarkForgeDocument, options: InferOptions = {}): InferResult {
  const opts = { ...DEFAULT_INFER_OPTIONS, ...options };
  const addresses = headingAddresses(doc);
  const result = inferHeadings(doc, options);
  let structural = 0;
  if (opts.lists) structural += inferTypedLists(doc, result.diagnostics).changed;
  structural += inferCaptionsAndDefinitions(doc).changed;
  if (opts.tables) structural += inferTableHeaders(doc).changed;
  structural += resolveCrossReferences(doc, result.diagnostics).changed;
  structural += followHeadings(doc, addresses).changed;
  if (structural > 0) {
    // A reference that became plain words now sits beside other words.
    normalize(doc.body as unknown as AnyNode, doc.sidecar);
    renumber(doc, result);
  }
  return { ...result, changed: result.changed + structural };
}

/**
 * Gives new nodes ids and moves the side tables to the ids that changed.
 *
 * An id is a digest of the content below it, so wrapping two paragraphs in a list changes the
 * id of everything above. The tables are keyed by id and have to follow.
 */
function renumber(doc: MarkForgeDocument, result: InferResult): void {
  const root = doc.body as unknown as AnyNode;
  const before = new Map<AnyNode, string>();
  visit(root, (n) => {
    if (typeof n.id === "string") before.set(n, n.id);
  });
  assignIds(root);

  const moved = new Map<string, string>();
  const sidecar: MarkForgeDocument["sidecar"] = {};
  const provenance = { ...doc.provenance };
  for (const [node, old] of before) {
    moved.set(old, node.id!);
    if (doc.sidecar[old]) sidecar[node.id!] = doc.sidecar[old];
    if (node.id !== old) delete provenance[old];
  }
  for (const [node, old] of before) if (doc.provenance[old]) provenance[node.id!] = doc.provenance[old];
  // A node made here comes from where its first described descendant came from.
  visit(root, (n) => {
    if (provenance[n.id!]) return;
    let source: MarkForgeDocument["provenance"][string] | undefined;
    visit(n, (d) => {
      source = provenance[d.id!];
      return source ? STOP : undefined;
    });
    const any = source ?? Object.values(doc.provenance)[0];
    if (any) provenance[n.id!] = { ...any, producedBy: INFERRER };
  });
  doc.sidecar = sidecar;
  doc.provenance = provenance;
  if (typeof root.id === "string") doc.id = root.id;
  if (typeof root["contentHash"] === "string") doc.contentHash = root["contentHash"];

  for (const d of result.decisions) d.nodeId = moved.get(d.nodeId) ?? d.nodeId;
  for (const d of result.ambiguous) d.nodeId = moved.get(d.nodeId) ?? d.nodeId;
  for (const d of result.diagnostics.all()) if (d.nodeId !== undefined) d.nodeId = moved.get(d.nodeId) ?? d.nodeId;
}

/** Formats decisions for `convert --explain` (SPEC §8). */
export function explainDecisions(decisions: Decision[]): string {
  if (decisions.length === 0) return "No inference decisions were made.\n";
  const lines: string[] = [];
  for (const d of decisions) {
    lines.push(`${d.nodeId}  ${d.question}`);
    for (const c of d.candidates) {
      const marker = c.interpretation === d.chosen ? "->" : "  ";
      lines.push(`  ${marker} ${c.interpretation.padEnd(12)} ${c.score.toFixed(3)}  ${c.reasons.join("; ")}`);
    }
    lines.push(`     decided by: ${d.decidedBy}${d.ambiguous ? "  [AMBIGUOUS]" : ""}`);
    lines.push("");
  }
  return lines.join("\n");
}

export { inferCaptionsAndDefinitions, inferTableHeaders, inferTypedLists, resolveCrossReferences } from "./structure.js";
