"use client";

import { useState } from "react";
import type { Diagnostic, MarkForgeDocument } from "@markforge/ir";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { FORMATS, type Format } from "@/lib/formats";
import { reportBody, reportUrl, type ReportInput } from "@/lib/report";
import type { Source } from "@/lib/use-conversion";

const MAX_BYTES = 4 * 1024 * 1024;

/**
 * Asks before a file leaves the device.
 *
 * Everything else here happens in the browser, so the one exception is a decision the person makes
 * and not a line in a policy. Nothing is sent until the button is pressed.
 */
export function SendDialog({
  name,
  from,
  bytes,
  onCancel,
  onDone,
}: {
  name: string;
  from: Format;
  bytes: Uint8Array;
  onCancel: () => void;
  onDone: (source: Source) => void;
}) {
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isTooBig = bytes.length > MAX_BYTES;
  const label = FORMATS[from].label;

  const send = async () => {
    setIsBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/read?from=${from}`, { method: "POST", body: bytes as Uint8Array<ArrayBuffer> });
      const payload = (await res.json().catch(() => ({}))) as {
        error?: string;
        document?: MarkForgeDocument;
        diagnostics?: Diagnostic[];
      };
      if (!res.ok || !payload.document) {
        throw new Error(payload.error ?? "The server could not read this file. Try again in a minute.");
      }
      onDone({
        name, path: name, from, bytes, text: null, pictures: [],
        document: payload.document,
        documentDiagnostics: payload.diagnostics ?? [],
      });
    } catch (e) {
      setError(
        e instanceof TypeError
          ? "The server could not be reached. Check your connection and try again."
          : e instanceof Error ? e.message : String(e),
      );
    } finally {
      setIsBusy(false);
    }
  };

  return (
    <Dialog title={`Send this ${label} file to our server?`} onClose={onCancel}>
      <p className="mt-3 break-words text-[17px] text-muted">
        We read {label} files there. We do not keep the file, and we do not receive its name.
      </p>
      <p className="mt-2 break-words text-muted">
        {name}, {Math.max(1, Math.round(bytes.length / 1024)).toLocaleString("en-US")} KB
      </p>
      {from === "pdf" ? (
        <p className="mt-2 text-muted">You will get the text only. Tables become plain lines, and pictures are left out.</p>
      ) : null}
      {isTooBig || error ? (
        <p role="alert" className="mt-4 rounded-2xl bg-danger-wash px-4 py-3">
          {error ?? "This file is over 4 MB, which is more than our server accepts. The MarkForge command line has no such limit."}
        </p>
      ) : null}
      <div className="mt-6 flex gap-2">
        <Button look="main" className="min-h-[50px] flex-1" disabled={isBusy || isTooBig} onClick={() => void send()}>
          {isBusy ? "Reading" : "Send and convert"}
        </Button>
        <Button look="soft" className="min-h-[50px]" onClick={onCancel}>Cancel</Button>
      </div>
    </Dialog>
  );
}

/** Shows all of a report before anything opens, because an issue on GitHub is public. */
export function ReportDialog({ input, onClose }: { input: ReportInput; onClose: () => void }) {
  return (
    <Dialog title="Report a problem" onClose={onClose}>
      <p className="mt-3 text-muted">
        This opens a public form on GitHub, where you need an account. Nothing is sent until you submit it there. Your
        document and its name are not included.
      </p>
      <details className="mt-4">
        <summary className="cursor-pointer font-semibold">What the form will say</summary>
        <pre className="mt-2 max-h-52 overflow-auto whitespace-pre-wrap break-words rounded-2xl bg-track p-4 font-mono text-[14px] leading-relaxed">
          {reportBody(input)}
        </pre>
      </details>
      <div className="mt-6 flex gap-2">
        <Button
          look="main"
          className="min-h-[50px] flex-1"
          onClick={() => {
            window.open(reportUrl(input), "_blank", "noopener,noreferrer");
            onClose();
          }}
        >
          Continue to GitHub
        </Button>
        <Button look="soft" className="min-h-[50px]" onClick={onClose}>Cancel</Button>
      </div>
    </Dialog>
  );
}
