"use client";

import { useEffect, useMemo, useState } from "react";
import { Check, Copy, DownloadSimple, FileText, FolderOpen, LockSimple, Plus, SlidersHorizontal, X } from "@phosphor-icons/react";
import { SiteFooter } from "@/components/site/footer";
import { SiteNav } from "@/components/site/nav";
import { Choice } from "@/components/ui/choice";
import { Button, IconButton, Segments, pillClass } from "@/components/ui/button";
import { Popover } from "@/components/ui/popover";
import type { AgentifySampleDoc, TargetSummary } from "@/lib/data";
import { downloadBlob } from "@/lib/download";
import { engine } from "@/lib/engine";
import type { Picked } from "@/lib/files";
import { glide } from "@/lib/transition";
import { traceSegments, useCompile, type CompileSource } from "@/lib/use-compile";
import { useFiles } from "@/lib/use-files";
import { usePageDrop } from "@/lib/use-page-drop";
import { cn } from "@/lib/cn";

const READABLE = /\.(md|markdown|html?|docx)$/i;
const NOISE = /(^|\/)(node_modules|\.git)\//;

/** The two that people mean when they ask for agent files. The others are offered beside them. */
const DEFAULT_TARGETS = ["agents-md", "claude-md"];
const NAME: Record<string, string> = {
  "agents-md": "AGENTS.md",
  "claude-md": "CLAUDE.md",
  "claude-skills": "Skills",
  "claude-commands": "Commands",
};
const CATEGORY: Record<string, string> = {
  constraint: "Rule", invariant: "Rule", command: "Command", convention: "Convention", decision: "Decision", definition: "Definition",
};

interface Unit {
  id: string;
  category: string;
  text: string;
  rationale?: string;
  sources: { path: string }[];
  conflictsWith?: string[];
}
interface TracedFile {
  path: string;
  sections: { sentences: { start: number; end: number; unitIds: string[] }[] }[];
}

const isEveryday = (id: string): boolean => DEFAULT_TARGETS.includes(id);

/** Which file it is, when several are all called SKILL.md: the folder says it. */
function tabName(path: string): string {
  const parts = path.split("/");
  const file = parts.pop() ?? path;
  return file === "SKILL.md" ? (parts.pop() ?? file) : file;
}

export function AgentFiles({ targets, sample }: { targets: readonly TargetSummary[]; sample: readonly AgentifySampleDoc[] }) {
  const [sources, setSources] = useState<CompileSource[]>([]);
  const [chosen, setChosen] = useState<string[]>(DEFAULT_TARGETS);
  const [active, setActive] = useState<string | null>(null);
  const [selected, setSelected] = useState<string[] | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [isChoosing, setIsChoosing] = useState(false);
  const { result, status, run, reset } = useCompile();

  const add = async (picked: Picked[]) => {
    const wanted = picked.filter((p) => !NOISE.test(p.path));
    const usable = wanted.filter((p) => READABLE.test(p.path));
    const left = wanted.length - usable.length;
    setMessage(
      usable.length === 0
        ? "None of these can be read here. Add Markdown, HTML or Word files."
        : left > 0
          ? `${left} file${left === 1 ? " was" : "s were"} left out. Only Markdown, HTML and Word are read here.`
          : null,
    );
    if (usable.length === 0) return;
    const loaded = await Promise.all(
      usable.map(async (p) => ({ path: p.path.replace(/\\/g, "/"), bytes: new Uint8Array(await p.file.arrayBuffer()) })),
    );
    const change = () => setSources((now) => [...new Map([...now, ...loaded].map((s) => [s.path, s])).values()]);
    if (sources.length === 0) glide(change);
    else change();
  };

  const loadSample = async () => {
    setMessage(null);
    try {
      const loaded = await Promise.all(
        sample.map(async ({ file }) => {
          const response = await fetch(`/markforge/agentify-sample/${file}`);
          if (!response.ok) throw new Error(file);
          return { path: file, bytes: new Uint8Array(await response.arrayBuffer()) };
        }),
      );
      glide(() => setSources(loaded));
    } catch {
      setMessage("The example could not be loaded. Check your connection and try again.");
    }
  };

  const files = useFiles(".md,.markdown,.html,.htm,.docx", (picked) => void add(picked));
  const isDragging = usePageDrop((dropped) => void add(dropped));

  // Several files arrive one after another, and they are worth one run.
  useEffect(() => {
    if (sources.length === 0 || chosen.length === 0) return;
    const timer = setTimeout(() => void run(sources, [...targets], chosen), 60);
    return () => clearTimeout(timer);
  }, [sources, chosen, targets, run]);

  const made = useMemo(() => (chosen.length === 0 ? [] : (result?.results ?? []).flatMap((r) => r.files)), [result, chosen]);
  const shown = made.find((f) => f.path === active) ?? made[0];
  useEffect(() => setSelected(null), [shown?.path, result]);

  const manifest = result?.manifest as unknown as { files: TracedFile[]; units: Unit[] } | undefined;
  const segments = useMemo(
    () => (shown ? traceSegments(shown.content, manifest?.files.find((f) => f.path === shown.path)) : []),
    [shown, manifest],
  );
  const units = (selected ?? []).flatMap((id) => manifest?.units.find((u) => u.id === id) ?? []);
  const conflicts = result?.report.conflicts ?? 0;

  const toggle = (id: string) => setChosen((now) => (now.includes(id) ? now.filter((c) => c !== id) : [...now, id]));
  const downloadAll = async () => {
    if (made.length === 1 && made[0]) {
      downloadBlob(made[0].path.split("/").pop() ?? "AGENTS.md", made[0].content, "text/markdown");
      return;
    }
    const encoder = new TextEncoder();
    const zip = await engine.run({ kind: "zip", files: Object.fromEntries(made.map((f) => [f.path, encoder.encode(f.content)])) });
    downloadBlob("agent-files.zip", zip as Uint8Array<ArrayBuffer>, "application/zip");
  };

  const overlays = (
    <>
      {files.inputs}
      {isDragging ? (
        <div className="pointer-events-none fixed inset-0 z-50 grid place-items-center bg-veil backdrop-blur-[3px]">
          <p className="rounded-[28px] bg-sheet px-10 py-7 text-[20px] font-bold shadow-floating">Drop it to add it</p>
        </div>
      ) : null}
    </>
  );
  const problem = status.kind === "error" ? `These documents could not be read. ${status.message}` : message;

  if (sources.length === 0) {
    return (
      <div className="flex min-h-dvh flex-col">
        <SiteNav />
        <main id="main" className="flex-1 px-4 pb-16 text-center">
          <h1 className="headline mx-auto mt-8 max-w-[900px] text-[34px] sm:mt-16 sm:text-[52px]">
            Give AI coding tools the rules your team already wrote
          </h1>
          <p className="mx-auto mt-4 max-w-[640px] text-[17px] text-muted sm:text-[20px]">
            Add your project documents. MarkForge collects the commands and rules in them into AGENTS.md and CLAUDE.md,
            the files that AI coding tools read first.
          </p>
          <div className="moves-text mx-auto mt-9 max-w-[860px] rounded-[32px] bg-sheet px-5 pb-6 pt-10 shadow-floating">
            <div className="flex flex-wrap justify-center gap-2.5">
              <Button look="main" className="min-h-[52px] px-6" onClick={files.openFolder}>
                <FolderOpen size={21} weight="bold" />
                Choose a project folder
              </Button>
              <Button look="soft" className="min-h-[52px] px-6" onClick={files.openFiles}>Choose files</Button>
            </div>
            <p className="mt-3 text-muted">
              <span className="max-md:hidden">or drop the folder anywhere. </span>
              <button type="button" className="min-h-11 font-semibold text-action underline-offset-4 hover:underline" onClick={() => void loadSample()}>
                Try an example
              </button>
            </p>
            <div className="mt-6 flex flex-wrap items-center justify-center gap-2">
              <span className="mr-1 text-muted">Make</span>
              <Targets targets={targets} chosen={chosen} onToggle={toggle} />
            </div>
          </div>
          {problem ? <p role="alert" className="mx-auto mt-5 max-w-[560px] rounded-[20px] bg-warn-wash px-5 py-3 text-warn">{problem}</p> : null}
          <p className="mt-5 flex items-start justify-center gap-2 text-[14.5px] text-muted">
            <LockSimple size={17} className="mt-0.5 shrink-0" />
            <span>Reads Markdown, HTML and Word. Your files stay on your device.</span>
          </p>
        </main>
        <SiteFooter />
        {overlays}
      </div>
    );
  }

  return (
    <div className="flex h-dvh flex-col overflow-hidden">
      <SiteNav />
      <main id="main" className="relative flex min-h-0 flex-1 gap-8 px-7 max-lg:flex-col max-lg:gap-3 max-lg:px-3">
        <h1 className="sr-only">Your AI agent files</h1>
        <section aria-label="Your documents" className="flex w-[250px] shrink-0 flex-col items-start gap-2.5 overflow-y-auto pb-28 pt-2 max-lg:w-full max-lg:flex-row max-lg:items-center max-lg:overflow-x-auto max-lg:pb-1">
          <h2 className="mb-1 ml-2 text-[17px] font-bold max-lg:hidden">
            {sources.length} document{sources.length === 1 ? "" : "s"}
          </h2>
          {sources.map((s) => (
            <span key={s.path} className={cn(pillClass, "max-w-full shrink-0 pr-1 font-medium max-lg:max-w-[220px]")} title={s.path}>
              <FileText size={17} className="shrink-0" />
              <span className="truncate">{s.path.split("/").pop()}</span>
              <IconButton
                label={`Remove ${s.path}`}
                className="h-8 w-8"
                onClick={() => {
                  const left = sources.filter((x) => x.path !== s.path);
                  setSources(left);
                  if (left.length === 0) reset();
                }}
              >
                <X size={13} weight="bold" />
              </IconButton>
            </span>
          ))}
          <Button className="text-action" onClick={files.openFiles}>
            <Plus size={17} weight="bold" />
            Add documents
          </Button>
          <Button
            className="text-muted"
            onClick={() =>
              glide(() => {
                setSources([]);
                setMessage(null);
                reset();
              })
            }
          >
            Start over
          </Button>
        </section>

        <section aria-label="The file" className="moves-text relative flex min-h-0 min-w-0 max-w-[720px] flex-1 flex-col overflow-hidden rounded-t-[28px] bg-sheet shadow-raised">
          {problem ? <p role="alert" className="bg-warn-wash px-6 py-3 text-warn">{problem}</p> : null}
          {conflicts > 0 ? (
            <p className="bg-warn-wash px-6 py-3 text-warn">
              Your documents disagree in {conflicts} place{conflicts === 1 ? "" : "s"}. Check the lines about it before you use this file.
            </p>
          ) : null}
          {shown ? (
            <>
              <p className="shrink-0 px-6 pt-5 text-[15px] text-muted sm:px-10">Click a line to see where it came from</p>
              <pre className="min-h-0 flex-1 overflow-auto whitespace-pre-wrap break-words px-6 pb-40 pt-3 font-mono text-[14.5px] leading-[1.85] sm:px-10">
                {segments.map((s, i) =>
                  s.sentence ? (
                    <span
                      key={i}
                      role="button"
                      tabIndex={0}
                      className="traced"
                      data-selected={selected === s.sentence.unitIds}
                      onClick={() => setSelected(s.sentence?.unitIds ?? null)}
                      onKeyDown={(e) => {
                        if (e.key !== "Enter" && e.key !== " ") return;
                        e.preventDefault();
                        setSelected(s.sentence?.unitIds ?? null);
                      }}
                    >
                      {s.text}
                    </span>
                  ) : (
                    <span key={i}>{s.text}</span>
                  ),
                )}
              </pre>
            </>
          ) : (
            <p className="grid flex-1 place-items-center px-8 pb-32 text-center text-muted">
              {chosen.length === 0
                ? "Choose a file to make."
                : status.kind === "compiling"
                  ? "Reading your documents"
                  : "No commands or rules were found in these documents."}
            </p>
          )}
        </section>

        {units.length > 0 ? (
          <aside
            aria-label="Where this came from"
            className="rise z-20 grid max-h-[60%] w-[380px] shrink-0 content-start gap-3 self-start overflow-y-auto rounded-3xl bg-sheet px-6 py-4 shadow-floating max-lg:absolute max-lg:inset-x-3 max-lg:bottom-[120px] max-lg:w-auto lg:mt-20"
          >
            <div className="flex items-center">
              <h2 className="font-bold">Where this came from</h2>
              <IconButton label="Close" className="-mr-3 ml-auto" onClick={() => setSelected(null)}><X size={17} weight="bold" /></IconButton>
            </div>
            {units.map((u) => (
              <div key={u.id}>
                {u.sources.map((s) => (
                  <p key={s.path} className="flex items-start gap-2 break-all font-semibold">
                    <FileText size={19} className="mt-0.5 shrink-0" />
                    {s.path}
                  </p>
                ))}
                <p className="-mx-2 mt-2 rounded-xl bg-track px-3 py-2">{u.text}</p>
                <p className="mt-2 text-[14.5px] text-muted">
                  {CATEGORY[u.category] ?? u.category.charAt(0).toUpperCase() + u.category.slice(1)}
                  {u.conflictsWith?.length ? ". Another document says something different." : ""}
                </p>
                {u.rationale ? <p className="mt-1 text-[14.5px] text-muted">Why: {u.rationale}</p> : null}
              </div>
            ))}
          </aside>
        ) : null}

        <div className="pointer-events-none absolute inset-x-0 bottom-0 flex justify-center pb-6 max-md:pb-3 lg:justify-start lg:pl-[310px] [&>*]:pointer-events-auto">
          <div role="toolbar" aria-label="Your files" className="relative flex max-w-[calc(100vw-20px)] items-center gap-1 rounded-full bg-sheet p-2 shadow-floating max-md:gap-0 max-md:p-1.5">
            {made.length > 1 && made.length <= 3 ? (
              <Segments
                label="File"
                value={shown?.path ?? ""}
                options={made.map((f) => ({ value: f.path, label: tabName(f.path) }))}
                onChange={setActive}
                className="max-md:hidden"
              />
            ) : null}
            {made.length > 1 ? (
              <Choice
                label="File"
                value={shown?.path ?? ""}
                options={made.map((f) => ({ value: f.path, label: tabName(f.path) }))}
                onChange={setActive}
                className={cn("h-11 max-w-[230px] bg-track max-md:max-w-[150px]", made.length <= 3 && "md:hidden")}
              />
            ) : null}
            <Button aria-expanded={isChoosing} className="px-3.5 max-md:w-11 max-md:px-0" onClick={() => setIsChoosing((o) => !o)}>
              <SlidersHorizontal size={19} weight="bold" />
              <span className="max-md:sr-only">Files to make</span>
            </Button>
            {shown ? <CopyFile content={shown.content} /> : null}
            <Button look="main" className="px-6 max-md:px-4" disabled={made.length === 0} onClick={() => void downloadAll()}>
              <DownloadSimple size={19} weight="bold" />
              <span>Download<span className="max-md:sr-only">{made.length === 2 ? " both" : made.length > 2 ? " all" : ""}</span></span>
            </Button>
            {isChoosing ? (
              <Popover label="Files to make" onClose={() => setIsChoosing(false)} className="absolute bottom-[74px] left-1/2 flex w-max max-w-[calc(100vw-24px)] -translate-x-1/2 flex-wrap gap-2 p-4">
                <Targets targets={targets} chosen={chosen} onToggle={toggle} />
              </Popover>
            ) : null}
          </div>
        </div>
      </main>
      {overlays}
    </div>
  );
}

function Targets({ targets, chosen, onToggle }: { targets: readonly TargetSummary[]; chosen: readonly string[]; onToggle: (id: string) => void }) {
  return [...targets]
    .sort((a, b) => Number(isEveryday(b.id)) - Number(isEveryday(a.id)))
    .map((t) => {
      const isOn = chosen.includes(t.id);
      return (
        <Button key={t.id} look={isOn ? "main" : "soft"} aria-pressed={isOn} title={t.displayName} className="px-4" onClick={() => onToggle(t.id)}>
          {isOn ? <Check size={17} weight="bold" /> : null}
          {NAME[t.id] ?? t.displayName}
        </Button>
      );
    });
}

function CopyFile({ content }: { content: string }) {
  const [state, setState] = useState<"idle" | "yes" | "no">("idle");
  useEffect(() => {
    if (state === "idle") return;
    const timer = setTimeout(() => setState("idle"), 2400);
    return () => clearTimeout(timer);
  }, [state]);
  return (
    <Button className="px-3.5 max-md:w-11 max-md:px-0" onClick={() => void navigator.clipboard.writeText(content).then(() => setState("yes"), () => setState("no"))}>
      {state === "yes" ? <Check size={19} weight="bold" /> : <Copy size={19} weight="bold" />}
      <span aria-live="polite" className="max-md:sr-only">{state === "yes" ? "Copied" : state === "no" ? "Could not copy" : "Copy"}</span>
    </Button>
  );
}
