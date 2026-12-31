"use client";

import { CheckCircle, CircleNotch, DownloadSimple, FileText, WarningOctagon, X } from "@phosphor-icons/react";
import { Button, Chip } from "@/components/ui/primitives";
import { downloadBlob } from "@/lib/download";
import { FORMATS, type OutputFormat } from "@/lib/formats";
import { zipBatch, type BatchItem } from "@/lib/use-batch";

/** Several documents at once: a list, one button to convert them, and one archive to take away. */
export function BatchPanel({
  items,
  running,
  to,
  onRun,
  onStop,
  onOpen,
  onClose,
}: {
  items: readonly BatchItem[];
  running: boolean;
  to: OutputFormat;
  onRun: () => void;
  onStop: () => void;
  onOpen: (item: BatchItem) => void;
  onClose: () => void;
}) {
  const done = items.filter((i) => i.state === "done").length;
  const failed = items.filter((i) => i.state === "failed").length;
  const finished = done + failed;

  const download = async () => {
    const zip = await zipBatch(items);
    downloadBlob(`converted-${FORMATS[to].label.toLowerCase()}.zip`, zip as Uint8Array<ArrayBuffer>, "application/zip");
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-surface">
      <header className="rule-b flex min-h-12 shrink-0 flex-wrap items-center gap-2 px-4 py-2">
        <p role="status" className="mr-auto text-[13px] text-ink">
          {running
            ? `Converting ${Math.min(finished + 1, items.length)} of ${items.length}`
            : finished > 0
              ? `${done} of ${items.length} converted${failed > 0 ? `, ${failed} not` : ""}`
              : `${items.length} documents`}
        </p>
        {running ? (
          <Button size="sm" onClick={onStop}>Stop</Button>
        ) : (
          <Button size="sm" variant={done > 0 ? "secondary" : "primary"} onClick={onRun}>
            {finished > 0 ? "Convert again" : `Convert all to ${FORMATS[to].label}`}
          </Button>
        )}
        {done > 0 && !running ? (
          <Button size="sm" variant="primary" onClick={() => void download()}>
            <DownloadSimple size={13} />
            Download all (.zip)
          </Button>
        ) : null}
        <Button size="sm" variant="ghost" onClick={onClose}>
          <X size={12} />
          Close
        </Button>
      </header>

      <ul className="min-h-0 flex-1 overflow-y-auto">
        {items.map((item) => (
          <li key={item.path} className="rule-b flex items-start gap-3 px-4 py-2.5">
            <StateIcon state={item.state} />
            <div className="min-w-0 flex-1">
              <p className="flex items-center gap-2">
                <span className="truncate font-mono text-[12px] text-ink" title={item.path}>{item.path}</span>
                <Chip mono tone="quiet">{FORMATS[item.from].label}</Chip>
              </p>
              {item.note ? <p className="mt-0.5 text-[12px] leading-snug text-ink-muted">{item.note}</p> : null}
            </div>
            <button
              type="button"
              onClick={() => onOpen(item)}
              className="shrink-0 rounded-chip px-2 py-1 text-[12px] text-accent underline-offset-4 hover:underline"
            >
              Open
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function StateIcon({ state }: { state: BatchItem["state"] }) {
  switch (state) {
    case "done":
      return <CheckCircle size={16} className="mt-0.5 shrink-0 text-accent" aria-label="Converted" />;
    case "failed":
      return <WarningOctagon size={16} className="mt-0.5 shrink-0 text-danger" aria-label="Not converted" />;
    case "working":
      return <CircleNotch size={16} className="mt-0.5 shrink-0 animate-spin text-accent" aria-label="Converting" />;
    default:
      return <FileText size={16} className="mt-0.5 shrink-0 text-ink-faint" aria-label="Waiting" />;
  }
}
