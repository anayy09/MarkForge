"use client";

import { useEffect, useState } from "react";
import { CaretDown, CheckCircle, Info, Warning, WarningOctagon } from "@phosphor-icons/react";
import { Chip } from "@/components/ui/primitives";
import { isChange, optionFor } from "@/lib/findings";
import type { Finding } from "@/lib/engine-protocol";
import { FORMATS, type OutputFormat } from "@/lib/formats";
import type { Conversion, Status } from "@/lib/use-conversion";
import { cn } from "@/lib/cn";

/**
 * What happened to the document, in words: what was converted, what changed, and where.
 *
 * One line while there is little to say. It opens by itself only for an error, because a list
 * that opens on every conversion teaches people to close it unread.
 */
export function SummaryRail({
  result,
  status,
  onReport,
}: {
  result: Conversion | null;
  status: Status;
  onReport: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [answered, setAnswered] = useState(false);

  // Keyed on the result, so a list the user closed opens again only for a new conversion.
  useEffect(() => {
    if (result?.findings.some((f) => f.severity === "error")) setOpen(true);
  }, [result]);
  // A new kind of result is a new question. Each keystroke is not.
  const kind = result ? `${result.from} ${result.to}` : "";
  useEffect(() => setAnswered(false), [kind]);

  if (!result) return null;

  const changes = result.findings.filter(isChange);
  const notes = result.findings.filter((f) => !isChange(f));
  const changed = changes.reduce((n, f) => n + f.count, 0);
  const outcome = changed === 0 ? "Nothing was lost." : `${changed} thing${changed === 1 ? "" : "s"} changed.`;

  return (
    <section aria-label="What happened to your document" className="rule-t flex min-h-0 flex-col bg-surface">
      <p role="status" className="sr-only">
        {status.kind === "converting" ? "Converting" : `Converted. ${outcome}`}
      </p>
      <div className="flex min-h-10 shrink-0 flex-wrap items-center gap-x-3 gap-y-1 px-3 py-1.5">
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          className="flex min-w-0 flex-1 basis-64 items-center gap-2.5 rounded-chip py-1 text-left"
        >
          <CaretDown
            size={12}
            className={cn("shrink-0 text-ink-faint transition-transform", !open && "-rotate-90")}
          />
          <span className="text-[12px] leading-snug text-ink">
            {status.kind === "converting" ? (
              "Converting"
            ) : changed === 0 ? (
              `Converted. ${outcome}`
            ) : (
              <>
                Converted. <span className="text-accent">{outcome}</span> See what
              </>
            )}
          </span>
        </button>

        <div className="flex items-center gap-1 text-[12px] text-ink-muted">
          {answered ? (
            <span role="status">Thank you.</span>
          ) : (
            <>
              <span className="mr-1">Was this right?</span>
              <Small onClick={() => setAnswered(true)}>Yes</Small>
              <Small
                onClick={() => {
                  setAnswered(true);
                  onReport();
                }}
              >
                No
              </Small>
            </>
          )}
          <span aria-hidden className="mx-1 h-4 w-px bg-rule" />
          <Small onClick={onReport}>Report a problem</Small>
        </div>
      </div>

      {open ? (
        <div className="rule-t min-h-0 flex-1 overflow-y-auto px-4 py-3">
          <p className="text-[12px] leading-relaxed text-ink-muted">
            {FORMATS[result.from].label} to {FORMATS[result.to].label}
            {result.counts.length > 0
              ? `: ${result.counts.map((c) => `${c.count.toLocaleString("en-US")} ${c.label}`).join(", ")}.`
              : "."}
          </p>
          {changes.length === 0 ? (
            <p className="mt-3 flex items-center gap-2 text-[13px] text-ink">
              <CheckCircle size={16} className="shrink-0 text-ink-faint" />
              Everything in your document is in the result.
            </p>
          ) : (
            <ul className="mt-2">
              {changes.map((f) => (
                <Row key={`${f.code} ${f.message}`} finding={f} to={result.to} />
              ))}
            </ul>
          )}
          {notes.length > 0 ? (
            <details className="mt-3">
              <summary className="cursor-pointer text-[12px] text-ink-muted hover:text-ink">
                {notes.length} note{notes.length === 1 ? "" : "s"} about how it was done
              </summary>
              <ul className="mt-1">
                {notes.map((f) => (
                  <Row key={`${f.code} ${f.message}`} finding={f} to={result.to} />
                ))}
              </ul>
            </details>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

function Small({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="rounded-chip px-2 py-1 text-ink transition-colors hover:bg-sunken"
    >
      {children}
    </button>
  );
}

const ICON = { error: WarningOctagon, warning: Warning, info: Info } as const;
const TONE = { error: "text-danger", warning: "text-accent", info: "text-ink-faint" } as const;

function Row({ finding: f, to }: { finding: Finding; to: OutputFormat }) {
  const option = optionFor(f, to);
  const Icon = ICON[f.severity];
  return (
    <li className="grid grid-cols-[16px_1fr] gap-x-2.5 py-1.5">
      <Icon size={14} className={cn("mt-0.5", TONE[f.severity])} aria-hidden />
      <div className="min-w-0">
        <p className="text-[12px] leading-relaxed text-ink">
          {f.message} {option} {f.count > 1 ? <Chip tone="neutral">{f.count} times</Chip> : null}
        </p>
        <p className="mt-0.5 break-words text-[11px] text-ink-faint">
          {f.places.length > 0 ? `${f.places.join(", ")}${f.count > f.places.length ? " and more" : ""}. ` : ""}
          <span className="font-mono">{f.code}</span>
        </p>
      </div>
    </li>
  );
}
