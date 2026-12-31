"use client";

import { useEffect, useState } from "react";
import { ArrowLeft, Check, Copy, DownloadSimple } from "@phosphor-icons/react";
import type { MadeFile } from "@markforge/browser";
import { Button, Segments } from "@/components/ui/button";
import { Choice } from "@/components/ui/choice";
import { downloadBlob } from "@/lib/download";
import { engine } from "@/lib/engine";

/** Runs without a model and writes nothing. It puts a note on a line whose source has changed. */
const CHECK = `name: Agent files
on: pull_request
permissions:
  contents: read
jobs:
  check:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: anayy09/MarkForge@main
        with:
          command: agents
`;

export function Finished({ files, record, isShortened, onBack, onReset }: { files: readonly MadeFile[]; record: MadeFile; /** Lines of the old file were taken out. */ isShortened: boolean; onBack: () => void; onReset: () => void }) {
  const [active, setActive] = useState(files[0]?.path ?? "");
  const [copied, setCopied] = useState<"file" | "check" | "no" | null>(null);
  const shown = files.find((f) => f.path === active) ?? files[0];
  const first = files.find((f) => f.path === "AGENTS.md");
  const isAddition = first?.added !== undefined;
  const count = first ? (first.added ? first.content.split("\n").filter((l, i) => first.added!.includes(i + 1) && /^\s*[-*+] /.test(l)).length : (first.content.match(/^- /gm) ?? []).length) : 0;
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(null), 2400);
    return () => clearTimeout(timer);
  }, [copied]);

  const copy = (text: string, what: "file" | "check") => void navigator.clipboard.writeText(text).then(() => setCopied(what), () => setCopied("no"));
  const download = async () => {
    const encoder = new TextEncoder();
    const zip = await engine.run({ kind: "zip", files: Object.fromEntries([...files, record].map((f) => [f.path, encoder.encode(f.content)])) });
    downloadBlob("agent-files.zip", zip as Uint8Array<ArrayBuffer>, "application/zip");
  };
  if (!shown) return null;
  // The end of a path tells the files of several folders apart, and fits a phone.
  const short = (path: string): string => path.split("/").slice(-2).join("/");
  const isShort = new Set(files.map((f) => short(f.path))).size === files.length;
  const options = files.map((f) => ({ value: f.path, label: isShort ? short(f.path) : f.path }));
  return (
    <main id="main" className="relative flex min-h-0 flex-1 justify-center gap-10 px-7 max-lg:flex-col max-lg:gap-4 max-lg:px-3">
      <h1 className="sr-only">Your finished file</h1>
      <aside className="grid w-[290px] shrink-0 content-start gap-6 overflow-y-auto pb-6 pt-4 max-lg:order-first max-lg:w-auto max-lg:gap-2 max-lg:overflow-visible max-lg:px-3 max-lg:pb-0 max-lg:pt-1 lg:order-last">
        <div>
          <h2 className="text-[18px] font-extrabold">{files.length > 2 ? "Unpack it at the top of your project" : isAddition ? "Put it in place of your old file" : "Put it at the top of your project"}</h2>
          <p className="mt-1 text-muted">{isAddition ? isShortened ? "What you wrote is still in it, except the lines you took out. The new lines are marked." : "Everything you wrote is still in it. The new lines are marked." : "Codex, Cursor, Copilot and most other tools read AGENTS.md. CLAUDE.md is one line that leads Claude Code to it."}</p>
        </div>
        <div className="max-lg:hidden">
          <h2 className="text-[18px] font-extrabold">{`${count} ${isAddition ? "new " : ""}${count === 1 ? "line" : "lines"}`}</h2>
          <p className="mt-1 text-muted">Short on purpose. In the studies we found, longer files cost more and did not help.</p>
        </div>
        <div className="max-lg:hidden">
          <h2 className="text-[18px] font-extrabold">Know when it goes out of date</h2>
          <p className="mt-1 text-muted">A check for GitHub puts a note on each line whose source has changed, and never fails your build. It uses the small record in <code className="whitespace-nowrap font-mono text-[0.86em]">.markforge</code>, so commit that too. Save the check as <code className="whitespace-nowrap font-mono text-[0.86em]">.github/workflows/agents.yml</code>.</p>
          <Button look="soft" className="mt-2.5" onClick={() => copy(CHECK, "check")}>{copied === "check" ? <Check size={17} weight="bold" /> : <Copy size={17} weight="bold" />}{copied === "check" ? "Copied" : "Copy the check"}</Button>
        </div>
        <Button className="-ml-4 justify-self-start text-muted max-lg:hidden" onClick={onReset}>Start with another project</Button>
      </aside>
      <pre tabIndex={0} aria-label={shown.path} className="min-h-0 w-full max-w-[720px] flex-1 overflow-auto whitespace-pre-wrap break-words rounded-t-[28px] bg-sheet px-6 pb-36 pt-7 font-mono text-[14.5px] leading-[1.75] shadow-raised max-lg:max-w-none sm:px-11">
        {shown.added ? shown.content.split("\n").map((l, i) => <span key={i}>{shown.added!.includes(i + 1) ? <mark className="rounded bg-mark px-0.5 text-ink">{l}</mark> : l}{"\n"}</span>) : shown.content}
      </pre>
      <div className="pointer-events-none absolute inset-x-0 bottom-0 flex justify-center pb-6 max-md:pb-3.5 lg:right-[330px]">
        <div role="toolbar" aria-label="Your file" className="pointer-events-auto flex max-w-[calc(100vw-20px)] items-center gap-1 rounded-full bg-sheet p-2 shadow-floating max-md:p-1.5">
          {files.length > 2 ? <Choice label="File" value={shown.path} options={options} onChange={setActive} className="h-11 max-w-[230px] bg-track max-md:max-w-[170px]" /> : files.length === 2 ? <Segments label="File" value={shown.path} options={options} onChange={setActive} className="max-md:hidden" /> : null}
          <Button className="px-3.5 max-md:w-11 max-md:px-0" onClick={onBack}><ArrowLeft size={19} weight="bold" /><span className="max-md:sr-only">Rules</span></Button>
          <Button className="px-3.5 max-md:w-11 max-md:px-0" onClick={() => copy(shown.content, "file")}>
            {copied === "file" ? <Check size={19} weight="bold" /> : <Copy size={19} weight="bold" />}
            <span aria-live="polite" className="max-md:sr-only">{copied === "file" ? "Copied" : copied === "no" ? "Could not copy" : "Copy"}</span>
          </Button>
          <Button look="main" className="px-6" onClick={() => void download()}><DownloadSimple size={19} weight="bold" />Download{files.length > 1 ? <span className="max-md:sr-only">{files.length === 2 ? "both" : "all"}</span> : null}</Button>
        </div>
      </div>
    </main>
  );
}
