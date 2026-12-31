"use client";

import { useEffect, useMemo, useState } from "react";
import { Check, Copy, DownloadSimple, TextAa } from "@phosphor-icons/react";
import { Button } from "@/components/ui/primitives";
import { PreviewFrame, useThemeName } from "@/components/ui/preview-frame";
import { copyRich } from "@/lib/clipboard";
import { downloadBlob } from "@/lib/download";
import { assets, engine, isAbort } from "@/lib/engine";
import type { Progress } from "@/lib/engine-protocol";
import { FORMATS, withExtension, type OutputFormat } from "@/lib/formats";
import type { Picture } from "@/lib/pictures";
import {
  frameDocument,
  markdownToHtml,
  proseCss,
  wordFrame,
} from "@/lib/preview";
import type { Conversion, Source, Status } from "@/lib/use-conversion";
import { cn } from "@/lib/cn";

type View = "preview" | "code";

const REMOTE_SKIPPED = "MF-IMAGE-0002";
const NOT_LOADED = "MF-IMAGE-0001";

/**
 * Drawing a Word file takes the page's own thread, so a very long one is drawn only when asked.
 * Counted in headings, paragraphs and so on: a long file of plain text is a small .docx.
 */
const LONG_DOCUMENT = 1_500;

export function OutputPanel({
  result,
  status,
  to,
  source,
  pdfAllowed,
  onAllowPdf,
  remotePictures,
  onAllowRemotePictures,
  onRetry,
  onReport,
}: {
  result: Conversion | null;
  status: Status;
  to: OutputFormat;
  source: Source | null;
  pdfAllowed: boolean;
  onAllowPdf: () => void;
  remotePictures: boolean;
  onAllowRemotePictures: () => void;
  onRetry: () => void;
  onReport: () => void;
}) {
  const [view, setView] = useState<View>("preview");
  const [blocked, setBlocked] = useState(0);

  if (!source || source.bytes.length === 0) return <IdleState />;
  if (to === "pdf" && !pdfAllowed) return <PdfGate onLoad={onAllowPdf} />;
  if (status.kind === "error") return <ErrorState status={status} onRetry={onRetry} onReport={onReport} />;
  if (!result) return <Skeleton progress={status.kind === "converting" ? status.progress : undefined} />;

  const countOf = (code: string) =>
    result.findings.filter((f) => f.code === code).reduce((n, f) => n + f.count, 0);
  const remote = Math.max(blocked, countOf(REMOTE_SKIPPED));
  const missing = countOf(NOT_LOADED);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="rule-b flex min-h-10 shrink-0 flex-wrap items-center gap-x-2.5 gap-y-1 px-3 py-1">
        {result.text !== null ? (
          <div className="flex items-center gap-px rounded-chip bg-sunken p-0.5">
            {(["preview", "code"] as const).map((v) => (
              <button
                key={v}
                type="button"
                aria-pressed={view === v}
                onClick={() => setView(v)}
                className={cn(
                  "rounded-chip px-2 py-1 text-[12px] transition-colors",
                  view === v ? "bg-surface text-ink shadow-sm" : "text-ink-muted hover:text-ink",
                )}
              >
                {v === "preview" ? "Preview" : FORMATS[result.to].label}
              </button>
            ))}
          </div>
        ) : (
          <span className="text-[12px] text-ink">Preview</span>
        )}
        {status.kind === "converting" ? (
          <span role="status" className="text-[11px] text-ink-faint">updating</span>
        ) : null}

        <div className="ml-auto flex flex-wrap items-center gap-1">
          <CopyFormatted result={result} source={source} />
          {result.text !== null ? <CopyText text={result.text} label={`Copy ${FORMATS[result.to].label}`} /> : null}
          <DownloadButton result={result} name={source.name} />
        </div>
      </header>

      {remote > 0 && !remotePictures ? (
        <Strip>
          {remote} picture{remote === 1 ? " is" : "s are"} on the web and not shown. Loading{" "}
          {remote === 1 ? "it" : "them"} contacts the site{remote === 1 ? " it is" : "s they are"} on.{" "}
          <button type="button" onClick={onAllowRemotePictures} className="text-accent underline underline-offset-2">
            Load {remote === 1 ? "it" : "them"}
          </button>
        </Strip>
      ) : null}
      {missing > 0 ? (
        <Strip>
          {missing} picture{missing === 1 ? " was" : "s were"} not found. Drop{" "}
          {missing === 1 ? "it" : "them"}, or the folder that holds {missing === 1 ? "it" : "them"}, on
          this page.
        </Strip>
      ) : null}

      {result.to === "pdf" ? (
        <PdfPreview bytes={result.bytes} />
      ) : result.to === "docx" ? (
        <WordPreview
          bytes={result.bytes}
          long={result.counts.reduce((n, c) => n + c.count, 0) > LONG_DOCUMENT}
        />
      ) : view === "code" ? (
        <pre
          tabIndex={0}
          className="min-h-0 flex-1 overflow-auto whitespace-pre-wrap break-words p-3.5 font-mono text-[12px] leading-relaxed text-ink"
        >
          {result.text}
        </pre>
      ) : (
        <TextPreview
          result={result}
          source={source}
          remotePictures={remotePictures}
          onBlocked={setBlocked}
        />
      )}
    </div>
  );
}

function Strip({ children }: { children: React.ReactNode }) {
  return (
    <p className="rule-b shrink-0 bg-accent-wash px-3 py-2 text-[12px] leading-relaxed text-ink">
      {children}
    </p>
  );
}

/* -------------------------------------------------------------------------------- previews */

/** The pictures an output can point at: the ones it came with, then the ones made for it. */
function picturesOf(result: Conversion, source: Source): { pictures: Picture[]; path: string } {
  if (result.assets.length === 0) return { pictures: source.pictures, path: source.path };
  return {
    pictures: result.assets.map((a) => ({
      path: a.path,
      file: new Blob([a.bytes as Uint8Array<ArrayBuffer>], { type: a.mediaType }),
    })),
    path: "",
  };
}

/**
 * Markdown is turned into HTML once more to be looked at. The download is always the first
 * conversion's bytes, so nothing here can change what the user takes away.
 */
function TextPreview({
  result,
  source,
  remotePictures,
  onBlocked,
}: {
  result: Conversion;
  source: Source;
  remotePictures: boolean;
  onBlocked: (n: number) => void;
}) {
  const [srcdoc, setSrcdoc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const theme = useThemeName();

  useEffect(() => {
    const controller = new AbortController();
    const text = result.text ?? "";
    setFailed(false);
    void (async () => {
      try {
        const html =
          result.to === "html" ? text : await markdownToHtml(text, { signal: controller.signal });
        const frame = await frameDocument(html, {
          ...picturesOf(result, source),
          remotePictures,
          // An HTML result brings its own style, and that is what the user should see.
          ...(result.to === "html" ? {} : { css: proseCss() }),
        });
        if (controller.signal.aborted) return;
        setSrcdoc(frame.srcdoc);
        onBlocked(frame.blockedPictures);
      } catch (e) {
        if (!isAbort(e) && !controller.signal.aborted) setFailed(true);
      }
    })();
    return () => {
      controller.abort();
      onBlocked(0);
    };
  }, [result, source, remotePictures, theme, onBlocked]);

  if (failed) return <NoPreview />;
  if (srcdoc === null) return <Skeleton />;
  return <PreviewFrame srcdoc={srcdoc} title={`Preview of the ${FORMATS[result.to].label} result`} />;
}

function WordPreview({ bytes, long }: { bytes: Uint8Array; long: boolean }) {
  const [frame, setFrame] = useState<{ srcdoc: string; width: number } | null>(null);
  const [failed, setFailed] = useState(false);
  const [asked, setAsked] = useState(false);
  const wait = long && !asked;
  const theme = useThemeName();

  useEffect(() => {
    if (wait) return;
    let live = true;
    setFailed(false);
    void (async () => {
      try {
        const drawn = await wordFrame(bytes);
        if (live) setFrame(drawn);
      } catch {
        if (live) setFailed(true);
      }
    })();
    return () => {
      live = false;
    };
  }, [bytes, wait, theme]);

  if (wait) {
    return (
      <Centred>
        <p>The Word file is ready to download. It is long, so drawing a preview may take a few seconds.</p>
        <Button size="sm" className="mt-4" onClick={() => setAsked(true)}>
          Show the preview
        </Button>
      </Centred>
    );
  }
  if (failed) return <NoPreview />;
  if (!frame) return <Skeleton />;
  return (
    <>
      <PreviewFrame srcdoc={frame.srcdoc} title="Preview of the Word file" fitWidth={frame.width} />
      <p className="rule-t shrink-0 px-3 py-1.5 text-[11px] leading-snug text-ink-muted">
        Drawn from the finished file, but not by Word. Fonts and page breaks can differ slightly.
      </p>
    </>
  );
}

function PdfPreview({ bytes }: { bytes: Uint8Array }) {
  const url = useMemo(
    () => URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: "application/pdf" })),
    [bytes],
  );
  useEffect(() => () => URL.revokeObjectURL(url), [url]);

  return (
    <div className="min-h-0 flex-1 bg-sunken">
      {/* The browser's own viewer. It does not run inside a sandbox, and our writer made the file. */}
      <iframe src={url} title="Preview of the PDF" className="h-full w-full border-0" />
    </div>
  );
}

/* ---------------------------------------------------------------------------------- states */

function Centred({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col items-center justify-center px-6 py-8 text-center">
      <div className="max-w-[42ch] text-[13px] leading-relaxed text-ink-muted">{children}</div>
    </div>
  );
}

const IdleState = () => (
  <Centred>
    <p>The result appears here as soon as there is something to convert.</p>
    <p className="mt-2">Markdown and Word files stay on your device. Nothing is uploaded.</p>
  </Centred>
);

const NoPreview = () => (
  <Centred>
    <p>The file is ready, but a preview of it could not be drawn. Download it to see it.</p>
  </Centred>
);

/** Shaped like the output it replaces, so nothing jumps when the text arrives. */
function Skeleton({ progress }: { progress?: Progress | undefined }) {
  const widths = ["62%", "88%", "45%", "94%", "71%", "83%", "38%"];
  const percent = progress ? Math.min(100, Math.round((progress.received / progress.total) * 100)) : null;
  return (
    <div className="min-h-0 flex-1 space-y-2.5 p-3" role="status" aria-label="Converting">
      {percent !== null ? (
        <p className="text-[12px] text-ink-muted">
          {percent < 100 ? `Getting the PDF part, ${percent}%` : "Making the PDF"}
        </p>
      ) : null}
      {widths.map((w, i) => (
        <div
          key={i}
          style={{ width: w, animationDelay: `${i * 70}ms` }}
          className="h-3 animate-pulse rounded-chip bg-sunken"
        />
      ))}
    </div>
  );
}

function ErrorState({
  status,
  onRetry,
  onReport,
}: {
  status: Extract<Status, { kind: "error" }>;
  onRetry: () => void;
  onReport: () => void;
}) {
  return (
    <div role="alert" className="flex min-h-0 flex-1 items-start overflow-y-auto px-6 py-8">
      <div className="max-w-prose">
        <h3 className="text-[14px] font-medium text-ink">That did not work.</h3>
        <p className="mt-2 text-[13px] leading-relaxed text-ink-muted">{status.message}</p>
        <div className="mt-5 flex flex-wrap gap-2">
          <Button size="sm" onClick={onRetry}>
            Try again
          </Button>
          <Button size="sm" variant="ghost" onClick={onReport}>
            Report a problem
          </Button>
        </div>
        {status.detail ? (
          <details className="mt-5 text-[12px] text-ink-muted">
            <summary className="cursor-pointer">Technical detail</summary>
            <p className="mt-2 whitespace-pre-wrap break-words font-mono text-[11px] leading-relaxed">
              {status.detail}
            </p>
          </details>
        ) : null}
      </div>
    </div>
  );
}

/** The one place the app asks before spending that much of someone's connection. */
function PdfGate({ onLoad }: { onLoad: () => void }) {
  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-6 py-8">
      <div className="max-w-prose">
        <h3 className="text-[14px] font-medium text-ink">Making a PDF needs one more download.</h3>
        <p className="mt-2 text-[13px] leading-relaxed text-ink-muted">
          It is about{" "}
          <span className="font-mono tabular-nums text-ink">
            {Math.round((assets.pdfBytes ?? 0) / 1_000_000)} MB
          </span>
          , once. After that, PDFs are made on your device like everything else, and your document is
          not uploaded.
        </p>
        <Button variant="primary" className="mt-6" onClick={onLoad}>
          Download it and make the PDF
        </Button>
      </div>
    </div>
  );
}

/* --------------------------------------------------------------------------------- actions */

const ACTION = "flex h-8 items-center gap-1.5 whitespace-nowrap rounded-chip px-2 text-[12px] transition-colors";

type CopyState = "idle" | "done" | "failed";

function useCopyState(): [CopyState, (work: Promise<unknown>) => void] {
  const [state, setState] = useState<CopyState>("idle");
  useEffect(() => {
    if (state === "idle") return;
    const t = setTimeout(() => setState("idle"), 2400);
    return () => clearTimeout(t);
  }, [state]);
  return [state, (work) => void work.then(() => setState("done"), () => setState("failed"))];
}

function CopyText({ text, label }: { text: string; label: string }) {
  const [state, track] = useCopyState();
  return (
    <button
      type="button"
      onClick={() => track(navigator.clipboard.writeText(text))}
      className={cn(ACTION, state === "done" ? "text-accent" : "text-ink-muted hover:bg-sunken hover:text-ink")}
    >
      {state === "done" ? <Check size={13} /> : <Copy size={13} />}
      <span aria-live="polite">{state === "done" ? "Copied" : state === "failed" ? "Could not copy" : label}</span>
    </button>
  );
}

/** The document as Word, Outlook or Google Docs would paste it: headings, tables and pictures. */
function CopyFormatted({ result, source }: { result: Conversion; source: Source }) {
  const [state, track] = useCopyState();

  const html = async (): Promise<string> => {
    const { pictures, path } = picturesOf(result, source);
    let body: string;
    if (result.text !== null) {
      body = result.to === "html" ? result.text : await markdownToHtml(result.text);
    } else {
      // A Word or PDF result is not text, so the source is written once more, as HTML.
      const out = await engine.run({
        kind: "convert",
        bytes: source.bytes,
        ...(source.document ? { document: source.document } : {}),
        from: source.from as "md" | "docx" | "html",
        to: "html",
        path: source.path,
        options: { html: { fullDocument: false } },
      });
      body = new TextDecoder().decode(out.bytes);
    }
    return (await frameDocument(body, { pictures, path, remotePictures: true })).srcdoc;
  };

  return (
    <button
      type="button"
      title="Copies the document with its formatting, to paste into Word, Outlook or Google Docs"
      onClick={() => track(copyRich(html(), result.text ?? source.text ?? ""))}
      className={cn(ACTION, state === "done" ? "text-accent" : "text-ink-muted hover:bg-sunken hover:text-ink")}
    >
      {state === "done" ? <Check size={13} /> : <TextAa size={13} />}
      <span aria-live="polite">
        {state === "done" ? "Copied" : state === "failed" ? "Could not copy" : "Copy with formatting"}
      </span>
    </button>
  );
}

function DownloadButton({ result, name }: { result: Conversion; name: string }) {
  const info = FORMATS[result.to];
  const file = withExtension(name, info.ext);
  const zipped = result.assets.length > 0;

  const download = async () => {
    if (!zipped) {
      downloadBlob(file, result.bytes as Uint8Array<ArrayBuffer>, info.mime);
      return;
    }
    const files: Record<string, Uint8Array> = { [file]: result.bytes };
    for (const a of result.assets) files[a.path] = a.bytes;
    const zip = await engine.run({ kind: "zip", files });
    downloadBlob(withExtension(name, "zip"), zip as Uint8Array<ArrayBuffer>, "application/zip");
  };

  return (
    <Button
      variant="primary"
      size="sm"
      title={zipped ? "A .zip with the document and its pictures" : undefined}
      onClick={() => void download()}
    >
      <DownloadSimple size={13} />
      {zipped ? "Download .zip" : `Download .${info.ext}`}
    </Button>
  );
}
