"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ArrowLeft, FileText, X } from "@phosphor-icons/react";
import { Checks } from "@/components/converter/checks";
import { Dock, type DockSheet } from "@/components/converter/dock";
import { ReportDialog, SendDialog } from "@/components/converter/dialogs";
import { Options } from "@/components/converter/options";
import { Several } from "@/components/converter/several";
import { Failure, PageTools, Pages, TextResult, Waiting, WordPages, picturesOf, type Paper } from "@/components/converter/stage";
import { Start } from "@/components/converter/start";
import { Styles, styleName } from "@/components/converter/styles";
import { TextSheet } from "@/components/converter/text-sheet";
import { HOME_EVENT, SiteNav } from "@/components/site/nav";
import { Button, IconButton, Segments, pillClass } from "@/components/ui/button";
import { checksOf, type Check } from "@/lib/checks";
import { copyRich } from "@/lib/clipboard";
import type { SampleInfo } from "@/lib/data";
import { downloadBlob } from "@/lib/download";
import { engine } from "@/lib/engine";
import type { Picked } from "@/lib/files";
import {
  FORMATS,
  OUTPUT_FORMATS,
  PICKER_ACCEPT,
  defaultSettings,
  defaultTarget,
  formatFromName,
  pageSizeForRegion,
  readInBrowser,
  withExtension,
  type FlavorData,
  type Format,
  type Look,
  type OutputFormat,
  type PageSize,
  type Settings,
} from "@/lib/formats";
import { adviceFor, decodeText, problemWith, sortFiles } from "@/lib/intake";
import type { Picture } from "@/lib/pictures";
import { frameDocument } from "@/lib/preview";
import { problemsInText, type TextProblem } from "@/lib/paste-help";
import type { Pasted } from "@/lib/read-paste";
import {
  clearDraft,
  isWorking,
  loadDraft,
  loadSettings,
  loadTemplate,
  removeTemplate,
  saveDraft,
  saveSettings,
  saveTemplate,
  setWorking,
  type Draft,
  type Template,
} from "@/lib/storage";
import { glide } from "@/lib/transition";
import { useBatch, zipBatch } from "@/lib/use-batch";
import { useConversion, type Conversion, type Source } from "@/lib/use-conversion";
import { useFiles } from "@/lib/use-files";
import { usePageDrop } from "@/lib/use-page-drop";
import { cn } from "@/lib/cn";

interface Notice {
  text: string;
  action?: { label: string; run: () => void };
  /** Gone as soon as the person types, for an offer that is only true until then. */
  untilEdit?: boolean;
}

/** A document only the server can read. Nothing is sent until this is confirmed. */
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
const targetOf = (d: Draft): OutputFormat =>
  d.to && (OUTPUT_FORMATS as readonly string[]).includes(d.to) ? d.to : defaultTarget(d.from);

/** `children` is what stands below the start screen, and goes when a document is open. */
export function Converter({ flavors, samples, children }: { flavors: FlavorData; samples: readonly SampleInfo[]; children: ReactNode }) {
  const [source, setSource] = useState<Source | null>(null);
  const [to, setTo] = useState<OutputFormat>("docx");
  const [settings, setSettings] = useState<Settings>(() => defaultSettings(flavors));
  const [region, setRegion] = useState<PageSize>("a4");
  const [template, setTemplate] = useState<Template | null>(null);
  const [remotePictures, setRemotePictures] = useState(false);
  const [blockedPictures, setBlockedPictures] = useState(0);
  const [view, setView] = useState<"code" | "preview">("code");
  /** On a phone, where only one of the two fits. */
  const [side, setSide] = useState<"text" | "result">("result");
  const [zoom, setZoom] = useState(1);
  const [paper, setPaper] = useState<Paper>("dark");
  const [sheet, setSheet] = useState<DockSheet>(null);

  /** Problems in the text that the person has decided about. */
  const [accepted, setAccepted] = useState<readonly TextProblem["kind"][]>([]);
  /** For this document only. The option of the same name is for all of them. */
  const [keepsLines, setKeepsLines] = useState(false);

  const [pending, setPending] = useState<Pending | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [unfinished, setUnfinished] = useState<Draft | null>(null);
  const [isReporting, setIsReporting] = useState(false);
  const [isBatchShown, setIsBatchShown] = useState(false);
  const batch = useBatch();

  const context = { flavors, region, template, remotePictures };
  const applied = useMemo(() => (keepsLines ? { ...settings, keepLineBreaks: true } : settings), [settings, keepsLines]);
  const { result, status, retry } = useConversion(source, to, applied, context, false, true);

  /** Whoever clicked Download or Copy while the last change was still being worked in. */
  const waiting = useRef<((r: Conversion | null) => void)[]>([]);
  const settle = (r: Conversion | null) => waiting.current.splice(0).forEach((done) => done(r));
  useEffect(() => {
    if (status.kind !== "converting") settle(status.kind === "ok" ? result : null);
  }, [status, result]);
  const latest = async (): Promise<Conversion> => {
    const r = status.kind === "ok" ? result : await new Promise<Conversion | null>((done) => waiting.current.push(done));
    if (!r) throw new Error("There is no result to take.");
    return r;
  };

  /* ------------------------------------------------------------------ remembered on this device */

  // After the first paint, because the server cannot know any of it and would draw another page.
  const isRestored = useRef(false);
  useEffect(() => {
    if (isRestored.current) return;
    isRestored.current = true;
    setRegion(pageSizeForRegion(navigator.languages));
    setSettings((s) => loadSettings(s, flavors.presets.map((p) => p.id)));
    if (localStorage.getItem("markforge-paper") === "white") setPaper("white");
    void loadTemplate().then((t) => t && setTemplate(t));
    const draft = loadDraft();
    if (draft && isWorking()) {
      setSource(fromDraft(draft));
      setTo(targetOf(draft));
    } else {
      setUnfinished(draft);
    }
  }, [flavors]);

  // The engine is about a megabyte. It loads once the page has nothing better to do.
  useEffect(() => {
    const timer = setTimeout(() => engine.warm(), 1200);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (!isRestored.current) return;
    setWorking(source !== null && source.text !== null);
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

  const unsaved = () => (source?.edited && source.text?.trim() ? { source, to } : null);

  /** Shows another document, offering the way back when typed text would be lost. */
  function open(next: Source, before: { source: Source; to: OutputFormat } | null = unsaved(), said: Notice | null = null, target = defaultTarget(next.from)) {
    settle(null);
    glide(() => {
      setSource(next);
      setTo(target);
      setView("code");
      setSide("result");
      setZoom(1);
      setSheet(null);
      setRemotePictures(false);
      setIsBatchShown(false);
      setUnfinished(null);
      setAccepted([]);
      setKeepsLines(false);
      setNotice(
        before
          ? {
              text: `Opened ${next.name} in place of ${before.source.name}, which you had edited.`,
              action: {
                label: "Undo",
                run: () => {
                  setSource(before.source);
                  setTo(before.to);
                  setNotice(null);
                },
              },
            }
          : said,
      );
    });
  }

  function openText({ text, plain }: Pasted) {
    open(
      textSource(text),
      null,
      plain === undefined
        ? null
        : {
            text: "The formatting you pasted became Markdown.",
            action: { label: "Use plain text", run: () => { setSource(textSource(plain)); setNotice(null); } },
            untilEdit: true,
          },
    );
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

    if (documents.length > 1 || (isBatchShown && documents.length > 0)) {
      const kept = isBatchShown ? batch.items.filter((i) => !documents.some((d) => d.path === i.path)) : [];
      batch.load([...kept, ...documents], isBatchShown ? [...batch.pictures, ...pictures] : pictures);
      const first = formatFromName(documents[0]?.path ?? "");
      glide(() => {
        if (first && !isBatchShown) setTo(defaultTarget(first));
        setSheet(null);
        setIsBatchShown(true);
      });
      return;
    }
    const [document] = documents;
    if (document) {
      batch.clear();
      await openFile(document, pictures);
      return;
    }
    if (pictures.length > 0) {
      if (!source) {
        setNotice({ text: "Add the document these pictures belong to, or drop its whole folder." });
        return;
      }
      setSource({ ...source, pictures: [...source.pictures, ...pictures] });
      setNotice({ text: `Added ${pictures.length} picture${pictures.length === 1 ? "" : "s"} to ${source.name}.` });
      return;
    }
    setNotice({ text: other[0] ? adviceFor(other[0].path) : "There is no document in there that can be opened here." });
  }

  async function openFile({ file, path }: Picked, pictures: Picture[], target?: OutputFormat) {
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
      open({ name, path, from, bytes, text: null, pictures }, unsaved(), null, target);
      return;
    }
    const { text, notice: encoding } = decodeText(bytes);
    open(textSource(text, { name, path, from, pictures, edited: false }), unsaved(), encoding ? { text: encoding } : null, target);
  }

  const openSample = async (s: SampleInfo) => {
    const res = await fetch(`/markforge/samples/${s.file}`).catch(() => null);
    if (!res?.ok) {
      setNotice({ text: "The example could not be loaded. Check your connection and try again." });
      return;
    }
    await openFile({ file: new File([await res.arrayBuffer()], s.file), path: s.file }, []);
  };

  const files = useFiles(PICKER_ACCEPT, (picked) => void receive(picked));
  const isDragging = usePageDrop((dropped) => void receive(dropped));

  const editText = (text: string) => {
    if (notice?.untilEdit) setNotice(null);
    if (source) setSource({ ...source, text, bytes: new TextEncoder().encode(text), edited: true });
  };

  /* ------------------------------------------------------------------------------------- leaving */

  const startOver = () => {
    const before = unsaved();
    glide(() => {
      clearDraft();
      setSource(null);
      setSheet(null);
      batch.clear();
      setIsBatchShown(false);
      setNotice(
        before
          ? {
              text: `Closed ${before.source.name}.`,
              action: { label: "Undo", run: () => { setSource(before.source); setTo(before.to); setNotice(null); } },
            }
          : null,
      );
    });
    window.scrollTo(0, 0);
  };

  /** The logo goes to the beginning and keeps the document for later. */
  const goHome = useRef(() => {});
  useEffect(() => {
    goHome.current = () => {
      glide(() => {
        setUnfinished(source?.text?.trim() ? { name: source.name, from: source.from === "html" ? "html" : "md", text: source.text, to } : null);
        setSource(null);
        setSheet(null);
        batch.clear();
        setIsBatchShown(false);
        setNotice(null);
      });
      window.scrollTo(0, 0);
    };
  });
  useEffect(() => {
    const go = () => goHome.current();
    window.addEventListener(HOME_EVENT, go);
    return () => window.removeEventListener(HOME_EVENT, go);
  }, []);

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
    setSheet(null);
    const kept = await saveTemplate(next);
    setNotice({
      text: kept
        ? `Your Word files now look like ${file.name}. It is kept on this device until you remove it.`
        : `Your Word files now look like ${file.name}. This browser would not keep it, so choose it again next time.`,
    });
  };

  const dropStyle = () => {
    setTemplate(null);
    void removeTemplate();
  };

  /* ------------------------------------------------------------------------------- several files */

  const runBatch = useRef(() => {});
  useEffect(() => {
    runBatch.current = () => void batch.run(to, settings, context);
  });
  useEffect(() => {
    if (!isBatchShown || batch.version === 0) return;
    // A moment, so that changing three options converts everything once.
    const timer = setTimeout(() => runBatch.current(), 250);
    return () => clearTimeout(timer);
  }, [isBatchShown, batch.version, to, settings, template]);

  const downloadAll = async () => {
    const zip = await zipBatch(batch.items);
    downloadBlob("converted.zip", zip as Uint8Array<ArrayBuffer>, "application/zip");
  };

  /* ---------------------------------------------------------------------------------- the screen */

  const offeredFor = (from: Format | null) => OUTPUT_FORMATS.filter((f) => f !== from || f === to);
  const setTarget = (next: OutputFormat) => {
    setTo(next);
    setSheet(null);
    setView(next === "html" ? "preview" : "code");
  };
  const optionsSheet = (from: Format | null) =>
    sheet === "options" ? (
      <Options
        from={from}
        to={to}
        settings={settings}
        flavors={flavors}
        region={region}
        hasTemplate={template !== null}
        hasPictures={(result?.assets.length ?? 0) > 0 || settings.markdown.images !== "files"}
        onChange={changeSettings}
        onClose={() => setSheet(null)}
        className="absolute bottom-[92px] right-4 max-h-[min(640px,calc(100%-110px))] w-[372px] overflow-y-auto px-6 py-5 text-[15px] max-md:inset-x-3 max-md:bottom-[82px] max-md:w-auto"
      />
    ) : null;

  const overlays = (
    <>
      {files.inputs}
      {notice ? <Toast notice={notice} onClose={() => setNotice(null)} /> : null}
      {isDragging ? (
        <div className="pointer-events-none fixed inset-0 z-50 grid place-items-center bg-veil backdrop-blur-[3px]">
          <p className="rounded-[28px] bg-sheet px-10 py-7 text-[20px] font-bold shadow-floating">Drop it to open it</p>
        </div>
      ) : null}
      {pending ? (
        <SendDialog
          {...pending}
          onCancel={() => setPending(null)}
          onDone={(next) => {
            setPending(null);
            open(next);
          }}
        />
      ) : null}
      {isReporting ? (
        <ReportDialog
          input={{ from: source?.from ?? null, to, findings: result?.findings ?? [], failed: status.kind === "error" }}
          onClose={() => setIsReporting(false)}
        />
      ) : null}
    </>
  );

  if (isBatchShown && batch.items.length > 0) {
    const isDone = !batch.running && batch.items.some((i) => i.state === "done");
    return (
      <div className="relative flex h-dvh flex-col overflow-hidden">
        <SiteNav />
        <Several
          items={batch.items}
          to={to}
          onAdd={files.openFiles}
          onView={(item) => void openFile(item, batch.pictures, to === item.from ? undefined : to)}
        />
        <div className="pointer-events-none absolute inset-0 [&>*]:pointer-events-auto">
          {optionsSheet(null)}
          <Dock
            to={to}
            offered={OUTPUT_FORMATS}
            style={null}
            open={sheet}
            isReady={isDone}
            copyLabel={null}
            downloadLabel={isDone ? "Download all" : "Working"}
            onTo={setTarget}
            onOpen={setSheet}
            onCopy={() => Promise.resolve()}
            onDownload={downloadAll}
            className="absolute bottom-6 left-1/2 w-max -translate-x-1/2 max-md:bottom-3.5"
          />
        </div>
        {overlays}
      </div>
    );
  }

  if (!source) {
    return (
      <>
        <SiteNav />
        <main id="main">
          <Start
            samples={samples}
            unfinished={unfinished ? (unfinished.name === "document.md" ? "your last text" : unfinished.name) : null}
            onText={openText}
            onSample={(s) => void openSample(s)}
            onOpenFile={files.openFiles}
            onResume={() => {
              if (!unfinished) return;
              const target = targetOf(unfinished);
              open(fromDraft(unfinished), null);
              setTo(target);
            }}
          />
          {children}
        </main>
        {overlays}
      </>
    );
  }

  // A result of the last format stays in sight while the next one is made, and is not the result.
  const isCurrent = result !== null && result.to === to;
  const { checks, remarks } = checksOf(isCurrent ? result.findings : [], to);
  const isText = to === "md" || to === "html";
  const problems = (source.from === "md" && source.text ? problemsInText(source.text) : [])
    // Taken out on the way, so there is nothing to say.
    .filter((p) => !(p.kind === "marks" && (settings.tidyAssistant || accepted.includes("marks"))));
  const noted = problems.filter((p) => !accepted.includes(p.kind));
  const isEmpty = source.bytes.length === 0 || source.text?.trim() === "";
  const isFromBatch = batch.items.length > 0;
  const backToBatch = () =>
    glide(() => {
      settle(null);
      setSource(null);
      setSheet(null);
      setNotice(null);
      setIsBatchShown(true);
    });
  const remote = Math.max(blockedPictures, countOf(result, "MF-IMAGE-0002"));
  const missing = countOf(result, "MF-IMAGE-0001");
  const progress = status.kind === "converting" && status.progress ? status.progress.received / status.progress.total : null;

  return (
    <div className="flex h-dvh flex-col overflow-hidden">
      <SiteNav />
      <main id="main" className="relative flex min-h-0 flex-1 gap-6 px-7 max-lg:flex-col max-lg:gap-3 max-lg:px-0">
        <h1 className="sr-only">Converting {source.name}</h1>

        <div className="flex items-center justify-center gap-2 px-3 lg:hidden">
          <Segments
            label="Show"
            value={side}
            options={[
              { value: "text", label: source.text === null ? "Original" : "Your text" },
              { value: "result", label: "Result" },
            ]}
            onChange={setSide}
            className="bg-sheet shadow-raised"
          />
        </div>

        {source.text !== null ? (
          <TextSheet
            source={{ ...source, text: source.text }}
            saved={saved}
            problems={noted}
            onDismiss={(kind) => setAccepted((all) => [...all, kind])}
            onText={editText}
            onPasted={(usePlainText) =>
              setNotice({
                text: "The formatting you pasted became Markdown.",
                action: { label: "Use plain text", run: () => { usePlainText(); setNotice(null); } },
                untilEdit: true,
              })
            }
            onCleaned={editText}
            onKeepLines={() => {
              setKeepsLines(true);
              setAccepted((all) => [...all, "lost"]);
            }}
            onOpenFile={files.openFiles}
            onOpenFolder={files.openFolder}
            onTidyMarkdown={() => setTarget("md")}
            onStartOver={startOver}
            className={cn("mb-7 w-[36%] min-w-[330px] max-w-[540px] max-lg:mx-3 max-lg:mb-3 max-lg:w-auto max-lg:min-w-0 max-lg:max-w-none max-lg:flex-1", side === "result" && "max-lg:hidden")}
          />
        ) : (
          <Original source={source} paper={paper} onOpenFile={files.openFiles} onStartOver={startOver} className={cn(side === "result" && "max-lg:hidden")} />
        )}

        <section aria-label="Your result" className={cn("relative flex min-w-0 flex-1 flex-col", side === "text" && "max-lg:hidden")}>
          <div className="relative z-20 flex min-h-[60px] shrink-0 items-center justify-center gap-3 pb-2 max-md:justify-start max-lg:px-3">
            {isFromBatch ? (
              <button type="button" onClick={backToBatch} className={cn(pillClass, "shrink-0 max-md:min-h-11", isText ? "" : "md:absolute md:left-0 md:top-3")}>
                <ArrowLeft size={16} weight="bold" />
                All {batch.items.length} files
              </button>
            ) : null}
            {isEmpty || status.kind === "error" ? null : (
              <Checks
                isWorking={!isCurrent || status.kind === "converting"}
                progress={progress === null ? null : progress < 1 ? `Getting your PDF ready: ${Math.round(progress * 100)}%` : "Making your PDF"}
                textProblem={sayProblems(problems, noted.length > 0)}
                checks={to === "pdf" && template ? [templateNote(template.name), ...checks] : checks}
                remarks={remarks}
                onFix={(apply) => changeSettings(apply(settings))}
                onReport={() => setIsReporting(true)}
                onShowText={() => setSide("text")}
                side={isText ? "left" : "center"}
                className={isText ? "mr-auto" : ""}
              />
            )}
            {isText && isCurrent ? (
              <Segments
                label="Show the result as"
                value={view}
                options={[
                  { value: "code", label: to === "md" ? "Markdown" : "Code" },
                  { value: "preview", label: "Preview" },
                ]}
                onChange={setView}
                className="bg-sheet shadow-raised"
              />
            ) : null}
          </div>

          {remote > 0 && !remotePictures ? (
            <Strip>
              {remote === 1 ? "One picture is on the web and not shown." : `${remote} pictures are on the web and not shown.`} Loading contacts the site it is on.
              <Button className="min-h-9 px-3 text-action" onClick={() => setRemotePictures(true)}>Load</Button>
            </Strip>
          ) : null}
          {missing > 0 ? (
            <Strip>
              {missing === 1 ? "One picture was not found." : `${missing} pictures were not found.`} Drop {missing === 1 ? "it" : "them"} or the whole folder here.
            </Strip>
          ) : null}

          {isEmpty ? (
            <p className="grid flex-1 place-items-center pb-32 text-muted">Your document appears here</p>
          ) : status.kind === "error" ? (
            <Failure status={status} onRetry={retry} onReport={() => setIsReporting(true)} />
          ) : to === "docx" || to === "pdf" ? (
            <Pages to={to} result={result} source={source} settings={applied} context={context} paper={paper} zoom={zoom} />
          ) : result && result.text !== null ? (
            <TextResult result={result} source={source} view={view} remotePictures={remotePictures} onBlocked={setBlockedPictures} />
          ) : (
            <Waiting />
          )}

          {sheet === "styles" ? (
            <Styles
              source={source}
              settings={applied}
              context={to === "pdf" ? { ...context, template: null } : context}
              canMatchFile={to === "docx"}
              onLook={(look: Look) => {
                if (template && to === "docx") dropStyle();
                changeSettings({ ...settings, docx: { ...settings.docx, look } });
                setSheet(null);
              }}
              onTemplate={(file) => void useAsStyle(file)}
              onRemoveTemplate={() => {
                dropStyle();
                setSheet(null);
              }}
              onClose={() => setSheet(null)}
              className="absolute bottom-[92px] left-1/2 max-w-full -translate-x-1/2 p-4 max-md:inset-x-3 max-md:bottom-[82px] max-md:translate-x-0"
            />
          ) : null}
          {optionsSheet(source.from)}
          <Dock
            to={to}
            offered={offeredFor(source.from)}
            style={to === "docx" || to === "pdf" ? styleName(settings, to === "docx" ? template : null) : null}
            open={sheet}
            isReady={isCurrent && status.kind !== "error"}
            copyLabel={to === "md" ? "Copy Markdown" : to === "html" ? "Copy code" : "Copy"}
            downloadLabel={isCurrent && result.assets.length > 0 ? "Download .zip" : "Download"}
            leadsWithCopy={to === "md"}
            onTo={setTarget}
            onOpen={setSheet}
            onCopy={() => copy(latest(), source)}
            onDownload={async () => download(await latest(), fileNameFor(source))}
            className="absolute bottom-6 left-1/2 w-max -translate-x-1/2 max-md:bottom-3.5"
          />
          {(to === "docx" || to === "pdf") && isCurrent ? (
            <PageTools
              zoom={zoom}
              paper={to === "docx" ? paper : null}
              onZoom={setZoom}
              onPaper={(next) => {
                setPaper(next);
                localStorage.setItem("markforge-paper", next);
              }}
              className="absolute right-0 top-2 z-10 max-lg:right-3 max-md:hidden"
            />
          ) : null}
        </section>
      </main>
      {overlays}
    </div>
  );
}

const countOf = (result: Conversion | null, code: string): number =>
  (result?.findings ?? []).filter((f) => f.code === code).reduce((n, f) => n + f.count, 0);

const Strip = ({ children }: { children: ReactNode }) => (
  <p className="z-10 mx-auto mb-3 flex max-w-[620px] shrink-0 flex-wrap items-center gap-x-2 rounded-[20px] bg-sheet px-5 py-2 text-[15px] shadow-raised">{children}</p>
);

/** The opened Word file as its own pages, or for other files only what it is. */
function Original({ source, paper, onOpenFile, onStartOver, className }: { source: Source; paper: Paper; onOpenFile: () => void; onStartOver: () => void; className?: string }) {
  const isDrawn = source.from === "docx";
  return (
    <section
      aria-label="The original"
      className={cn("moves-text flex min-h-0 flex-col max-lg:flex-1", isDrawn ? "w-[44%] max-w-[760px] max-lg:w-auto max-lg:max-w-none" : "w-[340px] max-lg:w-auto", className)}
    >
      <div className="flex min-h-[60px] shrink-0 items-center gap-1 pb-2 max-lg:px-3">
        <span className={cn(pillClass, "min-w-0")} title={source.name}>
          <FileText size={17} weight="bold" className="shrink-0" />
          <span className="truncate">{source.name}</span>
        </span>
        <Button className="ml-auto px-3 max-md:hidden" onClick={onOpenFile}>Open another</Button>
        <IconButton label="Start over" className="max-md:ml-auto" onClick={onStartOver}><X size={18} weight="bold" /></IconButton>
      </div>
      {isDrawn ? (
        <WordPages bytes={source.bytes} title="The original Word file" paper={paper} />
      ) : (
        <p className="rounded-3xl bg-sheet p-6 text-muted shadow-raised max-lg:mx-3">
          Our server read this {FORMATS[source.from].label} file and did not keep it. Everything from here on happens on your device.
        </p>
      )}
    </section>
  );
}

function Toast({ notice, onClose }: { notice: Notice; onClose: () => void }) {
  // It covers part of the page, so it goes by itself. Longer when there is something to click.
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });
  useEffect(() => {
    const timer = setTimeout(() => close.current(), notice.action ? 20_000 : 10_000);
    return () => clearTimeout(timer);
  }, [notice]);
  return (
    <div role="status" className="rise fixed left-1/2 top-[70px] z-50 flex w-max max-w-[min(660px,calc(100vw-24px))] -translate-x-1/2 items-center gap-1 rounded-[24px] bg-sheet py-1.5 pl-6 pr-1.5 shadow-floating">
      <p className="py-1.5">{notice.text}</p>
      {notice.action ? (
        <Button className="px-4 text-action" onClick={notice.action.run}>
          {notice.action.label.startsWith("Back") ? <ArrowLeft size={17} weight="bold" /> : null}
          {notice.action.label}
        </Button>
      ) : null}
      <IconButton label="Close this message" onClick={onClose}><X size={16} weight="bold" /></IconButton>
    </div>
  );
}

/* --------------------------------------------------------------------------- taking it away */

async function download(result: Conversion, name: string): Promise<void> {
  const file = withExtension(name, FORMATS[result.to].ext);
  if (result.assets.length === 0) {
    downloadBlob(file, result.bytes as Uint8Array<ArrayBuffer>, FORMATS[result.to].mime);
    return;
  }
  const files = { [file]: result.bytes, ...Object.fromEntries(result.assets.map((a) => [a.path, a.bytes])) };
  const zip = await engine.run({ kind: "zip", files });
  downloadBlob(withExtension(name, "zip"), zip as Uint8Array<ArrayBuffer>, "application/zip");
}

/** Pasted text has no name, so its first heading serves. */
function fileNameFor({ name, text }: Source): string {
  if (name !== "document.md" || !text) return name;
  const heading = /^ {0,3}#{1,3} +(.+?)#*\s*$/m.exec(text)?.[1] ?? "";
  const words = heading.replace(/[*_`~$[\]()]/g, "").replace(/[\\/:?"<>|.\s\u0000-\u001f]+/g, " ").trim().slice(0, 60).trim();
  return words ? `${words}.md` : name;
}

/** The badge, and what is behind it. The note itself is beside the text. */
function sayProblems(problems: readonly TextProblem[], isNoted: boolean): { short: string; help: string; isNoted: boolean } | null {
  const [first] = problems;
  if (!first) return null;
  const say = {
    marks: { short: "Citation marks in your text", help: "An AI chat left citation marks in your text, and they show up in your file. The note under your text can remove them." },
    lost: { short: "No headings or tables found", help: "Your text has no headings, lists or tables, which often happens when it is selected and copied. In an AI chat, use the copy button under the answer, then paste again." },
  };
  return problems.length === 1
    ? { ...say[first.kind], isNoted }
    : { short: "2 problems in your text", help: problems.map((p) => say[p.kind].help).join(" "), isNoted };
}

const templateNote = (name: string): Check => ({
  text: `This PDF does not look like ${name}. A PDF can only use one of our styles. For your own, download the Word file and save it as a PDF in Word.`,
  finding: { code: "template", severity: "info", lossy: false, degraded: true, message: "template", places: [], count: 1 },
});

/** Text as text. A Word file or a PDF as formatted text, for Word, Outlook or Google Docs. */
async function copy(latest: Promise<Conversion>, source: Source): Promise<void> {
  const result = await latest;
  if (result.text !== null) return navigator.clipboard.writeText(result.text);
  const html = async (): Promise<string> => {
    const out = await engine.run({
      kind: "convert",
      bytes: source.bytes,
      ...(source.document ? { document: source.document } : {}),
      from: source.from as "md" | "docx" | "html",
      to: "html",
      path: source.path,
      options: { html: { fullDocument: false } },
    });
    return (await frameDocument(new TextDecoder().decode(out.bytes), { ...picturesOf(result, source), remotePictures: true })).srcdoc;
  };
  return copyRich(html(), source.text ?? "");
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
