"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowRight, LockSimple, Plus } from "@phosphor-icons/react";
import { Button, pillClass } from "@/components/ui/button";
import type { SampleInfo } from "@/lib/data";
import { readPaste, type Pasted } from "@/lib/read-paste";
import { cn } from "@/lib/cn";

/** "A messy Word file" as "Messy Word file": without the article all three fit on one line of a phone. */
const shortLabel = (label: string): string => label.replace(/^An? (\w)/, (_all, first: string) => first.toUpperCase());

/** The way in: one box that takes text or a file. What comes in decides what can come out. */
export function Start({
  samples,
  unfinished,
  onText,
  onSample,
  onOpenFile,
  onResume,
}: {
  samples: readonly SampleInfo[];
  /** The name of a document kept from an earlier visit. */
  unfinished: string | null;
  onText: (pasted: Pasted) => void;
  onSample: (sample: SampleInfo) => void;
  onOpenFile: () => void;
  onResume: () => void;
}) {
  const [typed, setTyped] = useState("");
  const [isReading, setIsReading] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);
  const go = () => typed.trim() && onText({ text: typed });

  /** Opens what is pasted. Into words already typed, or a word or two, is still writing. */
  const take = (e: { clipboardData: DataTransfer | null; preventDefault: () => void }) => {
    if (!e.clipboardData) return;
    const plain = e.clipboardData.getData("text/plain");
    if (typed.trim() || (plain.length < 60 && !plain.includes("\n"))) return;
    e.preventDefault();
    const reading = readPaste(e.clipboardData);
    if (!reading) {
      onText({ text: plain });
      return;
    }
    setIsReading(true);
    void reading.then(onText).finally(() => setIsReading(false));
  };

  // Pasting works before the box has been clicked, which is what people try first.
  const takeAnywhere = useRef(take);
  useEffect(() => {
    takeAnywhere.current = take;
  });
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (e.defaultPrevented || (e.target instanceof Element && e.target.closest("textarea, input"))) return;
      const words = e.clipboardData?.getData("text/plain") ?? "";
      takeAnywhere.current(e);
      if (!e.defaultPrevented && words) {
        setTyped((t) => t + words);
        area.current?.focus();
      }
    };
    document.addEventListener("paste", onPaste);
    return () => document.removeEventListener("paste", onPaste);
  }, []);

  return (
    <section className="px-4 text-center">
      <h1 className="headline mx-auto mt-6 max-w-[980px] text-[36px] sm:mt-10 sm:text-[60px]">
        Turn AI answers and Markdown into proper Word files
      </h1>
      <p className="mx-auto mt-4 max-w-[640px] text-[17px] text-muted sm:text-[20px]">
        Real headings, tables and equations, ready to edit. It works the other way too: open a Word file and get clean
        Markdown.
      </p>

      <div className="moves-text relative mx-auto mt-8 max-w-[860px] rounded-[32px] bg-sheet p-4 pt-6 text-left shadow-floating focus-within:ring-2 focus-within:ring-action/40 max-sm:rounded-[26px] max-sm:pb-2 sm:p-5 sm:pt-7">
        <textarea
          ref={area}
          id="start-text"
          aria-label="Paste an AI answer, your notes or any Markdown"
          placeholder={isReading ? "Reading what you pasted" : "Paste an AI answer, your notes or any Markdown"}
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          onPaste={take}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) go();
          }}
          spellCheck={false}
          className="block h-[118px] w-full resize-none bg-transparent px-3 text-[18px] outline-none placeholder:text-muted focus-visible:outline-none sm:text-[20px]"
        />
        <div className="mt-2 flex flex-wrap items-center gap-2 max-sm:gap-y-1 max-sm:pb-1">
          <Button look={typed.trim() ? "soft" : "main"} className="min-h-12 px-5 max-sm:min-h-10 max-sm:gap-1.5 max-sm:px-4 max-sm:text-[15px]" onClick={onOpenFile}>
            <Plus weight="bold" className="size-[19px] max-sm:size-4" />
            Open a file
          </Button>
          {typed.trim() ? (
            <Button look="main" className="ml-auto min-h-12 px-6 max-sm:min-h-10 max-sm:gap-1.5 max-sm:px-4 max-sm:text-[15px]" onClick={go}>
              Make my document
              <ArrowRight size={18} weight="bold" />
            </Button>
          ) : (
            <>
              <span className="ml-2 text-muted max-lg:hidden">or drop one anywhere</span>
              {/* On a phone three more buttons would fill the box, so there they are one line of links. */}
              <span className="ml-auto flex flex-wrap items-center gap-1.5 max-sm:ml-0 max-sm:w-full max-sm:gap-x-3 max-sm:gap-y-0 max-sm:px-3 max-sm:text-[14px]">
                <span className="mr-1 text-muted max-sm:mr-0">Try</span>
                {samples.map((s) => (
                  <Button key={s.file} look="soft" className="px-4 font-medium max-sm:min-h-10 max-sm:bg-transparent max-sm:px-0 max-sm:font-semibold max-sm:text-action" onClick={() => onSample(s)}>
                    <span className="max-sm:hidden">{s.label}</span>
                    <span className="sm:hidden">{shortLabel(s.label)}</span>
                  </Button>
                ))}
              </span>
            </>
          )}
        </div>
      </div>

      <p className="mx-auto mt-4 flex max-w-[760px] items-start justify-center gap-2 text-[14.5px] text-muted">
        <LockSimple size={17} className="mt-0.5 shrink-0" />
        <span>Text, Word and Markdown stay on your device. We ask before sending a PDF, Excel or PowerPoint file.</span>
      </p>
      {unfinished ? (
        <button type="button" onClick={onResume} className={cn(pillClass, "mt-4 min-h-11")}>
          Go on with {unfinished}
          <ArrowRight size={16} weight="bold" />
        </button>
      ) : null}
    </section>
  );
}
