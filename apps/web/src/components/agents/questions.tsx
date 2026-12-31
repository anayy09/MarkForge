"use client";

import { ArrowLeft } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import type { Question } from "@/lib/use-agent-project";

/** Two in five of the things maintainers write down stand in no file. So they are asked for. */
export function Questions({ questions, answers, message, onAnswer, onBack, onDone }: { questions: readonly Question[]; answers: readonly string[]; message: string | null; onAnswer: (index: number, text: string) => void; onBack: () => void; onDone: () => void }) {
  return (
    <main id="main" className="min-h-0 flex-1 overflow-y-auto px-4 pb-16">
      <form className="mx-auto max-w-[720px] pt-6" onSubmit={(e) => { e.preventDefault(); onDone(); }}>
        <h1 className="headline text-[30px] sm:text-[34px]">What do your files not say?</h1>
        <p className="mt-1.5 text-[17px] text-muted">Answer in your own words, or skip any of them. A new line makes a new rule.</p>
        <div className="mt-6 grid gap-4">
          {questions.map((q, i) => (
            <div key={q.ask} className="grid gap-3 rounded-[26px] bg-sheet px-6 py-5 shadow-raised">
              <label htmlFor={`q${i}`} className="text-[18px] font-extrabold leading-snug">{q.ask}</label>
              <textarea id={`q${i}`} rows={2} placeholder={q.example} value={answers[i] ?? ""} onChange={(e) => onAnswer(i, e.target.value)} className="w-full resize-none rounded-2xl bg-track px-4 py-3 text-[16.5px] placeholder:text-muted" />
            </div>
          ))}
        </div>
        {message ? <p role="alert" className="mt-4 rounded-2xl bg-warn-wash px-4 py-3 text-warn">{message}</p> : null}
        <div className="mt-6 flex justify-between gap-3">
          <Button className="bg-sheet shadow-raised" onClick={onBack}><ArrowLeft size={17} weight="bold" />Back to the rules</Button>
          <Button type="submit" look="main" className="min-h-[50px] px-7">Make my file</Button>
        </div>
      </form>
    </main>
  );
}
