/**
 * What the agent files feature works with: the files of a project, and the rules found in them.
 *
 * A rule is one line for an AI coding agent. It always carries the exact words that prove it, so
 * that code can check them, and a person can decide with the source in view.
 */
import { sha256Hex } from "@markforge/ir";

export const RULE_SECTIONS = ["commands", "layout", "rules", "testing", "style", "environment", "pullRequests", "readFirst"] as const;
export type RuleSection = (typeof RULE_SECTIONS)[number];

export interface ProjectFile {
  /** From the top of the project, with forward slashes. */
  path: string;
  /** Text, or for a Word or PDF document its Markdown. */
  text: string;
  kind: "document" | "settings";
  /** Characters of it that are worth a model's time. */
  limit: number;
}

export interface RuleSource {
  path: string;
  /** Counted from 1. */
  line: number;
  quote: string;
}

/** Why a person should look before this line is used. */
export interface Doubt {
  /** `meaning`: said more strongly or widely than in the file. `unsaid`: the file does not say it at all. */
  kind: "risky" | "hidden" | "meaning" | "unsaid" | "conflict";
  why: string;
}

export interface Rule {
  id: string;
  section: RuleSection;
  text: string;
  /** The first is the best proof. A rule a person wrote has none. */
  sources: RuleSource[];
  from: "settings" | "model" | "person";
  /** For a command: whether the project's own checks run it. */
  runsInCi?: boolean;
  doubts: Doubt[];
  /** The part of a large project it is for. Absent for the whole project. */
  folder?: string;
  /** Whether an agent would likely go wrong without it, by the second reader. */
  isKey?: boolean;
}

export const ruleId = (section: RuleSection, text: string): string => `r_${sha256Hex(`${section}\n${plain(text)}`).slice(0, 16)}`;

/** Text without the marks that differ between a document and a quote from it. */
export const plain = (s: string): string =>
  s
    .replace(/[\u201c\u201d]/g, '"').replace(/[\u2018\u2019]/g, "'").replace(/[\u2010-\u2015]/g, "-").replace(/\u2265/g, ">=").replace(/\u2026/g, "...")
    .replace(/\]\([^)]*\)/g, "]")
    .replace(/^\s*\d+[.)]\s+/, "")
    .replace(/[`*_\[\]#|\\"']/g, "")
    // List and quote marks, also where lines were joined into one.
    .replace(/(?:^|\s)[-+>](?=\s)/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

/** What stands between backticks: commands, paths and names. */
export const spansOf = (text: string): string[] => [...text.matchAll(/`([^`]+)`/g)].map((m) => m[1]!.trim());
