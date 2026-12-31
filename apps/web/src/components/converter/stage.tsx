"use client";

import { useEffect, useState } from "react";
import { Minus, Moon, Plus, Sun } from "@phosphor-icons/react";
import { PdfPages } from "@/components/converter/pdf-pages";
import { Button, IconButton } from "@/components/ui/button";
import { PreviewFrame } from "@/components/ui/preview-frame";
import { engine, isAbort } from "@/lib/engine";
import { FORMATS, type Settings } from "@/lib/formats";
import type { Picture } from "@/lib/pictures";
import { frameDocument, markdownToHtml, proseCss } from "@/lib/preview";
import { requestFor, type Conversion, type ConversionContext, type Source, type Status } from "@/lib/use-conversion";
import { useIsNarrow, useThemeName } from "@/lib/use-theme";
import { ON_DESK, READING, useWordPage } from "@/lib/use-word-page";
import { cn } from "@/lib/cn";

export type Paper = "white" | "dark";

/** Drawing a Word file takes the page's own thread, so a very long one is drawn only when asked. */
const LONG_DOCUMENT = 1_500;

/** The pictures an output can point at: the ones it came with, then the ones made for it. */
export function picturesOf(result: Conversion, source: Source): { pictures: Picture[]; path: string } {
  if (result.assets.length === 0) return { pictures: source.pictures, path: source.path };
  return {
    pictures: result.assets.map((a) => ({
      path: a.path,
      file: new Blob([a.bytes as Uint8Array<ArrayBuffer>], { type: a.mediaType }),
    })),
    path: "",
  };
}

/** A Word file as pages on the desk. */
export function WordPages({
  bytes,
  title,
  paper,
  zoom = 1,
  isLong = false,
  className,
}: {
  bytes: Uint8Array;
  title: string;
  paper: Paper;
  zoom?: number;
  isLong?: boolean;
  className?: string;
}) {
  const [wasAsked, setWasAsked] = useState(false);
  const mustAsk = isLong && !wasAsked;
  const theme = useThemeName();
  const isNarrow = useIsNarrow();
  const { page, failed } = useWordPage(mustAsk ? null : bytes, theme === "dark" ? paper : "white");

  if (mustAsk) {
    return (
      <Message>
        <p>Your file is ready. It is long, so drawing it here may take a few seconds.</p>
        <Button look="main" className="mt-5" onClick={() => setWasAsked(true)}>Show it</Button>
      </Message>
    );
  }
  if (failed) return <Message><p>Your file is ready, but it could not be drawn here. Download it to see it.</p></Message>;
  if (!page) return <Waiting />;
  return isNarrow && zoom === 1 ? (
    <PreviewFrame key="reading" srcdoc={page.srcdoc} title={title} css={READING} className={cn("[&>iframe]:[color-scheme:light]", className)} />
  ) : (
    <PreviewFrame key="page" srcdoc={page.srcdoc} title={title} pageWidth={page.width} zoom={isNarrow ? zoom / 2 : zoom} css={ON_DESK} className={className ?? ""} />
  );
}

/** Closer, the whole width, further away, and by night the colour of the paper. */
export function PageTools({
  zoom,
  paper,
  onZoom,
  onPaper,
  className,
}: {
  zoom: number;
  /** Null for pages that are always white. */
  paper: Paper | null;
  onZoom: (zoom: number) => void;
  onPaper: (paper: Paper) => void;
  className?: string;
}) {
  const theme = useThemeName();
  return (
    <div className={cn("grid rounded-full bg-sheet p-1 shadow-raised", className)}>
      <IconButton label="Larger" disabled={zoom >= 2.5} onClick={() => onZoom(Math.min(2.5, zoom + 0.25))}>
        <Plus size={18} weight="bold" />
      </IconButton>
      <button type="button" title="Fit the page" className="h-11 rounded-full text-[15px] font-semibold hover:bg-track" onClick={() => onZoom(1)}>
        Fit
      </button>
      <IconButton label="Smaller" disabled={zoom <= 0.5} onClick={() => onZoom(Math.max(0.5, zoom - 0.25))}>
        <Minus size={18} weight="bold" />
      </IconButton>
      {theme === "dark" && paper ? (
        <IconButton label={paper === "dark" ? "Show white paper" : "Show dark paper"} onClick={() => onPaper(paper === "dark" ? "white" : "dark")}>
          {paper === "dark" ? <Sun size={19} /> : <Moon size={19} />}
        </IconButton>
      ) : null}
    </div>
  );
}

/** Markdown or a web page, as text or as it looks. */
export function TextResult({
  result,
  source,
  view,
  remotePictures,
  onBlocked,
}: {
  result: Conversion;
  source: Source;
  view: "code" | "preview";
  remotePictures: boolean;
  onBlocked: (pictures: number) => void;
}) {
  return (
    <section className="moves-page mx-auto flex min-h-0 w-full max-w-[920px] flex-1 flex-col overflow-hidden rounded-t-3xl bg-sheet shadow-raised">
      {view === "code" ? (
        <pre tabIndex={0} aria-label={`The ${FORMATS[result.to].label} text`} className="min-h-0 flex-1 overflow-auto whitespace-pre-wrap break-words px-6 pb-36 pt-6 font-mono text-[14px] leading-[1.7] sm:px-9 sm:pt-7">
          {result.text}
        </pre>
      ) : (
        <TextPreview result={result} source={source} remotePictures={remotePictures} onBlocked={onBlocked} />
      )}
    </section>
  );
}

/**
 * Markdown is turned into HTML once more to be looked at. The download is always the first
 * conversion's bytes, so nothing here can change what the person takes away.
 */
function TextPreview({ result, source, remotePictures, onBlocked }: { result: Conversion; source: Source; remotePictures: boolean; onBlocked: (n: number) => void }) {
  const [srcdoc, setSrcdoc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const theme = useThemeName();

  useEffect(() => {
    const controller = new AbortController();
    const text = result.text ?? "";
    setFailed(false);
    void (async () => {
      try {
        const html = result.to === "html" ? text : await markdownToHtml(text, { signal: controller.signal });
        const frame = await frameDocument(html, {
          ...picturesOf(result, source),
          remotePictures,
          // A web page brings its own style, and that is what should be seen.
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

  if (failed) return <Message><p>The result is ready, but it could not be drawn here. Download it to see it.</p></Message>;
  if (srcdoc === null) return <Waiting />;
  return <PreviewFrame srcdoc={srcdoc} title={`How the ${FORMATS[result.to].label} looks`} css="body{padding-bottom:140px}" />;
}

/**
 * The Word side of the document: the last Word result of it, the opened Word file, or one made for
 * the purpose. It stands in for a PDF until that is drawn, so that nobody looks at an empty desk.
 */
function useWordSide(result: Conversion | null, source: Source, isWanted: boolean, settings: Settings, context: ConversionContext): Uint8Array | null {
  const [word, setWord] = useState<{ path: string; bytes: Uint8Array } | null>(null);
  const made = result?.to === "docx" ? result.bytes : null;
  useEffect(() => {
    if (made) setWord({ path: source.path, bytes: made });
  }, [made, source.path]);

  const own = source.from === "docx" ? source.bytes : null;
  const bytes = made ?? (word?.path === source.path ? word.bytes : null) ?? own;
  const isMissing = isWanted && bytes === null;
  useEffect(() => {
    if (!isMissing) return;
    const controller = new AbortController();
    engine.run(requestFor(source, "docx", settings, context), { signal: controller.signal }).then(
      (out) => setWord({ path: source.path, bytes: out.bytes }),
      () => {
        // The PDF is on its way, and the blank page says so until then.
      },
    );
    return () => controller.abort();
    // Once: it is only there until the PDF is.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isMissing]);
  return bytes;
}

/** A Word file or a PDF as pages. The Word pages stay where they are until the PDF covers them. */
export function Pages({
  to,
  result,
  source,
  settings,
  context,
  paper,
  zoom,
}: {
  to: "docx" | "pdf";
  result: Conversion | null;
  source: Source;
  settings: Settings;
  context: ConversionContext;
  paper: Paper;
  zoom: number;
}) {
  const word = useWordSide(result, source, to === "pdf", settings, context);
  const pdf = to === "pdf" && result?.to === "pdf" ? result.bytes : null;
  const [isCovered, setIsCovered] = useState(false);
  useEffect(() => {
    if (!pdf) setIsCovered(false);
  }, [pdf]);
  const pieces = (result?.counts ?? []).reduce((n, c) => n + c.count, 0);

  return (
    <div className="moves-page relative flex min-h-0 flex-1 flex-col">
      {pdf && isCovered ? null : word ? (
        <WordPages bytes={word} title={to === "pdf" ? "Your document, while the PDF is made" : "Your Word file"} paper={paper} zoom={zoom} isLong={pieces > LONG_DOCUMENT} className="md:mr-[62px] max-lg:md:mr-[74px] max-lg:md:ml-[74px]" />
      ) : (
        <Waiting />
      )}
      {pdf ? <PdfPages bytes={pdf} zoom={zoom} isShown={isCovered} onDrawn={() => setIsCovered(true)} /> : null}
    </div>
  );
}

export function Message({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid min-h-0 flex-1 place-items-center px-6 pb-32">
      <div className="max-w-[440px] rounded-[28px] bg-sheet px-8 py-7 text-center shadow-raised">{children}</div>
    </div>
  );
}

/** A blank page, so that nothing jumps when the drawn one arrives. */
export const Waiting = () => (
  <div role="status" aria-label="Drawing your document" className="mx-auto w-full max-w-[700px] flex-1 animate-pulse rounded-t-lg bg-sheet shadow-raised" />
);

export function Failure({ status, onRetry, onReport }: { status: Extract<Status, { kind: "error" }>; onRetry: () => void; onReport: () => void }) {
  return (
    <Message>
      <div role="alert">
        <h2 className="text-[22px] font-extrabold tracking-tight">That did not work</h2>
        <p className="mt-2 text-muted">{status.message}</p>
        {status.detail ? (
          <details className="mt-3 text-left text-[14.5px] text-muted">
            <summary className="cursor-pointer text-center">What went wrong</summary>
            <p className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap break-words font-mono text-[14px]">{status.detail}</p>
          </details>
        ) : null}
        <div className="mt-5 flex justify-center gap-1">
          <Button look="main" onClick={onRetry}>Try again</Button>
          <Button onClick={onReport}>Report it</Button>
        </div>
      </div>
    </Message>
  );
}
