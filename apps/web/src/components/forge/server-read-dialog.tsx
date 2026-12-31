"use client";

import { useState } from "react";
import { ArrowUpRight } from "@phosphor-icons/react";
import type { Diagnostic, MarkForgeDocument } from "@markforge/ir";
import { Button } from "@/components/ui/primitives";
import { Dialog } from "@/components/ui/dialog";
import { FORMATS, type Format } from "@/lib/formats";
import type { Source } from "@/lib/use-conversion";

const MAX_BYTES = 4 * 1024 * 1024;

/**
 * Asks before a file leaves the device.
 *
 * Everything else on this site happens in the browser, so the one exception is a decision the
 * user makes and not a line in a privacy policy. Nothing is sent until the button is pressed.
 */
export function ServerReadDialog({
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
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const tooBig = bytes.length > MAX_BYTES;
  const label = FORMATS[from].label;

  const send = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/read?from=${from}`, {
        method: "POST",
        body: bytes as Uint8Array<ArrayBuffer>,
      });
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
      setBusy(false);
    }
  };

  return (
    <Dialog title={`${label} files are read on our server`} onClose={onCancel}>
      <p className="mt-2 text-[13px] leading-relaxed text-ink-muted">
        Markdown and Word files never leave your device. {label} files are different: a browser
        cannot read them, so this one has to be sent to our server.
      </p>
      {from === "pdf" ? (
        <p className="mt-2 text-[13px] leading-relaxed text-ink-muted">
          Only the text comes out of a PDF. Tables become plain lines, and pictures are left out.
        </p>
      ) : null}

      <dl className="mt-5 space-y-2.5">
        <Line k="Sent" v={`The file, ${Math.max(1, Math.round(bytes.length / 1024)).toLocaleString("en-US")} KB. Not its name.`} />
        <Line k="Kept" v="Nothing. It is read, the text is returned to you, and it is gone." />
      </dl>

      {tooBig ? (
        <p className="mt-5 rounded-panel bg-accent-wash px-3 py-2.5 text-[12px] leading-relaxed text-ink">
          This file is over 4 MB, which is more than the server accepts. The MarkForge command line
          has no such limit.
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="mt-5 rounded-panel bg-danger-wash px-3 py-2.5 text-[12px] leading-relaxed text-ink">
          {error}
        </p>
      ) : null}

      <div className="mt-6 flex items-center gap-2">
        <Button variant="primary" disabled={busy || tooBig} onClick={() => void send()}>
          {busy ? "Reading" : "Send it"}
          {!busy ? <ArrowUpRight size={13} /> : null}
        </Button>
        <Button variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </Dialog>
  );
}

function Line({ k, v }: { k: string; v: string }) {
  return (
    <div className="grid grid-cols-[72px_1fr] items-baseline gap-3">
      <dt className="font-mono text-[10px] uppercase tracking-[0.14em] text-ink-faint">{k}</dt>
      <dd className="text-[12px] leading-relaxed text-ink">{v}</dd>
    </div>
  );
}
