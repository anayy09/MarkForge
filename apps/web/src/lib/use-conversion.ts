"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Diagnostic, MarkForgeDocument } from "@markforge/ir";
import type { BrowserInputFormat } from "@markforge/browser";
import { EngineLoadError, TimeLimitError, engine, isAbort } from "@/lib/engine";
import type { ConvertRequest, ConvertResponse, Progress } from "@/lib/engine-protocol";
import {
  htmlOverrides,
  markdownOverrides,
  pdfDesign,
  wordOptions,
  type FlavorData,
  type Format,
  type OutputFormat,
  type PageSize,
  type Settings,
} from "@/lib/formats";
import type { Picture } from "@/lib/pictures";
import type { Template } from "@/lib/storage";

export interface Source {
  name: string;
  /** The name with its folder, when it came from one. Pictures are found relative to it. */
  path: string;
  from: Format;
  bytes: Uint8Array;
  /** Decoded text, for the formats the source pane can show. */
  text: string | null;
  /** True once the user has typed in it, which is when replacing it would lose something. */
  edited?: boolean;
  pictures: Picture[];
  /**
   * Present only for a document the server read. Everything after reading runs here.
   */
  document?: MarkForgeDocument;
  documentDiagnostics?: Diagnostic[];
}

export interface Conversion extends ConvertResponse {
  text: string | null;
  to: OutputFormat;
  from: Format;
  ms: number;
}

export type Status =
  | { kind: "empty" }
  | { kind: "converting"; progress?: Progress }
  | { kind: "ok" }
  | { kind: "error"; message: string; detail?: string };

export interface ConversionContext {
  flavors: FlavorData;
  region: PageSize;
  template: Template | null;
  remotePictures: boolean;
}

/** The engine request for one document under the current settings. Shared with batches. */
export function requestFor(
  source: Pick<Source, "path" | "from" | "bytes" | "pictures" | "document" | "documentDiagnostics">,
  to: OutputFormat,
  settings: Settings,
  { flavors, region, template, remotePictures }: ConversionContext,
): ConvertRequest {
  const markdown = markdownOverrides(flavors, settings.markdown);
  const html = htmlOverrides(settings.html);
  return {
    kind: "convert",
    bytes: source.bytes,
    from: source.from as BrowserInputFormat,
    to,
    path: source.path,
    pictures: source.pictures,
    remotePictures,
    ...(to === "pdf" ? { design: pdfDesign(settings.docx, region) } : {}),
    ...(source.document
      ? { document: source.document, documentDiagnostics: source.documentDiagnostics ?? [] }
      : {}),
    options: {
      ...(Object.keys(markdown).length ? { markdown } : {}),
      ...(Object.keys(html).length ? { html } : {}),
      ...(to === "docx" ? { docx: wordOptions(settings.docx, region, template !== null) } : {}),
      ...(to === "docx" && template ? { referenceDoc: template.bytes } : {}),
      ...(settings.infer ? {} : { infer: false as const }),
      ...(source.from === "md" && (settings.tidyAssistant || settings.keepLineBreaks)
        ? { markdownInput: { cleanAssistantText: settings.tidyAssistant, keepLineBreaks: settings.keepLineBreaks } }
        : {}),
    },
  };
}

/** Longer for a long document: each pause in typing starts a conversion of all of it. */
const debounceFor = (bytes: number) => (bytes > 200_000 ? 900 : 220);

/**
 * One conversion, kept current with the inputs.
 *
 * The previous result stays on screen while a new one runs, so changing an option does not
 * blank the output pane and then refill it. A newer run stops the older one.
 */
export function useConversion(
  source: Source | null,
  to: OutputFormat,
  settings: Settings,
  context: ConversionContext,
  includeDocument: boolean,
  /** False holds the conversion back, for a PDF whose download has not been agreed to. */
  enabled: boolean,
) {
  const [result, setResult] = useState<Conversion | null>(null);
  const [status, setStatus] = useState<Status>({ kind: "empty" });
  const [attempt, setAttempt] = useState(0);
  const { flavors, region, template, remotePictures } = context;
  const shown = useRef<Source | null>(null);

  useEffect(() => {
    if (!source || !enabled || source.bytes.length === 0) {
      setResult(null);
      setStatus({ kind: "empty" });
      return;
    }
    // A different document, as opposed to an edit of this one. Its predecessor's result under
    // its name would be wrong.
    if (shown.current?.path !== source.path || shown.current.from !== source.from) setResult(null);
    shown.current = source;

    const controller = new AbortController();
    setStatus({ kind: "converting" });

    const run = async () => {
      const started = performance.now();
      try {
        const out = await engine.run(
          {
            ...requestFor(source, to, settings, { flavors, region, template, remotePictures }),
            includeDocument,
          },
          {
            signal: controller.signal,
            onProgress: (progress) => setStatus({ kind: "converting", progress }),
          },
        );
        setResult({
          ...out,
          text: to === "md" || to === "html" ? new TextDecoder().decode(out.bytes) : null,
          to,
          from: source.from,
          ms: Math.round(performance.now() - started),
        });
        setStatus({ kind: "ok" });
      } catch (e) {
        if (isAbort(e)) return;
        setResult(null);
        setStatus({ kind: "error", ...describe(e) });
      }
    };

    const timer = setTimeout(() => void run(), debounceFor(source.bytes.length));
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [source, to, settings, flavors, region, template, remotePictures, includeDocument, enabled, attempt]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  return { result, status, retry };
}

/** What to say first, and the engine's own words for whoever wants them. */
export function describe(e: unknown): { message: string; detail?: string } {
  if (e instanceof TimeLimitError || e instanceof EngineLoadError) return { message: e.message };
  const detail = (e instanceof Error ? e.message : String(e)).replace(/^markforge(?: \(\w+\))?:\s*/i, "");
  return {
    message: "This document could not be converted. It may be damaged, or hold something MarkForge does not understand yet.",
    ...(detail ? { detail } : {}),
  };
}
