"use client";

import { useCallback, useRef, useState } from "react";
import { engine, isAbort } from "@/lib/engine";
import type { ConvertResponse } from "@/lib/engine-protocol";
import type { Picked } from "@/lib/files";
import { isChange } from "@/lib/findings";
import {
  FORMATS,
  formatFromName,
  readInBrowser,
  withExtension,
  type Format,
  type OutputFormat,
  type Settings,
} from "@/lib/formats";
import { decodeText, problemWith } from "@/lib/intake";
import type { Picture } from "@/lib/pictures";
import { describe, requestFor, type ConversionContext } from "@/lib/use-conversion";

export interface BatchItem extends Picked {
  from: Format;
  state: "waiting" | "working" | "done" | "failed";
  /** Why it failed, or what changed. */
  note?: string;
  result?: { path: string; out: ConvertResponse };
}

/** Several documents, one after another, in the same worker a single one uses. */
export function useBatch() {
  const [items, setItems] = useState<BatchItem[]>([]);
  const [pictures, setPictures] = useState<Picture[]>([]);
  const [running, setRunning] = useState(false);
  const controller = useRef<AbortController | null>(null);

  const stop = useCallback(() => {
    controller.current?.abort();
    controller.current = null;
    setRunning(false);
  }, []);

  const load = useCallback(
    (documents: Picked[], withPictures: Picture[]) => {
      stop();
      setPictures(withPictures);
      setItems(
        documents.flatMap((d) => {
          const from = formatFromName(d.path);
          return from ? [{ ...d, from, state: "waiting" as const }] : [];
        }),
      );
    },
    [stop],
  );

  const clear = useCallback(() => {
    stop();
    setItems([]);
    setPictures([]);
  }, [stop]);

  const run = useCallback(
    async (to: OutputFormat, settings: Settings, context: ConversionContext) => {
      stop();
      const mine = new AbortController();
      controller.current = mine;
      setRunning(true);

      const taken = new Set<string>();
      const update = (i: number, patch: Partial<BatchItem>) =>
        setItems((all) => all.map((item, at) => (at === i ? { ...item, ...patch } : item)));
      setItems((all) => all.map(({ file, path, from }) => ({ file, path, from, state: "waiting" })));

      for (const [i, item] of items.entries()) {
        if (mine.signal.aborted) return;
        update(i, { state: "working" });
        try {
          const out = await convertOne(item, to, settings, context, pictures, mine.signal);
          const path = free(withExtension(item.path, FORMATS[to].ext), taken);
          const changed = out.findings.filter(isChange).reduce((n, f) => n + f.count, 0);
          update(i, {
            state: "done",
            result: { path, out },
            note: changed === 0 ? "Nothing was lost" : `${changed} thing${changed === 1 ? "" : "s"} changed`,
          });
        } catch (e) {
          if (isAbort(e)) {
            update(i, { state: "waiting" });
            return;
          }
          update(i, { state: "failed", note: e instanceof Refused ? e.message : describe(e).message });
        }
      }
      setRunning(false);
    },
    [items, pictures, stop],
  );

  return { items, pictures, running, load, clear, run, stop };
}

/** A file this page turned away itself, with a message already written for the user. */
class Refused extends Error {}

async function convertOne(
  item: BatchItem,
  to: OutputFormat,
  settings: Settings,
  context: ConversionContext,
  pictures: Picture[],
  signal: AbortSignal,
): Promise<ConvertResponse> {
  if (!readInBrowser(item.from)) {
    throw new Refused(`${FORMATS[item.from].label} files are read on our server, after asking you. Open this one by itself.`);
  }
  let bytes: Uint8Array = new Uint8Array(await item.file.arrayBuffer());
  const problem = problemWith(item.path, item.from, bytes);
  if (problem) throw new Refused(problem);
  if (FORMATS[item.from].text) bytes = new TextEncoder().encode(decodeText(bytes).text);

  const request = requestFor({ path: item.path, from: item.from, bytes, pictures }, to, settings, context);
  if (to === "md") {
    // Two documents in one folder would otherwise both write `media/image1.png`.
    const stem = withExtension(item.path.split("/").pop() ?? "document", "").replace(/\.$/, "");
    request.options = {
      ...request.options,
      markdown: { ...request.options?.markdown, imageDir: `${stem.replace(/[^\p{L}\p{N}_-]+/gu, "-")}-media` },
    };
  }
  return engine.run(request, { signal });
}

/** `notes.md` and `notes.txt` both become `notes.docx`; the second gets a number. */
function free(path: string, taken: Set<string>): string {
  const dot = path.lastIndexOf(".");
  let candidate = path;
  for (let n = 2; taken.has(candidate.toLowerCase()); n++) {
    candidate = `${path.slice(0, dot)} (${n})${path.slice(dot)}`;
  }
  taken.add(candidate.toLowerCase());
  return candidate;
}

/** The finished files as one archive, each with the pictures it links to. */
export function zipBatch(items: readonly BatchItem[]): Promise<Uint8Array> {
  const files: Record<string, Uint8Array> = {};
  for (const { result } of items) {
    if (!result) continue;
    files[result.path] = result.out.bytes;
    const folder = result.path.includes("/") ? `${result.path.slice(0, result.path.lastIndexOf("/"))}/` : "";
    for (const asset of result.out.assets) files[`${folder}${asset.path}`] = asset.bytes;
  }
  return engine.run({ kind: "zip", files });
}
