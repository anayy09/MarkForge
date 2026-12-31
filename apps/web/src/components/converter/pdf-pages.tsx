"use client";

import { useEffect, useRef, useState } from "react";
import { assets } from "@/lib/engine";
import { cn } from "@/lib/cn";

/** The little of pdf.js that is used. Its own types would bring the whole library into the page. */
interface PdfPage {
  getViewport: (o: { scale: number }) => { width: number; height: number };
  render: (o: { canvasContext: CanvasRenderingContext2D; viewport: unknown }) => { promise: Promise<void>; cancel: () => void };
}
interface PdfDocument {
  numPages: number;
  getPage: (n: number) => Promise<PdfPage>;
  destroy: () => Promise<void>;
}
interface PdfJs {
  GlobalWorkerOptions: { workerSrc: string };
  getDocument: (o: { data: Uint8Array; isEvalSupported: boolean }) => { promise: Promise<PdfDocument>; destroy: () => Promise<void> };
}

let library: Promise<PdfJs> | undefined;

function pdfJs(): Promise<PdfJs> {
  library ??= (import(/* webpackIgnore: true */ assets.pdfView) as Promise<PdfJs>).then(
    (lib) => {
      lib.GlobalWorkerOptions.workerSrc = assets.pdfViewWorker;
      return lib;
    },
    (e: unknown) => {
      library = undefined;
      throw e;
    },
  );
  return library;
}

const WIDEST = 794;

/**
 * A finished PDF as pages on the desk, like a Word file.
 *
 * The browser's own viewer brings a dark frame and buttons of its own, and on an iPhone shows the
 * first page only. It lies over whatever is there, unseen until its first page is drawn.
 */
export function PdfPages({ bytes, zoom, isShown, onDrawn }: { bytes: Uint8Array; zoom: number; isShown: boolean; onDrawn: () => void }) {
  const [pdf, setPdf] = useState<{ document: PdfDocument; pages: PdfPage[] } | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let isCurrent = true;
    let loading: ReturnType<PdfJs["getDocument"]> | undefined;
    void (async () => {
      try {
        const lib = await pdfJs();
        if (!isCurrent) return;
        // A copy, because the library takes the bytes for itself and the download still needs them.
        loading = lib.getDocument({ data: bytes.slice(), isEvalSupported: false });
        const document = await loading.promise;
        const pages = await Promise.all(Array.from({ length: document.numPages }, (_, i) => document.getPage(i + 1)));
        if (isCurrent) setPdf({ document, pages });
      } catch {
        if (isCurrent) setFailed(true);
      }
    })();
    return () => {
      isCurrent = false;
      void loading?.destroy();
    };
  }, [bytes]);

  if (failed) {
    return (
      <p className="mx-auto mt-10 max-w-[440px] rounded-[28px] bg-sheet px-8 py-7 text-center shadow-raised">
        Your PDF is ready, but it could not be drawn here. Download it to see it.
      </p>
    );
  }
  if (!pdf) return null;
  return (
    <div
      tabIndex={0}
      aria-label="Your PDF"
      className={cn("overflow-auto pb-32 max-md:px-3 max-md:pb-24", isShown ? "min-h-0 flex-1 md:mr-[62px]" : "pointer-events-none absolute inset-0 opacity-0 md:right-[62px]")}
    >
      <div className="mx-auto grid gap-5 pt-1" style={{ width: `${zoom * 100}%`, maxWidth: WIDEST * zoom }}>
        {pdf.pages.map((page, i) => (
          <Page key={i} page={page} label={`Page ${i + 1} of ${pdf.pages.length}`} isFirst={i === 0} onDrawn={i === 0 ? onDrawn : undefined} />
        ))}
      </div>
    </div>
  );
}

/** One page, drawn when it comes near, at the sharpness of the screen. */
function Page({ page, label, isFirst, onDrawn }: { page: PdfPage; label: string; isFirst: boolean; onDrawn?: (() => void) | undefined }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [width, setWidth] = useState(0);
  const [isNear, setIsNear] = useState(isFirst);
  const drawn = useRef(onDrawn);
  const size = page.getViewport({ scale: 1 });

  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const near = new IntersectionObserver((seen) => setIsNear(isFirst || seen.some((s) => s.isIntersecting)), { rootMargin: "800px" });
    const measured = new ResizeObserver(() => setWidth(Math.round(el.clientWidth)));
    near.observe(el);
    measured.observe(el);
    return () => {
      near.disconnect();
      measured.disconnect();
    };
  }, [isFirst]);

  useEffect(() => {
    const el = canvas.current;
    const context = el?.getContext("2d");
    if (!el || !context || !isNear || width === 0) return;
    const viewport = page.getViewport({ scale: (width / size.width) * Math.min(window.devicePixelRatio || 1, 3) });
    el.width = viewport.width;
    el.height = viewport.height;
    const task = page.render({ canvasContext: context, viewport });
    task.promise.then(
      () => drawn.current?.(),
      () => {
        // Stopped, because the page went away or changed size.
      },
    );
    return () => {
      task.cancel();
      // A canvas far away gives its memory back.
      el.width = 0;
    };
  }, [page, width, isNear, size.width]);

  return (
    <canvas
      ref={canvas}
      role="img"
      aria-label={label}
      className="block w-full rounded-md bg-white shadow-raised"
      style={{ aspectRatio: `${size.width} / ${size.height}` }}
    />
  );
}
