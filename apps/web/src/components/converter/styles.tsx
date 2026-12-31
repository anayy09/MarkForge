"use client";

import { useEffect, useRef, useState } from "react";
import { FileText, Plus, X } from "@phosphor-icons/react";
import { Popover } from "@/components/ui/popover";
import { PreviewFrame } from "@/components/ui/preview-frame";
import { engine } from "@/lib/engine";
import type { Look, Settings } from "@/lib/formats";
import type { Template } from "@/lib/storage";
import { requestFor, type ConversionContext, type Source } from "@/lib/use-conversion";
import { THUMBNAIL, useWordPage } from "@/lib/use-word-page";
import { cn } from "@/lib/cn";

const LOOKS: readonly { id: Look; name: string }[] = [
  { id: "report", name: "Report" },
  { id: "academic", name: "Academic" },
  { id: "minimal", name: "Minimal" },
];

export const styleName = (settings: Settings, template: Template | null): string =>
  template ? template.name.replace(/\.do[ct]x$/i, "") : (LOOKS.find((l) => l.id === settings.docx.look)?.name ?? "Report");

/** Enough for a first page. The rest of a long document would only be waited for. */
const SAMPLE_CHARS = 5000;

function firstPart(source: Source): Source {
  if (source.from !== "md" || source.text === null || source.text.length <= SAMPLE_CHARS) return source;
  const end = source.text.lastIndexOf("\n\n", SAMPLE_CHARS);
  const text = source.text.slice(0, end > 0 ? end : SAMPLE_CHARS);
  return { ...source, text, bytes: new TextEncoder().encode(text) };
}

/** Every style, shown as the first page of the person's own document. */
export function Styles({
  source,
  settings,
  context,
  canMatchFile,
  onLook,
  onTemplate,
  onRemoveTemplate,
  onClose,
  className,
}: {
  source: Source;
  settings: Settings;
  /** `template` is null for a PDF, which cannot follow a Word file. */
  context: ConversionContext;
  canMatchFile: boolean;
  onLook: (look: Look) => void;
  onTemplate: (file: File) => void;
  onRemoveTemplate: () => void;
  onClose: () => void;
  className?: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  const { template } = context;
  const sample = firstPart(source);

  return (
    <Popover label="Style" onClose={onClose} className={className ?? ""}>
      <div className="flex gap-4 overflow-x-auto p-1">
        {LOOKS.map((l) => (
          <Choice
            key={l.id}
            name={l.name}
            isPicked={!template && settings.docx.look === l.id}
            onPick={() => onLook(l.id)}
            sample={sample}
            settings={{ ...settings, docx: { ...settings.docx, look: l.id } }}
            context={{ ...context, template: null }}
          />
        ))}
        {template ? (
          <div className="relative">
            <Choice
              name={styleName(settings, template)}
              isPicked
              onPick={onClose}
              sample={sample}
              settings={settings}
              context={context}
            />
            <button
              type="button"
              aria-label={`Stop using ${template.name}`}
              title={`Stop using ${template.name}`}
              onClick={onRemoveTemplate}
              className="absolute -right-1 -top-1 grid h-8 w-8 place-items-center rounded-full bg-sheet shadow-floating"
            >
              <X size={14} weight="bold" />
            </button>
          </div>
        ) : null}
        {canMatchFile ? <button
          type="button"
          onClick={() => input.current?.click()}
          className="grid h-[180px] w-[124px] shrink-0 place-content-center justify-items-center gap-2 rounded-2xl bg-track px-2 font-semibold leading-tight transition hover:brightness-95 dark:hover:brightness-125"
        >
          <Plus size={20} weight="bold" />
          {template ? "Use another Word file" : "Match my own Word file"}
        </button> : null}
        <input
          ref={input}
          type="file"
          tabIndex={-1}
          aria-hidden
          className="hidden"
          accept=".docx,.dotx"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) onTemplate(file);
            e.target.value = "";
          }}
        />
      </div>
    </Popover>
  );
}

function Choice({
  name,
  isPicked,
  onPick,
  sample,
  settings,
  context,
}: {
  name: string;
  isPicked: boolean;
  onPick: () => void;
  sample: Source;
  settings: Settings;
  context: ConversionContext;
}) {
  const [bytes, setBytes] = useState<Uint8Array | null>(null);
  const { page, failed } = useWordPage(bytes, "white");

  // Once, when the choices open: they close as soon as one is taken.
  useEffect(() => {
    const controller = new AbortController();
    engine.run(requestFor(sample, "docx", settings, context), { signal: controller.signal }).then(
      (out) => setBytes(out.bytes),
      () => {
        // The choice still works. Only its picture is missing.
      },
    );
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <button type="button" aria-pressed={isPicked} onClick={onPick} className="grid shrink-0 justify-items-center gap-2 font-semibold">
      <span
        className={cn(
          "pointer-events-none flex h-[180px] w-[140px] overflow-hidden rounded-xl bg-white",
          isPicked ? "ring-[3px] ring-fill" : "ring-1 ring-edge",
        )}
      >
        {page ? (
          <PreviewFrame srcdoc={page.srcdoc} pageWidth={page.paperWidth} title="" css={THUMBNAIL} />
        ) : (
          <span className={cn("grid flex-1 place-items-center text-[#7f8da3]", !failed && "animate-pulse")}>
            <FileText size={26} />
          </span>
        )}
      </span>
      <span className="max-w-[140px] truncate">{name}</span>
    </button>
  );
}
