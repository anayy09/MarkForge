"use client";

import { useCallback, useRef, useState } from "react";
import { engine, isAbort } from "@/lib/engine";
import type { ConvertRequest, ConvertResponse } from "@/lib/engine-protocol";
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
  /** Why it failed, or how it went. */
  note?: string;
  changed?: number;
  result?: { path: string; out: ConvertResponse };
}

/** Several documents, one after another, in the same worker a single one uses. */
export function useBatch() {
  const [items, setItems] = useState<BatchItem[]>([]);
  const [pictures, setPictures] = useState<Picture[]>([]);
  const [running, setRunning] = useState(false);
  /** Changes when the files do, which is when they have to be converted. */
  const [version, setVersion] = useState(0);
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
      setVersion((v) => v + 1);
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
      const folders: string[] = [];
      const update = (i: number, patch: Partial<BatchItem>) =>
        setItems((all) => all.map((item, at) => (at === i ? { ...item, ...patch } : item)));
      setItems((all) => all.map(({ file, path, from }) => ({ file, path, from, state: "waiting" })));

      for (const [i, item] of items.entries()) {
        if (mine.signal.aborted) return;
        update(i, { state: "working" });
        try {
          const path = free(withExtension(item.path, FORMATS[to].ext), taken);
          const folder = path.slice(0, path.lastIndexOf("/") + 1).toLowerCase();
          const takenFolders = folders.filter((f) => f.startsWith(folder)).map((f) => f.slice(folder.length));
          const out = await convertOne(item, to, settings, context, pictures, { path, takenFolders }, mine.signal);
          const own = out.assets[0]?.path.split("/")[0];
          if (own) folders.push(folder + own.toLowerCase());
          const changed = out.findings.filter(isChange).reduce((n, f) => n + f.count, 0);
          update(i, {
            state: "done",
            result: { path, out },
            note: changed === 0 ? "Ready" : `${changed} thing${changed === 1 ? "" : "s"} to check`,
            changed,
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

  return { items, pictures, running, version, load, clear, run, stop };
}

/** A file this page turned away itself, with a message already written for the user. */
class Refused extends Error {}

async function convertOne(
  item: BatchItem,
  to: OutputFormat,
  settings: Settings,
  context: ConversionContext,
  pictures: Picture[],
  output: NonNullable<ConvertRequest["output"]>,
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
  return engine.run({ ...request, output }, { signal });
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
