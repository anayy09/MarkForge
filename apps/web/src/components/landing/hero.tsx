"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { ArrowRight } from "@phosphor-icons/react";
import { motion, useReducedMotion } from "motion/react";
import { PreviewFrame, useThemeName } from "@/components/ui/preview-frame";
import { engine, isAbort } from "@/lib/engine";
import { FORMATS } from "@/lib/formats";
import { handOff } from "@/lib/handoff";
import { wordFrame } from "@/lib/preview";
import { usePageDrop } from "@/lib/use-page-drop";
import { cn } from "@/lib/cn";

/** A little of everything that usually goes wrong: bold in a sentence, a table, a quote, a list. */
const SEED = `# Project update

The new site goes live on **Monday**. Two things are still open:

1. Sign off the budget
2. Tell the support team

| Task    | Owner | Hours |
| ------- | ----- | ----: |
| Content | Priya |    12 |
| Testing | Tom   |     8 |

> No changes after Friday, please.
`;

type Target = "docx" | "html";

const EASE = [0.16, 1, 0.3, 1] as const;

/**
 * The hero, and a panel that is the product rather than a picture of it: type on the left, and
 * the right side is redrawn from the finished Word file.
 *
 * The engine is about a megabyte, so it loads when the browser is idle. The panel shows its
 * example text at once.
 */
export function Hero() {
  const [source, setSource] = useState(SEED);
  const [target, setTarget] = useState<Target>("docx");
  const [frame, setFrame] = useState<{ srcdoc: string; width: number } | null>(null);
  const [text, setText] = useState("");
  const [failed, setFailed] = useState(false);
  const [idle, setIdle] = useState(false);
  const reduce = useReducedMotion();
  const theme = useThemeName();
  const router = useRouter();

  const dragging = usePageDrop((files) => {
    if (files.length === 0) return;
    handOff({ files });
    router.push("/forge");
  });

  useEffect(() => {
    // Safari has no requestIdleCallback.
    const start = () => setIdle(true);
    if (typeof window.requestIdleCallback === "function") {
      const id = window.requestIdleCallback(start);
      return () => window.cancelIdleCallback(id);
    }
    const id = setTimeout(start, 900);
    return () => clearTimeout(id);
  }, []);

  useEffect(() => {
    if (!idle) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void (async () => {
        try {
          const out = await engine.run(
            {
              kind: "convert",
              bytes: new TextEncoder().encode(source),
              from: "md",
              to: target,
              path: "example.md",
              ...(target === "html" ? { options: { html: { fullDocument: false } } } : {}),
            },
            { signal: controller.signal },
          );
          if (target === "html") {
            if (!controller.signal.aborted) setText(new TextDecoder().decode(out.bytes));
            return;
          }
          const drawn = await wordFrame(out.bytes);
          if (controller.signal.aborted) return;
          setFrame(drawn);
          setFailed(false);
        } catch (e) {
          if (!isAbort(e) && !controller.signal.aborted) setFailed(true);
        }
      })();
    }, 250);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [source, target, idle, theme]);

  return (
    <div className="mx-auto grid max-w-[1400px] items-center gap-10 px-5 pb-16 pt-14 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:gap-16 lg:px-8 lg:pb-24 lg:pt-20">
      <motion.div
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        transition={reduce ? { duration: 0 } : { duration: 0.6, ease: EASE }}
      >
        <h1 className="display text-[2.75rem] text-ink md:text-6xl lg:text-[4.25rem]">
          Markdown to Word, and <i>back</i>.
        </h1>

        <p className="mt-6 max-w-[48ch] text-[15px] leading-relaxed text-ink-muted md:text-base">
          Turn notes and AI answers into Word files with real headings, tables and equations. Turn
          Word files into clean Markdown. It all happens on your device, and neither is uploaded.
        </p>

        <div className="mt-8 flex flex-wrap items-center gap-3">
          <Link
            href="/forge"
            className="inline-flex h-11 items-center gap-2 whitespace-nowrap rounded-panel bg-accent px-5 text-sm font-medium text-accent-ink transition-[filter,transform] duration-150 hover:brightness-110 active:translate-y-px"
          >
            Convert a document
            <ArrowRight size={14} />
          </Link>
          <Link
            href="/compile"
            className="inline-flex h-11 items-center gap-2 whitespace-nowrap rounded-panel border border-rule-strong px-5 text-sm font-medium text-ink transition-colors hover:bg-sunken active:translate-y-px"
          >
            Make files for AI agents
          </Link>
        </div>
      </motion.div>

      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={reduce ? { duration: 0 } : { duration: 0.7, delay: 0.1, ease: EASE }}
        className={cn(
          "overflow-hidden rounded-panel border bg-surface shadow-[0_20px_60px_-28px_rgb(var(--shadow-tint)/0.3)]",
          dragging ? "border-accent" : "border-rule",
        )}
      >
        <div className="rule-b flex h-10 items-center gap-3 px-3">
          <span className="text-[12px] text-ink-muted">Markdown</span>
          <ArrowRight size={11} className="text-ink-faint" aria-label="to" />
          <div role="group" aria-label="Convert to" className="flex items-center gap-px rounded-chip bg-sunken p-0.5">
            {(["docx", "html"] as const).map((t) => (
              <button
                key={t}
                type="button"
                aria-pressed={target === t}
                onClick={() => setTarget(t)}
                className={cn(
                  "rounded-chip px-2 py-0.5 text-[12px] transition-colors",
                  target === t ? "bg-accent text-accent-ink" : "text-ink-muted hover:text-ink",
                )}
              >
                {FORMATS[t].label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 divide-y divide-rule sm:grid-cols-2 sm:divide-x sm:divide-y-0">
          <textarea
            value={source}
            spellCheck={false}
            aria-label="Markdown to try"
            onChange={(e) => setSource(e.target.value)}
            className="h-[220px] resize-none bg-transparent p-3.5 font-mono text-[11.5px] leading-relaxed text-ink outline-none focus-visible:bg-sunken/40 sm:h-[340px]"
          />
          {target === "html" ? (
            <pre
              tabIndex={0}
              className="h-[260px] overflow-auto whitespace-pre-wrap break-words bg-sunken/50 p-3.5 font-mono text-[11.5px] leading-relaxed text-ink-muted sm:h-[340px]"
            >
              {text}
            </pre>
          ) : (
            <div className="flex h-[260px] flex-col bg-sunken/50 sm:h-[340px]">
              {frame ? (
                <PreviewFrame srcdoc={frame.srcdoc} fitWidth={frame.width} title="The Word file this text becomes" />
              ) : (
                <p className="p-3.5 text-[12px] text-ink-faint">
                  {failed ? "The example could not be drawn. The converter itself may still work." : "Making the Word file"}
                </p>
              )}
            </div>
          )}
        </div>

        <div className="rule-t flex min-h-9 items-center gap-3 px-3.5 py-1.5">
          <span className="text-[11px] text-ink-faint">Change the text and watch the page follow.</span>
          <button
            type="button"
            onClick={() => {
              handOff({ text: source });
              router.push("/forge");
            }}
            className="ml-auto text-[12px] text-accent underline-offset-4 hover:underline"
          >
            Open in the converter
          </button>
        </div>
      </motion.div>
    </div>
  );
}
