import type { Finding } from "@/lib/engine-protocol";
import { isChange } from "@/lib/findings";
import type { OutputFormat, Settings } from "@/lib/formats";

/** Something to look at in a result, with what can be done about it on this page. */
export interface Check {
  finding: Finding;
  /** What to say, in the words of this page. */
  text: string;
  fix?: { label: string; apply: (s: Settings) => Settings };
}

const TABLE_AS_HTML = "MF-RENDER-0007";
const TABLE_SPLIT = "MF-RENDER-0006";
const COMMENTS_LEFT_OUT = "MF-DOCX-0083";
/** Nothing went wrong with either, and still most people would want to know. */
const WORTH_KNOWING = new Set([TABLE_AS_HTML, "MF-OFFICE-0001"]);

/** The engine's sentences serve four surfaces. Where this page can offer a choice, it says it shorter. */
const TEXT: Record<string, string> = {
  [TABLE_AS_HTML]: "A table has merged cells. Markdown has none, so it was saved as HTML. It looks right on GitHub and in most wikis.",
  [TABLE_SPLIT]: "The merged cells of a table were split. The places they had covered are empty now.",
  [COMMENTS_LEFT_OUT]: "The comments in your Word file were left out.",
};

/** A browser has no other font to fall back on, so here it is certain. */
const NO_LETTER = /^(?:The character (.+?) is|\d+ characters, such as (.+?), are) not in the fonts MarkForge puts in a PDF/;

function textFor(f: Finding): string {
  const letters = NO_LETTER.exec(f.message);
  if (letters) return `Some characters, such as ${letters[1] ?? letters[2]}, show as empty boxes in this PDF. A Word file shows them.`;
  return TEXT[f.code] ?? f.message;
}

const withMarkdown = (s: Settings, patch: Partial<Settings["markdown"]>): Settings => ({
  ...s,
  markdown: { ...s.markdown, ...patch },
});

function fixFor(f: Finding, to: OutputFormat): Check["fix"] {
  if (to === "md" && f.code === TABLE_AS_HTML) {
    return { label: "Split the cells", apply: (s) => withMarkdown(s, { tables: "gfm" }) };
  }
  if (to === "md" && f.code === TABLE_SPLIT) {
    return { label: "Keep them merged", apply: (s) => withMarkdown(s, { tables: "auto" }) };
  }
  if (to === "md" && f.code === COMMENTS_LEFT_OUT) {
    return { label: "Include comments", apply: (s) => withMarkdown(s, { comments: true }) };
  }
  if (/tracked changes/i.test(f.message)) {
    if (to === "md") return { label: "Show changes", apply: (s) => withMarkdown(s, { revisionMode: "showAll" }) };
    if (to === "docx") {
      return { label: "Show changes", apply: (s) => ({ ...s, docx: { ...s.docx, revisionMode: "showAll" } }) };
    }
  }
  return undefined;
}

/** What to check, and the remarks that need nothing. */
export function checksOf(findings: readonly Finding[], to: OutputFormat): { checks: Check[]; remarks: Finding[] } {
  const checks: Check[] = [];
  const remarks: Finding[] = [];
  for (const finding of findings) {
    if (!isChange(finding) && !WORTH_KNOWING.has(finding.code)) {
      remarks.push(finding);
      continue;
    }
    const fix = fixFor(finding, to);
    checks.push({ finding, text: textFor(finding), ...(fix ? { fix } : {}) });
  }
  return { checks, remarks };
}
