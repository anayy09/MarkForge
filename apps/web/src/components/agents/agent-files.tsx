"use client";

import { CircleNotch, FolderOpen, LockSimple } from "@phosphor-icons/react";
import { Finished } from "@/components/agents/finished";
import { Questions } from "@/components/agents/questions";
import { Review } from "@/components/agents/review";
import { SendDialog } from "@/components/agents/send-dialog";
import { Working } from "@/components/agents/working";
import { SiteFooter } from "@/components/site/footer";
import { SiteNav } from "@/components/site/nav";
import { Button } from "@/components/ui/button";
import type { TargetSummary } from "@/lib/data";
import { questionsFor, theirs, useAgentProject } from "@/lib/use-agent-project";
import { useFiles } from "@/lib/use-files";
import { usePageDrop } from "@/lib/use-page-drop";

const PROMISES = [
  { title: "Finds", text: "Commands from your settings, and rules from your documents. Word and PDF files too." },
  { title: "Proves", text: "Every line keeps the exact words it came from. What cannot be proven is dropped." },
  { title: "Asks", text: "You decide what goes in. Anything that could do harm waits for you." },
];

/** From a project's own files to the file that AI coding tools read first. */
export function AgentFiles({ targets, example }: { targets: readonly TargetSummary[]; example: readonly string[] }) {
  const p = useAgentProject(targets);
  const files = useFiles("", (picked) => void p.open(picked));
  const isDragging = usePageDrop((dropped) => void p.open(dropped));

  const openExample = async () => {
    try {
      await p.open(
        await Promise.all(
          example.map(async (path) => {
            const response = await fetch(`/markforge/example-project/${path.replace(/(^|\/)\./g, "$1_dot_")}`);
            if (!response.ok) throw new Error(path);
            return { path, file: new File([await response.arrayBuffer()], path.split("/").pop() ?? path) };
          }),
        ),
      );
    } catch {
      p.setMessage("The example could not be loaded. Check your connection and try again.");
    }
  };

  // What opened the question was switched off while the project was read, and lost the focus by that.
  const cancelSend = () => {
    p.reset();
    requestAnimationFrame(() => document.getElementById("choose-project")?.focus());
  };

  if (p.phase !== "start" && p.phase !== "send") {
    const questions = questionsFor(p.found.rules, theirs(p.loaded));
    return (
      <div className="flex h-dvh flex-col overflow-hidden">
        <SiteNav />
        <div className="flex min-h-0 flex-1 flex-col">
          {p.phase === "working" ? <Working step={p.step} rules={p.found.rules} onStop={p.stop} /> : null}
          {p.phase === "rules" ? (
            <Review
              rules={p.rules} decide={p.found.decide} undecided={p.undecided} decisions={p.decisions} needless={p.found.needless} dropped={p.found.dropped}
              project={p.loaded?.project.project} isWithModel={p.isWithModel} outdated={p.outdated} settled={p.settled} onDecideLine={p.decideLine} message={p.message} questionCount={questions.length}
              onDecide={p.decide} onAdd={p.addOwn} onNext={() => (questions.length === 0 ? void p.finish() : p.go("questions"))} onReset={p.reset}
            />
          ) : null}
          {p.phase === "questions" ? (
            <Questions questions={questions} answers={p.answers} message={p.message} onBack={() => p.go("rules")} onDone={() => void p.finish()}
              onAnswer={(index, text) => p.setAnswers((now) => questions.map((_, i) => (i === index ? text : now[i] ?? "")))} />
          ) : null}
          {p.phase === "done" && p.made ? <Finished files={p.made.files} record={p.made.record} isShortened={[...p.settled.values()].some(Boolean)} onBack={() => p.go("rules")} onReset={p.reset} /> : null}
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-dvh flex-col">
      <SiteNav />
      <main id="main" className="flex-1 px-4 pb-16 text-center">
        <h1 className="headline mx-auto mt-8 max-w-[900px] text-[34px] sm:mt-14 sm:text-[54px]">Give AI coding tools the rules your team already wrote</h1>
        <p className="mx-auto mt-4 max-w-[700px] text-[17px] text-muted sm:text-[20px]">
          Choose your project. MarkForge finds the commands and rules in it, shows you where each one comes from, and writes a short AGENTS.md.
        </p>
        <div className="mx-auto mt-9 max-w-[760px] rounded-[32px] bg-sheet px-5 pb-6 pt-9 shadow-floating max-sm:rounded-[26px] max-sm:px-4 max-sm:pb-3 max-sm:pt-5">
          <div className="flex flex-wrap justify-center gap-2.5">
            <Button id="choose-project" look="main" className="min-h-[54px] px-6 text-[17px] max-sm:min-h-10 max-sm:px-4 max-sm:text-[15px]" disabled={p.isReading} onClick={files.openFolder}>
              {p.isReading ? <CircleNotch size={21} weight="bold" className="animate-spin" /> : <FolderOpen weight="bold" className="size-[22px] max-sm:size-[18px]" />}
              {p.isReading ? "Reading your project" : <span>Choose a <span className="max-sm:sr-only">project </span>folder</span>}
            </Button>
            <Button look="soft" className="min-h-[54px] px-6 text-[17px] max-sm:min-h-10 max-sm:px-4 max-sm:text-[15px]" disabled={p.isReading} onClick={files.openFiles}>Choose files</Button>
          </div>
          <p className="mt-3 text-muted max-sm:mt-1 max-sm:text-[14.5px]">
            <span className="max-md:hidden">or drop them anywhere. </span>
            <button type="button" disabled={p.isReading} className="min-h-11 font-semibold text-action underline-offset-4 hover:underline" onClick={() => void openExample()}>Try an example</button>
          </p>
        </div>
        {p.message && p.phase === "start" ? <p role="alert" className="mx-auto mt-5 max-w-[560px] rounded-[20px] bg-warn-wash px-5 py-3 text-warn">{p.message}</p> : null}
        <p className="mt-5 flex items-start justify-center gap-2 text-[14.5px] text-muted">
          <LockSimple size={17} className="mt-0.5 shrink-0" />
          <span>You see what would be sent before anything leaves your device.</span>
        </p>
        <dl className="mx-auto mt-14 grid max-w-[900px] gap-8 text-left sm:grid-cols-3 sm:gap-10">
          {PROMISES.map(({ title, text }) => (
            <div key={title}>
              <dt className="text-[18px] font-extrabold">{title}</dt>
              <dd className="mt-1 text-muted">{text}</dd>
            </div>
          ))}
        </dl>
      </main>
      <SiteFooter />
      {files.inputs}
      {isDragging ? (
        <div className="pointer-events-none fixed inset-0 z-50 grid place-items-center bg-veil backdrop-blur-[3px]">
          <p className="rounded-[28px] bg-sheet px-10 py-7 text-[20px] font-bold shadow-floating">Drop it to read it</p>
        </div>
      ) : null}
      {p.phase === "send" && p.loaded ? <SendDialog loaded={p.loaded} isModelThere={p.isModelThere} message={p.message} onStart={(isWithModel, without) => void p.start(isWithModel, without)} onCancel={cancelSend} /> : null}
    </div>
  );
}
