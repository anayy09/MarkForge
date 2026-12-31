"use client";

import { useEffect, useState } from "react";
import { ArrowLeft, Check, Copy, DownloadSimple } from "@phosphor-icons/react";
import { Button, Segments } from "@/components/ui/button";
import { downloadBlob } from "@/lib/download";
import { engine } from "@/lib/engine";

export function Finished({ files, onBack, onReset }: { files: readonly { path: string; content: string }[]; onBack: () => void; onReset: () => void }) {
  const [active, setActive] = useState("AGENTS.md");
  const [copied, setCopied] = useState<"yes" | "no" | null>(null);
  const shown = files.find((f) => f.path === active) ?? files[0];
  const lines = (files[0]?.content.match(/^- /gm) ?? []).length;
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(null), 2400);
    return () => clearTimeout(timer);
  }, [copied]);

  const download = async () => {
    const encoder = new TextEncoder();
    const zip = await engine.run({ kind: "zip", files: Object.fromEntries(files.map((f) => [f.path, encoder.encode(f.content)])) });
    downloadBlob("agent-files.zip", zip as Uint8Array<ArrayBuffer>, "application/zip");
  };
  if (!shown) return null;
  return (
    <main id="main" className="relative flex min-h-0 flex-1 justify-center gap-10 px-7 max-lg:flex-col max-lg:gap-4 max-lg:px-3">
      <h1 className="sr-only">Your finished file</h1>
      <aside className="grid w-[290px] shrink-0 content-start gap-6 pt-4 max-lg:order-first max-lg:w-auto max-lg:gap-2 max-lg:px-3 max-lg:pt-1 lg:order-last">
        <div>
          <h2 className="text-[18px] font-extrabold">Put it at the top of your project</h2>
          <p className="mt-1 text-muted">Codex, Cursor, Copilot and most other tools read AGENTS.md. CLAUDE.md is one line that leads Claude Code to it.</p>
        </div>
        <div className="max-lg:hidden">
          <h2 className="text-[18px] font-extrabold">{lines === 1 ? "1 line" : `${lines} lines`}</h2>
          <p className="mt-1 text-muted">Short on purpose. In the studies we found, longer files cost more and did not help.</p>
        </div>
        <Button className="-ml-4 justify-self-start text-muted max-lg:hidden" onClick={onReset}>Start with another project</Button>
      </aside>
      <pre tabIndex={0} aria-label={shown.path} className="min-h-0 w-full max-w-[720px] flex-1 max-lg:max-w-none overflow-auto whitespace-pre-wrap break-words rounded-t-[28px] bg-sheet px-6 pb-36 pt-7 font-mono text-[14.5px] leading-[1.75] shadow-raised sm:px-11">{shown.content}</pre>
      <div className="pointer-events-none absolute inset-x-0 bottom-0 flex justify-center pb-6 max-md:pb-3.5 lg:right-[330px]">
        <div role="toolbar" aria-label="Your file" className="pointer-events-auto flex max-w-[calc(100vw-20px)] items-center gap-1 rounded-full bg-sheet p-2 shadow-floating max-md:p-1.5">
          <Segments label="File" value={shown.path} options={files.map((f) => ({ value: f.path, label: f.path }))} onChange={setActive} className="max-md:hidden" />
          <Button className="px-3.5 max-md:w-11 max-md:px-0" onClick={onBack}><ArrowLeft size={19} weight="bold" /><span className="max-md:sr-only">Rules</span></Button>
          <Button className="px-3.5 max-md:w-11 max-md:px-0" onClick={() => void navigator.clipboard.writeText(shown.content).then(() => setCopied("yes"), () => setCopied("no"))}>
            {copied === "yes" ? <Check size={19} weight="bold" /> : <Copy size={19} weight="bold" />}
            <span aria-live="polite" className="max-md:sr-only">{copied === "yes" ? "Copied" : copied === "no" ? "Could not copy" : "Copy"}</span>
          </Button>
          <Button look="main" className="px-6" onClick={() => void download()}><DownloadSimple size={19} weight="bold" />Download both</Button>
        </div>
      </div>
    </main>
  );
}
