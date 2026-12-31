"use client";

import { useEffect, useState } from "react";
import { CircleNotch, FileText, Plus, WarningCircle } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { PreviewFrame } from "@/components/ui/preview-frame";
import { downloadBlob } from "@/lib/download";
import { FORMATS, type OutputFormat } from "@/lib/formats";
import { engine } from "@/lib/engine";
import type { BatchItem } from "@/lib/use-batch";
import { THUMBNAIL, useWordPage } from "@/lib/use-word-page";
import { cn } from "@/lib/cn";

/** Drawing takes the page's own time, so only so many are drawn. The rest show what they are. */
const MOST_DRAWN = 12;

/** Several documents at once, laid out as pages. */
export function Several({
  items,
  to,
  onView,
  onAdd,
}: {
  items: readonly BatchItem[];
  to: OutputFormat;
  onView: (item: BatchItem) => void;
  onAdd: () => void;
}) {
  return (
    <main id="main" className="min-h-0 flex-1 overflow-y-auto px-5 pb-40 pt-4 text-center">
      <h1 className="headline text-[36px]">{items.length} files</h1>
      <ul className="mx-auto mt-8 flex max-w-[1080px] flex-wrap justify-center gap-x-10 gap-y-9">
        {items.map((item, i) => (
          <li key={item.path} className="w-[190px]">
            <button
              type="button"
              onClick={() => onView(item)}
              title={item.path}
              className="flex h-[246px] w-full overflow-hidden rounded-lg bg-sheet shadow-raised transition-transform hover:-translate-y-1"
            >
              <span className="sr-only">View {item.path}</span>
              <Page item={item} to={to} isDrawn={i < MOST_DRAWN} />
            </button>
            <p className="mt-3 truncate font-bold" title={item.path}>{item.path.split("/").pop()}</p>
            <p
              className={cn(
                "text-[14.5px] font-semibold leading-snug",
                item.state === "failed" || item.changed ? "text-warn" : item.state === "done" ? "text-good" : "text-muted",
              )}
            >
              {item.note ?? (item.state === "working" ? "Working" : "Waiting")}
            </p>
            {item.result ? (
              <Button className="min-h-10 px-4 text-action" onClick={() => void download(item, to)}>Download</Button>
            ) : null}
          </li>
        ))}
      </ul>
      <Button className="mt-9 bg-sheet shadow-raised" onClick={onAdd}>
        <Plus size={18} weight="bold" />
        Add files
      </Button>
    </main>
  );
}

async function download({ result }: BatchItem, to: OutputFormat): Promise<void> {
  if (!result) return;
  const name = result.path.split("/").pop() ?? result.path;
  if (result.out.assets.length === 0) {
    downloadBlob(name, result.out.bytes as Uint8Array<ArrayBuffer>, FORMATS[to].mime);
    return;
  }
  const files = { [name]: result.out.bytes, ...Object.fromEntries(result.out.assets.map((a) => [a.path, a.bytes])) };
  const zip = await engine.run({ kind: "zip", files });
  downloadBlob(name.replace(/\.[^.]+$/, ".zip"), zip as Uint8Array<ArrayBuffer>, "application/zip");
}

/** The Word side of a conversion, whichever side that is. */
function Page({ item, to, isDrawn }: { item: BatchItem; to: OutputFormat; isDrawn: boolean }) {
  const [original, setOriginal] = useState<Uint8Array | null>(null);
  useEffect(() => {
    if (isDrawn && item.from === "docx" && to !== "docx") {
      void item.file.arrayBuffer().then((b) => setOriginal(new Uint8Array(b)));
    }
  }, [item.file, item.from, to, isDrawn]);

  const made = isDrawn && to === "docx" ? (item.result?.out.bytes ?? null) : null;
  const { page } = useWordPage(item.state === "failed" ? null : (made ?? original), "white");

  if (page) {
    return (
      <span className="pointer-events-none flex flex-1 bg-white">
        <PreviewFrame srcdoc={page.srcdoc} pageWidth={page.paperWidth} title="" css={THUMBNAIL} />
      </span>
    );
  }
  return (
    <span className="grid flex-1 place-items-center text-muted">
      {item.state === "failed" ? <WarningCircle size={30} /> : item.state === "working" ? <CircleNotch size={26} className="animate-spin" /> : <FileText size={30} />}
    </span>
  );
}
