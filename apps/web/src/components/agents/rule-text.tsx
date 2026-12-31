import { Fragment } from "react";
import type { Doubt, Rule } from "@markforge/browser";
import { cn } from "@/lib/cn";

/** A line with its commands and paths set apart. */
export const RuleText = ({ text, className = "bg-track" }: { text: string; className?: string }) =>
  text.split("`").map((part, i) =>
    i % 2 === 1 ? <code key={i} className={cn("break-words rounded-[7px] px-1.5 py-0.5 font-mono text-[0.88em]", className)}>{part}</code> : <Fragment key={i}>{part}</Fragment>,
  );

const LEAD: Record<Doubt["kind"], (why: string) => string> = {
  risky: (why) => `It ${why}`,
  hidden: (why) => `It ${why}`,
  conflict: (why) => (/^(?:says|does not|came)/.test(why) ? `It ${why}` : why),
  unsaid: (why) => `The second model did not find this in your files: ${why}`,
  meaning: (why) => `The second model has a doubt: ${why}`,
};

export const doubtText = (d: Doubt): string => {
  const said = LEAD[d.kind](d.why.replace(/\.$/, ""));
  // A file keeps its name as it is.
  return /^\S*\.\w/.test(said) ? said : `${said.charAt(0).toUpperCase()}${said.slice(1)}`;
};

const OFFICE = /\.(?:docx|pdf|pptx|xlsx|html?)$/i;
/** Lines mean something in a text file only. */
export const placeOf = (rule: Rule): string => {
  const s = rule.sources[0];
  return s ? `${s.path.split("/").pop()}${OFFICE.test(s.path) ? "" : `, line ${s.line}`}` : "Written by you";
};
export const hasLines = (path: string): boolean => !OFFICE.test(path);
