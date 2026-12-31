"use client";

import { Check } from "@phosphor-icons/react";
import type { Rule } from "@markforge/browser";
import { RuleText } from "@/components/agents/rule-text";
import { SECTIONS } from "@/components/agents/sections";
import { Button } from "@/components/ui/button";
import type { Step } from "@/lib/use-agent-project";
import { cn } from "@/lib/cn";

const STEPS: readonly { id: Step; title: string }[] = [
  { id: "settings", title: "Reading your settings" },
  { id: "reading", title: "Reading your documents" },
  { id: "missed", title: "Looking for what was missed" },
  { id: "checking", title: "Checking every line" },
];

/** How far it is, and what is known already. The lines appear as they are found. */
export function Working({ step, rules, onStop }: { step: Step; rules: readonly Rule[]; onStop: () => void }) {
  const at = STEPS.findIndex((s) => s.id === step);
  return (
    <main id="main" className="mx-auto grid min-h-0 w-full max-w-[1180px] flex-1 content-start gap-10 overflow-y-auto px-5 pt-6 lg:grid-cols-[360px_1fr] lg:gap-14 lg:pt-12">
      <div>
        <h1 className="headline text-[34px]">Finding your rules</h1>
        <p className="mt-1.5 text-muted">This takes one to three minutes.</p>
        <ol className="mt-7 grid gap-5">
          {STEPS.map((s, i) => (
            <li key={s.id} aria-current={i === at ? "step" : undefined} className={cn("flex items-center gap-4 transition-opacity", i > at && "opacity-55")}>
              {i < at ? (
                <span className="grid h-6 w-6 place-items-center rounded-full bg-good text-sheet"><Check size={14} weight="bold" /></span>
              ) : (
                <span aria-hidden className={cn("h-6 w-6 rounded-full border-[3px] border-track", i === at && "animate-spin border-t-fill motion-reduce:animate-pulse")} />
              )}
              <span className="text-[17px] font-bold">{s.title}</span>
            </li>
          ))}
        </ol>
        <p role="status" className="sr-only">{STEPS[at]?.title}. {rules.length} lines so far.</p>
        <Button className="mt-8 bg-sheet shadow-raised" onClick={onStop}>Stop</Button>
      </div>
      <section aria-label="Found so far" className="min-h-[320px] overflow-hidden rounded-[28px] bg-sheet px-6 pb-8 pt-5 shadow-raised max-h-[calc(100dvh-190px)]">
        {SECTIONS.map(({ id, title }) => {
          const mine = rules.filter((r) => r.section === id);
          return mine.length > 0 ? (
            <div key={id} className="mb-5">
              <h2 className="text-[18px] font-extrabold">{title}</h2>
              <ul>{mine.map((r) => <li key={r.id} className="rise py-1.5"><RuleText text={r.text} /></li>)}</ul>
            </div>
          ) : null;
        })}
        <div aria-hidden className="grid animate-pulse gap-4 pt-1">{["w-3/4", "w-3/5", "w-2/3"].map((w) => <span key={w} className={cn("h-5 rounded-full bg-track", w)} />)}</div>
      </section>
    </main>
  );
}
