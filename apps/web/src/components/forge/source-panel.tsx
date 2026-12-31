"use client";

import { useRef } from "react";
import { FileText, FolderOpen, X } from "@phosphor-icons/react";
import type { SampleInfo } from "@/lib/data";
import { insertText, htmlToMarkdown, isRichPaste } from "@/lib/clipboard";
import { fromInput, type Picked } from "@/lib/files";
import { FORMATS, INPUT_FORMATS, PICKER_ACCEPT, type Format } from "@/lib/formats";
import type { Source } from "@/lib/use-conversion";
import { Chip } from "@/components/ui/primitives";

/**
 * The way in: an editor that is ready to be typed or pasted into, with the other ways beside it.
 *
 * The same text area stays in place from the empty page to a finished document, so the first
 * keystroke does not replace the thing being typed in.
 */
export function SourcePanel({
  source,
  samples,
  saved,
  onFiles,
  onText,
  onPasted,
  onClear,
}: {
  source: Source | null;
  samples: SampleInfo[];
  /** A line about whether the text survives a reload, or null when there is nothing to say. */
  saved: string | null;
  onFiles: (files: Picked[]) => void;
  onText: (text: string) => void;
  /** Called after formatted text was turned into Markdown, with a way to take it back. */
  onPasted: (usePlainText: () => void) => void;
  onClear: () => void;
}) {
  const area = useRef<HTMLTextAreaElement>(null);

  const paste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const html = e.clipboardData.getData("text/html");
    const plain = e.clipboardData.getData("text/plain");
    if (source?.from === "html" || !isRichPaste(html, plain)) return;
    e.preventDefault();
    void htmlToMarkdown(html)
      // Pasting has to give something. If the HTML defeats the converter, the plain text does.
      .catch(() => plain)
      .then((markdown) => {
        const el = area.current;
        if (!el) return;
        const before = el.value;
        const [from, to] = [el.selectionStart, el.selectionEnd];
        insertText(el, markdown || plain);
        onPasted(() => {
          onText(before.slice(0, from) + plain + before.slice(to));
          el.focus();
        });
      });
  };

  const binary = source !== null && source.text === null;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="rule-b flex h-10 shrink-0 items-center gap-2 px-3">
        <FileText size={13} className="shrink-0 text-ink-faint" />
        <span className="truncate font-mono text-[11px] text-ink">
          {source ? source.name : "Your document"}
        </span>
        {source ? (
          <Chip mono tone="quiet">
            {FORMATS[source.from].label}
          </Chip>
        ) : null}
        {source && source.pictures.length > 0 ? (
          <Chip tone="neutral">
            {source.pictures.length} picture{source.pictures.length === 1 ? "" : "s"}
          </Chip>
        ) : null}
        {saved ? <span className="ml-auto hidden text-[11px] text-ink-faint sm:inline">{saved}</span> : null}
        {source ? (
          <button
            type="button"
            onClick={onClear}
            className={`${saved ? "ml-auto sm:ml-0" : "ml-auto"} flex h-7 shrink-0 items-center gap-1 rounded-chip px-2 text-[11px] text-ink-muted transition-colors hover:bg-sunken hover:text-ink`}
          >
            <X size={11} />
            Clear
          </button>
        ) : null}
      </header>

      {binary ? (
        <BinarySummary source={source} />
      ) : (
        <textarea
          ref={area}
          value={source?.text ?? ""}
          onChange={(e) => onText(e.target.value)}
          onPaste={paste}
          spellCheck={false}
          aria-label="Your document, as Markdown"
          placeholder={"Paste or type your text here.\n\nMarkdown works, and so does text copied from Word, Google Docs, a web page or an AI chat."}
          className="min-h-0 flex-1 resize-none bg-transparent p-3 font-mono text-[12px] leading-relaxed text-ink outline-none placeholder:text-ink-faint focus-visible:bg-surface"
        />
      )}

      <WaysIn onFiles={onFiles} samples={source ? null : samples} />
    </div>
  );
}

function WaysIn({
  onFiles,
  samples,
}: {
  onFiles: (files: Picked[]) => void;
  samples: SampleInfo[] | null;
}) {
  const files = useRef<HTMLInputElement>(null);
  const folder = useRef<HTMLInputElement>(null);
  const button =
    "inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-panel border border-rule-strong px-3 text-[12px] text-ink transition-colors hover:bg-sunken";

  return (
    <div className="rule-t max-h-[45%] shrink-0 overflow-y-auto p-3">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => files.current?.click()} className={button}>
          <FileText size={13} />
          Open a file
        </button>
        <button type="button" onClick={() => folder.current?.click()} className={button}>
          <FolderOpen size={13} />
          Open a folder
        </button>
        <span className="text-[11px] leading-snug text-ink-muted">or drop it anywhere on this page</span>
      </div>
      {samples ? (
        <>
          <p className="mt-2 text-[11px] leading-relaxed text-ink-muted">
            Markdown and Word files stay on your device. Pictures can come along: drop the folder or
            a .zip that holds them.
          </p>
          <details className="mt-2">
            <summary className="cursor-pointer text-[12px] text-accent underline-offset-4 hover:underline">
              Try an example
            </summary>
            <ul className="mt-1 space-y-px">
              {samples
                .filter((s) => (INPUT_FORMATS as readonly Format[]).includes(s.from))
                .map((s) => (
                  <li key={s.file}>
                    <button
                      type="button"
                      onClick={() => void loadSample(s).then((f) => onFiles([f]))}
                      className="w-full rounded-chip px-2 py-1.5 text-left transition-colors hover:bg-sunken"
                    >
                      <span className="flex items-center gap-2">
                        <span className="text-[12px] font-medium text-ink">{s.label}</span>
                        <Chip mono tone="quiet">
                          {FORMATS[s.from].label}
                        </Chip>
                      </span>
                      <span className="mt-0.5 block text-[11px] leading-snug text-ink-muted">{s.note}</span>
                    </button>
                  </li>
                ))}
            </ul>
          </details>
        </>
      ) : null}

      <input
        ref={files}
        type="file"
        multiple
        tabIndex={-1}
        aria-hidden
        className="hidden"
        accept={PICKER_ACCEPT}
        onChange={(e) => {
          onFiles(fromInput(e.target.files));
          e.target.value = "";
        }}
      />
      <input
        ref={folder}
        type="file"
        multiple
        tabIndex={-1}
        aria-hidden
        className="hidden"
        // Not in React's types. Every browser implements the prefixed spelling.
        {...({ webkitdirectory: "" } as Record<string, string>)}
        onChange={(e) => {
          onFiles(fromInput(e.target.files));
          e.target.value = "";
        }}
      />
    </div>
  );
}

/** A Word or PDF file has no text to edit here, so this says what it is and where to look. */
function BinarySummary({ source }: { source: Source }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col justify-center gap-1 px-4 text-center">
      <p className="font-mono text-2xl tabular-nums text-ink">
        {Math.max(1, Math.round(source.bytes.length / 1024)).toLocaleString("en-US")}
        <span className="ml-1.5 text-sm text-ink-faint">KB</span>
      </p>
      <p className="mx-auto max-w-[36ch] text-[12px] leading-relaxed text-ink-muted">
        {source.document
          ? `This ${FORMATS[source.from].label} file was read on our server and not kept. Everything from here on happens on your device.`
          : `This ${FORMATS[source.from].label} file is open. It stays on your device, and the result is beside it.`}
      </p>
    </div>
  );
}

async function loadSample(s: SampleInfo): Promise<Picked> {
  const res = await fetch(`/markforge/samples/${s.file}`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  return { file: new File([bytes], s.file, { type: FORMATS[s.from].mime }), path: s.file };
}
