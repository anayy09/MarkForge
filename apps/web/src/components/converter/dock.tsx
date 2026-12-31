"use client";

import { useEffect, useState } from "react";
import { CaretDown, Check, CircleNotch, Copy, DownloadSimple, SlidersHorizontal } from "@phosphor-icons/react";
import { Button, Segments } from "@/components/ui/button";
import { FORMATS, type OutputFormat } from "@/lib/formats";
import { cn } from "@/lib/cn";

export type DockSheet = "styles" | "options" | null;

/**
 * Everything that can be done with the result, in the order it is done: what it becomes, how it
 * looks, and taking it away. It floats under the page. On a phone it is one slim row at the thumb,
 * where only the format and the main button have words.
 */
export function Dock({
  to,
  offered,
  style,
  open,
  isReady,
  copyLabel,
  downloadLabel,
  leadsWithCopy = false,
  onTo,
  onOpen,
  onCopy,
  onDownload,
  className,
}: {
  to: OutputFormat;
  offered: readonly OutputFormat[];
  /** The name of the Word style, or null for a result that has none. */
  style: string | null;
  open: DockSheet;
  isReady: boolean;
  copyLabel: string | null;
  downloadLabel: string;
  /** Text is mostly pasted somewhere; a file is mostly saved. */
  leadsWithCopy?: boolean;
  onTo: (to: OutputFormat) => void;
  onOpen: (sheet: DockSheet) => void;
  onCopy: () => Promise<void>;
  onDownload: () => Promise<void> | void;
  className?: string;
}) {
  const toggle = (sheet: DockSheet) => () => onOpen(open === sheet ? null : sheet);
  const [copied, setCopied] = useState<"yes" | "no" | null>(null);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(null), 2400);
    return () => clearTimeout(timer);
  }, [copied]);
  /** The last change is still being worked in, and the click is kept until it is done. */
  const [isWaiting, setIsWaiting] = useState(false);
  const download = () => {
    setIsWaiting(true);
    void Promise.resolve(onDownload()).catch(() => {}).finally(() => setIsWaiting(false));
  };
  const copy = () => void onCopy().then(() => setCopied("yes"), () => setCopied("no"));

  const copyButton = copyLabel ? (
    <Button
      look={leadsWithCopy ? "main" : "plain"}
      disabled={!isReady}
      onClick={copy}
      className={cn(leadsWithCopy ? "px-6 max-md:px-4" : "px-3.5 max-md:w-11 max-md:px-0")}
    >
      {copied === "yes" ? <Check size={19} weight="bold" /> : <Copy size={19} weight="bold" />}
      <span aria-live="polite" className={cn(!leadsWithCopy && "max-xl:sr-only")}>
        {copied === "yes" ? "Copied" : copied === "no" ? "Could not copy" : leadsWithCopy ? <>Copy<span className="max-md:sr-only"> {copyLabel.replace(/^Copy /, "")}</span></> : copyLabel}
      </span>
    </Button>
  ) : null;
  const downloadButton = (
    <Button
      look={leadsWithCopy ? "plain" : "main"}
      disabled={!isReady}
      onClick={download}
      className={cn(leadsWithCopy ? "px-3.5 max-md:w-11 max-md:px-0" : "px-6 max-md:px-4 max-[374px]:w-12 max-[374px]:px-0")}
    >
      {isWaiting ? <CircleNotch size={19} weight="bold" className="animate-spin" /> : <DownloadSimple size={19} weight="bold" />}
      <span className={cn(leadsWithCopy ? "max-xl:sr-only" : "max-[374px]:sr-only")}>{downloadLabel}</span>
    </Button>
  );

  return (
    <div
      role="toolbar"
      aria-label="Your result"
      className={cn(
        "z-30 flex items-center gap-1 bg-sheet p-2 shadow-floating",
        "rounded-full max-md:gap-0 max-md:p-1.5",
        className,
      )}
    >
      <Segments
        label="Convert to"
        value={to}
        options={offered.map((f) => ({ value: f, label: FORMATS[f].label }))}
        onChange={onTo}
        className="max-md:hidden"
      />
      <label className="relative md:hidden">
        <span className="sr-only">Convert to</span>
        <select
          value={to}
          onChange={(e) => onTo(e.target.value as OutputFormat)}
          className="h-11 appearance-none rounded-full bg-transparent pl-3 pr-7 font-semibold [field-sizing:content]"
        >
          {offered.map((f) => (
            <option key={f} value={f} className="bg-sheet">{FORMATS[f].label}</option>
          ))}
        </select>
        <CaretDown size={14} weight="bold" className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2" />
      </label>

      {style ? (
        <Button aria-expanded={open === "styles"} onClick={toggle("styles")} className="px-3.5 max-md:w-11 max-md:px-0" title="Style">
          <PageMark />
          <span className="max-w-[130px] truncate max-xl:sr-only"><span className="sr-only">Style: </span>{style}</span>
        </Button>
      ) : null}
      <Button aria-expanded={open === "options"} onClick={toggle("options")} className="px-3.5 max-md:w-11 max-md:px-0">
        <SlidersHorizontal size={19} weight="bold" />
        <span className="max-xl:sr-only">Options</span>
      </Button>
      {leadsWithCopy ? downloadButton : copyButton}
      {leadsWithCopy ? copyButton : downloadButton}
    </div>
  );
}

/** A page in small, for the button that changes how it looks. */
const PageMark = () => (
  <span aria-hidden className="grid h-[25px] w-[19px] shrink-0 content-start gap-[3px] rounded-[3px] px-[3px] py-1 shadow-[0_0_0_1.5px_var(--control)]">
    <i className="h-[3px] bg-action" />
    <i className="h-[1.5px] bg-control" />
    <i className="h-[1.5px] bg-control" />
  </span>
);
