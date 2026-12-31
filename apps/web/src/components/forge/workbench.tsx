"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowRight, X } from "@phosphor-icons/react";
import type { SampleInfo } from "@/lib/data";
import { engine } from "@/lib/engine";
import type { Picked } from "@/lib/files";
import {
  FORMATS,
  OUTPUT_FORMATS,
  defaultSettings,
  defaultTarget,
  formatFromName,
  pageSizeForRegion,
  readInBrowser,
  type FlavorData,
  type Format,
  type OutputFormat,
  type PageSize,
  type Settings,
} from "@/lib/formats";
import { takeHandoff } from "@/lib/handoff";
import { adviceFor, decodeText, problemWith, sortFiles } from "@/lib/intake";
import type { Picture } from "@/lib/pictures";
import {
  clearDraft,
  forgetEverything,
  loadDraft,
  loadSettings,
  loadTemplate,
  removeTemplate,
  saveDraft,
  saveSettings,
  saveTemplate,
  type Draft,
  type Template,
} from "@/lib/storage";
import { useBatch, type BatchItem } from "@/lib/use-batch";
import { useConversion, type Source } from "@/lib/use-conversion";
import { usePageDrop } from "@/lib/use-page-drop";
import { BatchPanel } from "@/components/forge/batch-panel";
import { InspectPanel } from "@/components/forge/inspect-panel";
import { OptionsPanel } from "@/components/forge/options-panel";
import { OutputPanel } from "@/components/forge/output-panel";
import { ReportDialog } from "@/components/forge/report-dialog";
import { ServerReadDialog } from "@/components/forge/server-read-dialog";
import { SourcePanel } from "@/components/forge/source-panel";
import { SummaryRail } from "@/components/forge/summary-rail";
import { cn } from "@/lib/cn";

const TABS = [
  { id: "output", label: "Result" },
  { id: "inspect", label: "Structure" },
] as const;

type Tab = (typeof TABS)[number]["id"];

interface Notice {
  text: string;
  action?: { label: string; run: () => void };
  /** Gone as soon as the user types, for an offer that is only true until then. */
  untilEdit?: boolean;
}

/** A document whose format only the server can read. Nothing is sent until this is confirmed. */
interface Pending {
  name: string;
  from: Format;
  bytes: Uint8Array;
}

const textSource = (text: string, over: Partial<Source> = {}): Source => ({
  name: "document.md",
  path: "document.md",
  from: "md",
  pictures: [],
  edited: true,
  ...over,
  text,
  bytes: new TextEncoder().encode(text),
});

const fromDraft = (d: Draft): Source => textSource(d.text, { name: d.name, path: d.name, from: d.from });

export function Workbench({ flavors, samples }: { flavors: FlavorData; samples: SampleInfo[] }) {
  const [source, setSource] = useState<Source | null>(null);
  const [to, setTo] = useState<OutputFormat>("docx");
  const [settings, setSettings] = useState<Settings>(() => defaultSettings(flavors));
  const [tab, setTab] = useState<Tab>("output");
  const [region, setRegion] = useState<PageSize>("a4");
  const [template, setTemplate] = useState<Template | null>(null);
  const [remotePictures, setRemotePictures] = useState(false);
  const [pdfAllowed, setPdfAllowed] = useState(false);

  const [pending, setPending] = useState<Pending | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [reporting, setReporting] = useState(false);
  const [showBatch, setShowBatch] = useState(false);
  const batch = useBatch();

  const context = { flavors, region, template, remotePictures };
  const { result, status, retry } = useConversion(
    source, to, settings, context, tab === "inspect", to !== "pdf" || pdfAllowed,
  );

  /* ------------------------------------------------------------------ remembered on this device */

  // After the first paint, because the server cannot know any of it and would draw another page.
  const restored = useRef(false);
  useEffect(() => {
    if (restored.current) return;
    restored.current = true;
    engine.warm();
    setRegion(pageSizeForRegion(navigator.languages));
    setSettings((s) => loadSettings(s, flavors.presets.map((p) => p.id)));
    void loadTemplate().then((t) => t && setTemplate(t));

    const draft = loadDraft();
    const old = draft ? fromDraft(draft) : null;
    const oldTarget = draft?.to && (OUTPUT_FORMATS as readonly string[]).includes(draft.to) ? draft.to : "docx";
    const handed = takeHandoff();
    if (handed && "text" in handed) {
      open(textSource(handed.text), old ? { source: old, to: oldTarget } : null);
      return;
    }
    if (old) {
      setSource(old);
      setTo(oldTarget);
    }
    if (handed) void receive(handed.files);
    // Runs once. What it reads exists only in the browser and only at the start.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!restored.current) return;
    if (source === null || source.text === null) {
      setSaved(null);
      return;
    }
    const { name, from, text } = source;
    const timer = setTimeout(() => {
      const kept = saveDraft({ name, from: from === "html" ? "html" : "md", text, to });
      setSaved(kept ? "Saved on this device" : "Too long to be saved here");
    }, 600);
    return () => clearTimeout(timer);
  }, [source, to]);

  const changeSettings = (next: Settings) => {
    setSettings(next);
    saveSettings(next);
  };

  /* ------------------------------------------------------------------------------- opening things */

  /** Shows another document, offering the way back when typed text would be lost. */
  function open(next: Source, before: { source: Source; to: OutputFormat } | null = unsaved()) {
    setSource(next);
    setTo(defaultTarget(next.from));
    setTab("output");
    setRemotePictures(false);
    setShowBatch(false);
    setNotice(
      before
        ? {
            text: `Opened ${next.name}. It took the place of ${before.source.name}, which you had edited.`,
            action: {
              label: "Undo",
              run: () => {
                setSource(before.source);
                setTo(before.to);
                setNotice(null);
              },
            },
          }
        : null,
    );
  }

  function unsaved() {
    return source?.edited && source.text?.trim() ? { source, to } : null;
  }

  async function receive(dropped: Picked[]) {
    if (dropped.length === 0) return;
    setNotice(null);

    const outer = sortFiles(dropped);
    let sorted = outer;
    try {
      const inside = (await Promise.all(outer.zips.map((z) => unzip(z, outer.zips.length > 1)))).flat();
      if (outer.zips.length > 0) sorted = sortFiles([...dropped.filter((f) => !outer.zips.includes(f)), ...inside]);
    } catch {
      setNotice({ text: "This .zip could not be opened. It may be damaged or protected with a password." });
      return;
    }
    const { documents, pictures, other } = sorted;

    if (documents.length > 1) {
      batch.load(documents, pictures);
      setShowBatch(true);
      const first = formatFromName(documents[0]?.path ?? "");
      if (first) setTo(defaultTarget(first));
      return;
    }
    const [document] = documents;
    if (document) {
      await openFile(document, pictures);
      return;
    }
    if (pictures.length > 0) {
      if (!source) {
        setNotice({ text: "Those are pictures. Open the document they belong to as well, or drop its whole folder." });
        return;
      }
      setSource({ ...source, pictures: [...source.pictures, ...pictures] });
      setNotice({ text: `Added ${pictures.length} picture${pictures.length === 1 ? "" : "s"} to ${source.name}.` });
      return;
    }
    setNotice({
      text: other[0] ? adviceFor(other[0].path) : "There is no document in there that this page can read.",
    });
  }

  async function openFile({ file, path }: Picked, pictures: Picture[]) {
    const from = formatFromName(path);
    if (!from) return;
    const name = path.split("/").pop() ?? path;
    const bytes = new Uint8Array(await file.arrayBuffer());
    const problem = problemWith(name, from, bytes);
    if (problem) {
      setNotice({ text: problem });
      return;
    }
    if (!readInBrowser(from)) {
      setPending({ name, from, bytes });
      return;
    }
    if (!FORMATS[from].text) {
      open({ name, path, from, bytes, text: null, pictures });
      return;
    }
    const { text, notice: encoding } = decodeText(bytes);
    open(textSource(text, { name, path, from, pictures, edited: false }));
    if (encoding) setNotice({ text: encoding });
  }

  const dragging = usePageDrop((files) => void receive(files));

  const editText = (text: string) => {
    if (notice?.untilEdit) setNotice(null);
    if (!source) {
      if (text) setSource(textSource(text));
      return;
    }
    if (!text) {
      clearDraft();
      setSource(null);
      return;
    }
    setSource({ ...source, text, bytes: new TextEncoder().encode(text), edited: true });
  };

  const clear = () => {
    const before = unsaved();
    clearDraft();
    setSource(null);
    setNotice(
      before
        ? {
            text: `Cleared ${before.source.name}.`,
            action: { label: "Undo", run: () => { setSource(before.source); setNotice(null); } },
          }
        : null,
    );
  };

  /* ------------------------------------------------------------------------------------ template */

  const useAsStyle = async (file: File) => {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const problem = problemWith(file.name, "docx", bytes);
    if (problem) {
      setNotice({ text: problem });
      return;
    }
    const next = { name: file.name, bytes };
    setTemplate(next);
    const kept = await saveTemplate(next);
    setNotice({
      text: kept
        ? `New Word files now take their look from ${file.name}. It is kept on this device until you remove it.`
        : `New Word files now take their look from ${file.name}. This browser would not store it, so you will need to choose it again next time.`,
    });
  };

  const forget = () => {
    const before = source;
    void forgetEverything();
    setTemplate(null);
    setSettings(defaultSettings(flavors));
    setSource(null);
    setNotice({
      text: "Your text, options and style file were removed from this device.",
      ...(before
        ? { action: { label: "Bring back the text", run: () => { setSource(before); setNotice(null); } } }
        : {}),
    });
  };

  /* -------------------------------------------------------------------------------------- layout */

  const inBatch = showBatch && batch.items.length > 0;
  const hasText = source !== null && source.bytes.length > 0;

  return (
    <div className="flex flex-col lg:h-[calc(100dvh-3.5rem)]">
      <h1 className="sr-only">Convert Markdown and Word files</h1>
      <Toolbar
        from={inBatch ? null : (source?.from ?? null)}
        to={to}
        onTo={setTo}
        tab={inBatch || !hasText ? null : tab}
        onTab={setTab}
      />

      {notice ? (
        <div role="status" className="rule-b flex shrink-0 items-start gap-3 bg-accent-wash px-4 py-2.5">
          <p className="text-[12px] leading-relaxed text-ink">
            {notice.text}{" "}
            {notice.action ? (
              <button
                type="button"
                onClick={notice.action.run}
                className="font-medium text-accent underline underline-offset-2"
              >
                {notice.action.label}
              </button>
            ) : null}
          </p>
          <button
            type="button"
            onClick={() => setNotice(null)}
            aria-label="Dismiss"
            className="ml-auto grid h-6 w-6 shrink-0 place-items-center rounded-chip text-ink-muted hover:text-ink"
          >
            <X size={11} />
          </button>
        </div>
      ) : null}

      {/*
       * Two layouts. At lg and above, a fixed-height workbench whose panes scroll on their own.
       * Below it the panes stack and the page scrolls, and a pane with nothing in it is left out:
       * on a phone an empty result would fill the screen under the box one is meant to type in.
       */}
      <div className="grid min-h-0 grid-cols-1 lg:flex-1 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)_280px]">
        {inBatch ? (
          <section className="rule-b flex h-[70dvh] flex-col overflow-hidden lg:col-span-2 lg:h-auto lg:min-h-0 lg:border-b-0">
            <BatchPanel
              items={batch.items}
              running={batch.running}
              to={to}
              onRun={() => void batch.run(to, settings, context)}
              onStop={batch.stop}
              onOpen={(item: BatchItem) => {
                void openFile(item, batch.pictures).then(() =>
                  setNotice((n) => n ?? { text: `Opened ${item.path}.`, action: { label: "Back to the list", run: () => { setShowBatch(true); setNotice(null); } } }),
                );
              }}
              onClose={() => {
                batch.clear();
                setShowBatch(false);
              }}
            />
          </section>
        ) : (
          <>
            <section
              aria-label="Your document"
              className={cn(
                "rule-b flex flex-col overflow-hidden lg:h-auto lg:min-h-0 lg:border-b-0 lg:border-r lg:border-rule",
                hasText ? "h-[340px]" : "h-[calc(100dvh-7.5rem)] min-h-[420px]",
              )}
            >
              <SourcePanel
                source={source}
                samples={samples}
                saved={saved}
                onFiles={(files) => void receive(files)}
                onText={editText}
                onPasted={(usePlainText) =>
                  setNotice({
                    text: "The formatting you pasted was turned into Markdown.",
                    action: { label: "Use plain text instead", run: () => { usePlainText(); setNotice(null); } },
                    untilEdit: true,
                  })
                }
                onClear={clear}
              />
            </section>

            <section
              aria-label="The result"
              className={cn(
                "rule-b h-[70dvh] min-h-[420px] flex-col overflow-hidden bg-surface lg:flex lg:h-auto lg:min-h-0 lg:border-b-0",
                hasText ? "flex" : "hidden",
              )}
            >
              {tab === "output" || !hasText ? (
                <OutputPanel
                  result={result}
                  status={status}
                  to={to}
                  source={source}
                  pdfAllowed={pdfAllowed}
                  onAllowPdf={() => setPdfAllowed(true)}
                  remotePictures={remotePictures}
                  onAllowRemotePictures={() => setRemotePictures(true)}
                  onRetry={retry}
                  onReport={() => setReporting(true)}
                />
              ) : (
                <InspectPanel document={result?.document} />
              )}
            </section>
          </>
        )}

        <section
          aria-label="Options"
          className={cn(
            "flex-col overflow-hidden lg:flex lg:min-h-0 lg:border-l lg:border-rule",
            hasText || inBatch ? "flex" : "hidden",
          )}
        >
          <OptionsPanel
            from={inBatch ? null : (source?.from ?? null)}
            to={to}
            settings={settings}
            flavors={flavors}
            region={region}
            template={template}
            onChange={changeSettings}
            onTemplate={(file) => void useAsStyle(file)}
            onRemoveTemplate={() => {
              setTemplate(null);
              void removeTemplate();
            }}
            onForget={forget}
          />
        </section>
      </div>

      {inBatch || !hasText || status.kind === "error" ? null : (
        <div className="flex shrink-0 flex-col lg:max-h-[38vh]">
          <SummaryRail result={result} status={status} onReport={() => setReporting(true)} />
        </div>
      )}

      {dragging ? (
        <div className="pointer-events-none fixed inset-0 z-50 grid place-items-center bg-paper/80 p-6 backdrop-blur-sm">
          <p className="rounded-panel border border-dashed border-accent bg-surface px-8 py-6 text-[15px] text-ink">
            Drop it to open it
          </p>
        </div>
      ) : null}

      {pending ? (
        <ServerReadDialog
          {...pending}
          onCancel={() => setPending(null)}
          onDone={(next) => {
            setPending(null);
            open(next);
          }}
        />
      ) : null}

      {reporting ? (
        <ReportDialog
          input={{
            from: source?.from ?? null,
            to,
            findings: result?.findings ?? [],
            failed: status.kind === "error",
          }}
          onClose={() => setReporting(false)}
        />
      ) : null}
    </div>
  );
}

/** The files in an archive, labelled by their path in it. */
async function unzip(zip: Picked, severalZips: boolean): Promise<Picked[]> {
  const bytes = new Uint8Array(await zip.file.arrayBuffer());
  const { files } = await engine.run({ kind: "unzip", bytes });
  const prefix = severalZips ? `${zip.path.replace(/\.zip$/i, "")}/` : "";
  return Object.entries(files)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([path, content]) => ({
      path: `${prefix}${path.replace(/\\/g, "/")}`,
      file: new File([content as Uint8Array<ArrayBuffer>], path.split("/").pop() ?? path),
    }));
}

function Toolbar({
  from,
  to,
  onTo,
  tab,
  onTab,
}: {
  from: Format | null;
  to: OutputFormat;
  onTo: (f: OutputFormat) => void;
  /** Null when there is no result to look at in two ways. */
  tab: Tab | null;
  onTab: (t: Tab) => void;
}) {
  return (
    <div className="rule-b flex min-h-11 shrink-0 flex-wrap items-center gap-x-3 gap-y-1 bg-surface px-3 py-1.5">
      <div className="flex items-center gap-2">
        <span className="text-[12px] text-ink-muted">{from ? FORMATS[from].label : "Convert"}</span>
        <ArrowRight size={11} className="text-ink-faint" aria-label="to" />
        <div role="group" aria-label="Convert to" className="flex items-center gap-px rounded-chip bg-sunken p-0.5">
          {OUTPUT_FORMATS.map((f) => (
            <button
              key={f}
              type="button"
              aria-pressed={to === f}
              onClick={() => onTo(f)}
              className={cn(
                "rounded-chip px-2.5 py-1 text-[12px] transition-colors",
                to === f ? "bg-accent text-accent-ink" : "text-ink-muted hover:bg-surface hover:text-ink",
              )}
            >
              {FORMATS[f].label}
            </button>
          ))}
        </div>
      </div>

      {tab ? (
        <div className="ml-auto flex items-center gap-px">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              aria-pressed={tab === t.id}
              onClick={() => onTab(t.id)}
              className={cn(
                "relative px-2.5 py-1.5 text-[12px] transition-colors",
                tab === t.id ? "text-ink" : "text-ink-muted hover:text-ink",
              )}
            >
              {t.label}
              {tab === t.id ? (
                <span className="absolute inset-x-2 -bottom-px h-0.5 rounded-chip bg-accent" />
              ) : null}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
