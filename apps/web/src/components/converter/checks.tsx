"use client";

import { useState } from "react";
import { CaretDown, Check as Tick, CircleNotch } from "@phosphor-icons/react";
import { Button, pillClass } from "@/components/ui/button";
import { Popover } from "@/components/ui/popover";
import type { Check } from "@/lib/checks";
import type { Finding } from "@/lib/engine-protocol";
import type { Settings } from "@/lib/formats";
import { cn } from "@/lib/cn";

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** How it went, in a few words, and on a click what to look at and what can be done about it. */
export function Checks({
  isWorking,
  progress,
  textProblem,
  checks,
  remarks,
  onFix,
  onReport,
  onShowText,
  side = "center",
  className,
}: {
  isWorking: boolean;
  progress: string | null;
  /** Said here, and noted where the text is until the person has decided. */
  textProblem: { short: string; help: string; isNoted: boolean } | null;
  checks: readonly Check[];
  remarks: readonly Finding[];
  onFix: (apply: (s: Settings) => Settings) => void;
  onReport: () => void;
  /** Where only one side fits, the way to the note beside the text. */
  onShowText: () => void;
  side?: "center" | "left";
  className?: string;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const total = checks.reduce((n, c) => n + c.finding.count, 0);
  const isFine = total === 0 && textProblem === null;
  const said = isWorking ? (progress ?? "Working") : (textProblem?.short ?? (total > 0 ? count(total, "thing to check", "things to check") : "No problems found"));

  return (
    <div className={cn("relative", className)}>
      <button
        type="button"
        aria-expanded={isOpen}
        // What is announced as it changes does not count as the name of the button around it.
        aria-label={said}
        onClick={() => setIsOpen((o) => !o)}
        className={cn(pillClass, "transition-colors max-md:min-h-11", isWorking ? "text-muted" : isFine ? "text-good" : "text-warn")}
      >
        {isWorking ? <CircleNotch size={16} weight="bold" className="animate-spin" /> : isFine ? <Tick size={16} weight="bold" /> : null}
        <span role="status">
          {said}
        </span>
      </button>

      {isOpen ? (
        <Popover
          label="What to check"
          onClose={() => setIsOpen(false)}
          className={cn(
            "absolute top-12 flex max-h-[min(560px,70dvh)] w-[min(430px,calc(100vw-24px))] flex-col overflow-y-auto p-6 max-md:left-0 max-md:translate-x-0",
            side === "center" ? "left-1/2 -translate-x-1/2" : "left-0",
          )}
        >
          {textProblem ? (
            <div className={cn(checks.length > 0 && "mb-5")}>
              <p>{textProblem.help}</p>
              {textProblem.isNoted ? (
                <Button look="soft" className="mt-2.5 lg:hidden" onClick={() => { setIsOpen(false); onShowText(); }}>Show my text</Button>
              ) : null}
            </div>
          ) : checks.length === 0 ? (
            <p>Everything we checked came across. It is still worth a look before you send it on.</p>
          ) : null}
          <ul className="grid gap-5">
            {checks.map(({ finding, text, fix }) => (
              <li key={`${finding.code} ${finding.message}`}>
                <p>{text}</p>
                {finding.places.length > 0 ? (
                  <p className="mt-1 text-[15px] text-muted">
                    {finding.places.join(", ")}
                    {finding.count > finding.places.length ? ` and ${finding.count - finding.places.length} more` : ""}
                  </p>
                ) : null}
                {fix ? (
                  <Button
                    look="soft"
                    className="mt-2.5"
                    onClick={() => {
                      setIsOpen(false);
                      onFix(fix.apply);
                    }}
                  >
                    {fix.label}
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
          {remarks.length > 0 ? (
            <details className="group mt-4">
              <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 font-semibold">
                {count(remarks.length, "small thing we did", "small things we did")}
                <CaretDown size={14} weight="bold" className="transition-transform group-open:rotate-180" />
              </summary>
              <ul className="grid gap-2.5 pt-1 text-[15px] text-muted">
                {remarks.map((r) => (
                  <li key={`${r.code} ${r.message}`}>{r.message}</li>
                ))}
              </ul>
            </details>
          ) : null}
          <Button
            className="-mx-2 mt-3 self-start px-4 text-muted"
            onClick={() => {
              setIsOpen(false);
              onReport();
            }}
          >
            Something else is wrong
          </Button>
        </Popover>
      ) : null}
    </div>
  );
}
