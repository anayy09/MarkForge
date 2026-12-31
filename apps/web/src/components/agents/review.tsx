"use client";

import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { CaretDown, FileText, Plus, Warning, X } from "@phosphor-icons/react";
import type { Dropped, Outdated, PreparedProject, Rule, RuleSection } from "@markforge/browser";
import { RuleText, doubtText, hasLines, placeOf } from "@/components/agents/rule-text";
import { SECTIONS } from "@/components/agents/sections";
import { Box } from "@/components/agents/send-dialog";
import { Button, IconButton } from "@/components/ui/button";
import { keyOf, type Decision } from "@/lib/use-agent-project";
import { cn } from "@/lib/cn";

/** Every line beside its proof, and the ones that need a person first. */
export function Review({
  rules,
  decide,
  undecided,
  decisions,
  needless,
  dropped,
  project,
  isWithModel,
  outdated,
  settled,
  onDecideLine,
  message,
  questionCount,
  onDecide,
  onAdd,
  onNext,
  onReset,
}: {
  rules: readonly Rule[];
  /** Ids of the lines that needed a decision, made or not. */
  decide: readonly string[];
  undecided: readonly string[];
  decisions: ReadonlyMap<string, Decision>;
  needless: readonly Rule[];
  dropped: readonly Dropped[];
  project: PreparedProject | undefined;
  isWithModel: boolean;
  /** Lines of their own file that no longer fit, and what was decided about them. */
  outdated: readonly Outdated[];
  settled: ReadonlyMap<string, boolean>;
  onDecideLine: (line: Outdated, isOut: boolean) => void;
  message: string | null;
  questionCount: number;
  onDecide: (id: string, change: Partial<Decision>) => void;
  onAdd: (section: RuleSection, text: string) => string;
  onNext: () => void;
  onReset: () => void;
}) {
  const [selected, setSelected] = useState<string | null>(null);
  const [isAdding, setIsAdding] = useState(false);
  // A list that jumps while someone works through it loses their place, so it keeps its order.
  const first = rules.filter((r) => decide.includes(r.id));
  const used = rules.filter((r) => decisions.get(r.id)?.isUsed).length;
  const current = rules.find((r) => r.id === selected);
  const text = (r: Rule): string => decisions.get(r.id)?.text ?? r.text;
  const removed = isWithModel ? (project?.removed ?? []) : [];
  const mine = (project?.existing ?? []).filter((f) => !f.path.includes("/") && !/^\s*@\S+\s*$/.test(f.text)).map((f) => f.path);
  const own = mine.includes("AGENTS.md") ? "AGENTS.md" : mine[0];
  const known = dropped.filter((d) => d.why === "known").length;
  const open = undecided.length + outdated.filter((o) => !settled.has(keyOf(o))).length;
  const isOut = [...settled.values()].some(Boolean);
  const folders = [...new Set(rules.flatMap((r) => (r.folder !== undefined && !decisions.get(r.id)?.isForAll ? [r.folder] : [])))].sort();
  const isListed = (r: Rule): boolean => !decide.includes(r.id) || decisions.has(r.id);
  const row = (r: Rule) => <Row key={r.id} rule={r} text={text(r)} isUsed={decisions.get(r.id)?.isUsed ?? false} isSelected={r.id === selected} onToggle={() => onDecide(r.id, { isUsed: !decisions.get(r.id)?.isUsed })} onSelect={() => setSelected(r.id)} />;
  const lost = dropped.filter((d) => d.why === "noQuote" || d.why === "notReal").length;

  return (
    <main id="main" className="relative flex min-h-0 flex-1 gap-6 px-7 max-lg:px-3">
      <section aria-label="Your rules" className="relative min-w-0 flex-1 overflow-y-auto rounded-t-[28px] bg-sheet px-3 pb-32 pt-6 shadow-raised lg:max-w-[880px]">
        <div className="flex flex-wrap items-end gap-3 px-4">
          <div className="mr-auto">
            <h1 className="headline text-[30px] sm:text-[34px]">{`${rules.length} ${own ? "new " : ""}${rules.length === 1 ? "rule" : "rules"} found`}</h1>
            <p className="mt-1 text-[17px] text-muted" role="status">
              {!isWithModel ? "Found in your settings files. Your documents were not read." : open === 0 ? "Everything is decided. Change what you like." : open === 1 ? "1 line needs your decision. The rest are ready." : `${open} lines need your decision. The rest are ready.`}
            </p>
          </div>
          <Button look="soft" onClick={() => setIsAdding(true)}><Plus size={17} weight="bold" />Add a rule</Button>
          <Button className="text-muted" onClick={onReset}>Start over</Button>
        </div>
        {message ? <p role="alert" className="mx-4 mt-4 rounded-2xl bg-warn-wash px-4 py-3 text-warn">{message}</p> : null}
        {isAdding ? <AddRule onAdd={(s, t) => { setSelected(onAdd(s, t)); setIsAdding(false); }} onClose={() => setIsAdding(false)} /> : null}

        {own ? <p className="mx-4 mt-4 rounded-2xl bg-track px-4 py-3">{own === "AGENTS.md" ? "Your AGENTS.md stays as you wrote it. The lines you choose here are added to it" : "What you wrote in CLAUDE.md moves into AGENTS.md word for word, where every tool reads it. The lines you choose here are added"}{known > 0 ? `, and ${known === 1 ? "one line that you have already is" : `${known} lines that you have already are`} not shown` : ""}.</p> : null}
        {outdated.length > 0 ? (
          <ul aria-label="No longer true" className="grid gap-2.5 px-3 pt-5">
            {outdated.map((o) => (settled.has(keyOf(o)) ? null : (
              <li key={keyOf(o)} className="grid gap-2.5 rounded-[20px] bg-warn-wash p-4">
                <p className="break-words text-[16.5px] font-semibold"><RuleText text={o.text.replace(/^[-*+]\s+/, "")} className="bg-sheet/70" /></p>
                <p className="flex items-start gap-2 text-[14.5px] text-warn"><Warning size={18} weight="bold" className="mt-0.5 shrink-0" />{`${o.path} says this. ${doubtText({ kind: "conflict", why: o.why })}.`}</p>
                {o.now ? <p className="text-[14.5px] text-muted">The source says now: <RuleText text={o.now} className="bg-sheet/70" /></p> : null}
                <div className="flex flex-wrap items-center gap-2">
                  <Button className="bg-sheet" onClick={() => onDecideLine(o, false)}>Keep it</Button>
                  <Button className="bg-sheet" onClick={() => onDecideLine(o, true)}>Take it out</Button>
                  <span className="ml-auto text-[14.5px] text-muted">{o.path}, line {o.line}</span>
                </div>
              </li>
            )))}
          </ul>
        ) : null}
        {first.length > 0 ? (
          <ul aria-label="Need your decision" className="grid gap-2.5 px-3 pt-5">
            {first.map((r) => {
              const made = decisions.get(r.id);
              return made ? null : (
                <li key={r.id} className="grid gap-2.5 rounded-[20px] bg-warn-wash p-4">
                  <button type="button" className="text-left text-[16.5px] font-semibold" onClick={() => setSelected(r.id)}><RuleText text={text(r)} className="bg-sheet/70" /></button>
                  {r.doubts.map((d) => (
                    <p key={`${d.kind}${d.why}`} className="flex items-start gap-2 text-[14.5px] text-warn"><Warning size={18} weight="bold" className="mt-0.5 shrink-0" />{doubtText(d)}</p>
                  ))}
                  <div className="flex flex-wrap items-center gap-2">
                    <Button className="bg-sheet" onClick={() => onDecide(r.id, { isUsed: true })}>Use it</Button>
                    <Button className="bg-sheet" onClick={() => onDecide(r.id, { isUsed: false })}>Leave out</Button>
                    <span className="ml-auto break-all text-[14.5px] text-muted">{placeOf(r)}</span>
                  </div>
                </li>
              );
            })}
          </ul>
        ) : null}

        {SECTIONS.map(({ id, title }) => {
          const mine = rules.filter((r) => r.section === id && isListed(r) && (r.folder === undefined || decisions.get(r.id)?.isForAll));
          return mine.length > 0 ? (
            <div key={id}>
              <h2 className="px-4 pb-1 pt-5 text-[18px] font-extrabold">{title}</h2>
              <ul>{mine.map(row)}</ul>
            </div>
          ) : null;
        })}

        {folders.map((folder) => (
          <div key={folder}>
            <h2 className="px-4 pt-6 text-[18px] font-extrabold">Only for <code className="break-all font-mono text-[0.92em]">{folder}</code></h2>
            <p className="px-4 pb-1 text-[14.5px] text-muted">These go into that folder&apos;s own file, which tools read when they work there.</p>
            <ul>{rules.filter((r) => r.folder === folder && isListed(r) && !decisions.get(r.id)?.isForAll).map(row)}</ul>
          </div>
        ))}

        {needless.length + lost + removed.length > 0 ? (
          <details className="group mx-4 mt-6 text-muted">
            <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 font-semibold">
              {needless.length + lost > 0 ? `${needless.length + lost} left out` : "What was taken out"}
              <CaretDown size={14} weight="bold" className="transition-transform group-open:rotate-180" />
            </summary>
            {needless.length > 0 ? (<><p className="mt-1">An AI tool knows these without being told:</p><ul className="mt-1 list-disc pl-6">{needless.map((r) => <li key={r.id}><RuleText text={r.text} /></li>)}</ul></>) : null}
            {lost > 0 ? <p className="mt-3">{lost === 1 ? "One line was dropped because your files do not bear it out." : `${lost} lines were dropped because your files do not bear them out.`}</p> : null}
            {removed.length > 0 ? (<><p className="mt-3">Taken out before the model read your files, because it looks like a secret:</p><ul className="mt-1 list-disc pl-6">{removed.map((r) => <li key={`${r.path}${r.line}${r.what}`}>{r.what} in {r.path}{hasLines(r.path) ? `, line ${r.line}` : ""}</li>)}</ul></>) : null}
          </details>
        ) : null}
      </section>

      {current ? <Source key={current.id} rule={current} text={text(current)} isUsed={decisions.get(current.id)?.isUsed} isForAll={decisions.get(current.id)?.isForAll ?? false} project={project} onDecide={onDecide} onClose={() => setSelected(null)} /> : (
        <p className="grid w-[440px] shrink-0 place-items-center pb-28 text-center text-muted max-lg:hidden">Click a line to see where it came from</p>
      )}

      <div className="pointer-events-none absolute inset-x-0 bottom-0 flex justify-center pb-6 max-md:pb-3.5 lg:right-[490px]">
        <div role="toolbar" aria-label="Your file" className="pointer-events-auto flex items-center gap-1 rounded-full bg-sheet p-2 shadow-floating">
          <span className="px-4 font-semibold text-muted max-sm:px-3">{used} of {rules.length}<span className="max-sm:hidden"> in your file</span></span>
          <Button look="main" className="px-6" disabled={used === 0 && !isOut && !own} onClick={onNext}>{questionCount === 0 ? "Make my file" : questionCount === 1 ? "Next: 1 question" : `Next: ${questionCount} questions`}</Button>
        </div>
      </div>
    </main>
  );
}

function Row({ rule, text, isUsed, isSelected, onToggle, onSelect }: { rule: Rule; text: string; isUsed: boolean; isSelected: boolean; onToggle: () => void; onSelect: () => void }) {
  return (
    <li className={cn("flex items-start rounded-2xl transition-colors", isSelected ? "bg-track" : "hover:bg-track/60")}>
      <button type="button" role="checkbox" aria-checked={isUsed} aria-label={text.replace(/`/g, "")} onClick={onToggle} className="grid h-11 w-12 shrink-0 place-items-center rounded-xl"><Box isOn={isUsed} /></button>
      <button type="button" aria-expanded={isSelected} onClick={onSelect} className={cn("min-h-11 min-w-0 flex-1 rounded-xl py-2.5 pr-4 text-left text-[16.5px]", !isUsed && "text-muted")}>
        <RuleText text={text} className={isSelected ? "bg-sheet" : "bg-track"} />
        {rule.runsInCi ? <span className="ml-2.5 text-[14.5px] text-muted">run by your checks</span> : null}
        {rule.doubts.some((d) => d.kind === "meaning" || d.kind === "unsaid") ? <Warning size={16} weight="bold" aria-label="The second model has a doubt" className="ml-2 inline text-warn" /> : null}
      </button>
    </li>
  );
}

const LINES_AROUND = 9;

/** The passage a line came from, and the line itself, to change. On a phone it covers the list. */
function Source({ rule, text, isUsed, isForAll, project, onDecide, onClose }: { rule: Rule; text: string; isUsed: boolean | undefined; isForAll: boolean; project: PreparedProject | undefined; onDecide: (id: string, change: Partial<Decision>) => void; onClose: () => void }) {
  const [typed, setTyped] = useState(text);
  const source = rule.sources[0];
  const mark = useRef<HTMLSpanElement>(null);
  const excerpt = useMemo(() => {
    const file = source && project?.files.find((f) => f.path === source.path);
    if (!file || !source) return null;
    const lines = file.text.split("\n");
    const from = Math.max(0, source.line - 1 - LINES_AROUND);
    let left = source.quote.length;
    return lines.slice(from, source.line + LINES_AROUND + 3).map((line, i) => {
      const isQuoted = from + i >= source.line - 1 && left > 0;
      if (isQuoted) left -= line.trim().length + 1;
      return { line, isQuoted };
    });
  }, [project, source]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);
  // In braces: newer browsers return a promise from this, which React would take for a clean-up.
  useEffect(() => {
    mark.current?.scrollIntoView({ block: "center" });
  }, []);

  return (
    <>
      <div aria-hidden className="fixed inset-0 z-30 bg-veil lg:hidden" onClick={onClose} />
      <aside aria-label="Where this came from" className="rise flex w-[440px] shrink-0 flex-col overflow-hidden bg-sheet shadow-raised max-lg:fixed max-lg:inset-x-0 max-lg:bottom-0 max-lg:z-40 max-lg:max-h-[82dvh] max-lg:w-auto max-lg:rounded-t-[28px] lg:mb-7 lg:rounded-[28px]">
        <div className="flex items-center gap-2.5 py-2.5 pl-6 pr-3">
          <FileText size={20} className="shrink-0" />
          <h2 className="truncate text-[17px] font-bold" title={source?.path}>{source ? source.path : "Written by you"}</h2>
          {source && hasLines(source.path) ? <span className="shrink-0 text-muted">line {source.line}</span> : null}
          <IconButton label="Close" className="ml-auto" onClick={onClose}><X size={18} weight="bold" /></IconButton>
        </div>
        {excerpt ? (
          <pre tabIndex={0} aria-label="The passage" className="min-h-[120px] flex-1 overflow-y-auto whitespace-pre-wrap break-words px-6 pb-4 font-mono text-[14px] leading-[1.7] text-muted">
            {excerpt.map(({ line, isQuoted }, i) => (
              <span key={i}>{isQuoted && line.trim() ? <Quoted line={line} quote={source?.quote ?? ""} markRef={mark} /> : line}{"\n"}</span>
            ))}
          </pre>
        ) : null}
        <div className="grid gap-2.5 bg-desk/60 px-6 pb-5 pt-4">
          {rule.doubts.map((d) => <p key={`${d.kind}${d.why}`} className="flex items-start gap-2 text-[14.5px] text-warn"><Warning size={18} weight="bold" className="mt-0.5 shrink-0" />{doubtText(d)}</p>)}
          <label htmlFor="line" className="font-bold">This line in your file</label>
          <textarea id="line" rows={3} value={typed} onChange={(e) => { setTyped(e.target.value); onDecide(rule.id, { text: e.target.value, isUsed: isUsed ?? true }); }} className="w-full resize-none rounded-2xl border border-control bg-sheet px-4 py-3 text-[16.5px]" />
          <div className="flex flex-wrap items-center gap-2">
            {isUsed ? <Button look="soft" onClick={() => onDecide(rule.id, { isUsed: false })}><X size={16} weight="bold" />Leave it out</Button> : <Button look="main" onClick={() => onDecide(rule.id, { isUsed: true })}>Use it</Button>}
            {typed !== rule.text && rule.from !== "person" ? <Button onClick={() => { setTyped(rule.text); onDecide(rule.id, { text: rule.text }); }}>Undo my change</Button> : null}
            {rule.folder !== undefined ? <Button onClick={() => onDecide(rule.id, { isForAll: !isForAll })}>{isForAll ? "Only for its folder" : "Use it everywhere"}</Button> : null}
          </div>
        </div>
      </aside>
    </>
  );
}

/** Only the words that were quoted, where they stand in the line as they are. A long paragraph is one line. */
function Quoted({ line, quote, markRef }: { line: string; quote: string; markRef: RefObject<HTMLSpanElement | null> }) {
  const at = quote.length > 3 ? line.indexOf(quote) : -1;
  const marked = (text: string) => <span ref={markRef} className="rounded bg-mark px-0.5 text-ink">{text}</span>;
  return at === -1 ? marked(line) : <>{line.slice(0, at)}{marked(quote)}{line.slice(at + quote.length)}</>;
}

function AddRule({ onAdd, onClose }: { onAdd: (section: RuleSection, text: string) => void; onClose: () => void }) {
  const [text, setText] = useState("");
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), []);
  return (
    <form className="mx-3 mt-4 flex flex-wrap gap-2 rounded-[20px] bg-track p-3" onSubmit={(e) => { e.preventDefault(); if (text.trim()) onAdd("rules", text.trim()); }}>
      <input ref={input} aria-label="Your rule" placeholder="For example: Ask before you add a dependency." value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === "Escape" && onClose()} className="h-11 min-w-0 flex-1 basis-60 rounded-full bg-sheet px-5" />
      <Button type="submit" look="main" disabled={!text.trim()}>Add</Button>
      <Button onClick={onClose}>Cancel</Button>
    </form>
  );
}
