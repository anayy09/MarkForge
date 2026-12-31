import type { RuleSection } from "@markforge/browser";

/** In the order of the file, and under the headings it has there (`targets/agents-md.json`). */
export const SECTIONS: readonly { id: RuleSection; title: string }[] = [
  { id: "commands", title: "Commands" },
  { id: "layout", title: "Layout" },
  { id: "rules", title: "Rules" },
  { id: "testing", title: "Testing" },
  { id: "style", title: "Code style" },
  { id: "environment", title: "Environment" },
  { id: "pullRequests", title: "Pull requests" },
  { id: "readFirst", title: "Read first" },
];
