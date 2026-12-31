"use client";

import { useEffect, useRef, useState } from "react";
import { DotsThree, FileText, FolderOpen, MagicWand, X } from "@phosphor-icons/react";
import { Button, IconButton } from "@/components/ui/button";
import { Popover } from "@/components/ui/popover";
import { insertText } from "@/lib/clipboard";
import { withoutCitationMarks, type TextProblem } from "@/lib/paste-help";
import { readPaste } from "@/lib/read-paste";
import type { Source } from "@/lib/use-conversion";
import { cn } from "@/lib/cn";

export interface TextSheetActions {
  onText: (text: string) => void;
  /** After formatted text became Markdown, with a way to have it as plain text. */
  onPasted: (usePlainText: () => void) => void;
  onCleaned: (text: string) => void;
  onKeepLines: () => void;
  onOpenFile: () => void;
  onOpenFolder: () => void;
  onTidyMarkdown: () => void;
  onStartOver: () => void;
  onDismiss: (kind: TextProblem["kind"]) => void;
}

/** The text being converted, on a sheet of its own. */
export function TextSheet({
  source,
  saved,
  problems,
  className,
  ...on
}: TextSheetActions & {
  source: Source & { text: string };
  saved: string | null;
  /** What an AI chat left in the text or lost from it. */
  problems: readonly TextProblem[];
  className?: string;
}) {
  const area = useRef<HTMLTextAreaElement>(null);
  const [isMenuOpen, setIsMenuOpen] = useState(false);

  // Ready to be typed in when it opens, with the start of the text in view.
  useEffect(() => {
    if (window.matchMedia("(pointer: fine)").matches) area.current?.focus({ preventScroll: true });
    area.current?.setSelectionRange(0, 0);
  }, []);

  const paste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const reading = source.from === "md" ? readPaste(e.clipboardData) : null;
    if (!reading) return;
    e.preventDefault();
    void reading.then(({ text, plain }) => {
      const el = area.current;
      if (!el) return;
      const before = el.value;
      const [from, to] = [el.selectionStart, el.selectionEnd];
      insertText(el, text);
      if (plain === undefined) return;
      on.onPasted(() => {
        on.onText(before.slice(0, from) + plain + before.slice(to));
        el.focus();
      });
    });
  };

  const pick = (act: () => void) => () => {
    setIsMenuOpen(false);
    act();
  };

  return (
    <section
      aria-label="Your text"
      className={cn("moves-text relative flex min-h-0 flex-col overflow-hidden rounded-3xl bg-sheet shadow-raised", className)}
    >
      <header className="flex shrink-0 items-center py-2 pl-6 pr-2.5">
        <h2 className="truncate text-[17px] font-bold" title={source.name}>
          {source.name === "document.md" ? "Your text" : source.name}
        </h2>
        <IconButton label="Open, tidy or start over" aria-expanded={isMenuOpen} className="ml-auto" onClick={() => setIsMenuOpen((o) => !o)}>
          <DotsThree size={24} weight="bold" />
        </IconButton>
      </header>

      {isMenuOpen ? (
        <Popover label="Your text" onClose={() => setIsMenuOpen(false)} className="absolute right-3 top-14 flex w-[260px] flex-col p-2">
          <MenuItem icon={<FileText size={19} />} onClick={pick(on.onOpenFile)}>Open another file</MenuItem>
          <MenuItem icon={<FolderOpen size={19} />} onClick={pick(on.onOpenFolder)}>Open a folder</MenuItem>
          {source.from === "md" ? (
            <MenuItem icon={<MagicWand size={19} />} onClick={pick(on.onTidyMarkdown)}>Tidy up this Markdown</MenuItem>
          ) : null}
          <MenuItem icon={<X size={19} />} onClick={pick(on.onStartOver)}>Start over</MenuItem>
          {saved ? <p className="px-4 pb-2 pt-1.5 text-[14.5px] text-muted">{saved}</p> : null}
        </Popover>
      ) : null}

      <textarea
        ref={area}
        value={source.text}
        onChange={(e) => on.onText(e.target.value)}
        onPaste={paste}
        spellCheck={false}
        aria-label={source.from === "html" ? "Your document, as HTML" : "Your text, as Markdown"}
        className="min-h-0 flex-1 resize-none bg-transparent px-6 pb-6 font-mono text-[14px] leading-[1.7] outline-none focus-visible:outline-none"
      />
      {problems.map((p) => <PasteHelp key={p.kind} text={source.text} problem={p} {...on} />)}
    </section>
  );
}

const MenuItem = ({ icon, onClick, children }: { icon: React.ReactNode; onClick: () => void; children: React.ReactNode }) => (
  <Button className="justify-start gap-3 px-4 font-medium" onClick={onClick}>
    {icon}
    {children}
  </Button>
);

/** Says what is wrong with the text, and offers to put it right. */
function PasteHelp({ text, problem, ...on }: TextSheetActions & { text: string; problem: TextProblem }) {
  if (problem.kind === "marks") {
    const isOne = problem.count === 1;
    return (
      <Note
        title={isOne ? "A citation mark from an AI chat" : `${problem.count} citation marks from an AI chat`}
        text={isOne ? `It looks like ${problem.example} and would show up in your file.` : `They look like ${problem.example} and would show up in your file.`}
      >
        <Button look="main" onClick={() => on.onCleaned(withoutCitationMarks(text))}>{isOne ? "Remove it" : "Remove them"}</Button>
        <Button onClick={() => on.onDismiss("marks")}>Keep</Button>
      </Note>
    );
  }
  return (
    <Note
      title="This may have lost its headings and tables"
      text="It happens when text is selected and copied. In an AI chat, use the copy button under the answer, then paste again."
    >
      <Button look="main" onClick={on.onStartOver}>Paste again</Button>
      <Button onClick={on.onKeepLines}>Keep my lines</Button>
      <IconButton label="Close this note" className="ml-auto" onClick={() => on.onDismiss("lost")}>
        <X size={17} weight="bold" />
      </IconButton>
    </Note>
  );
}

function Note({ title, text, children }: { title: string; text: string; children: React.ReactNode }) {
  return (
    <div role="status" className="rise mx-3 mb-3 shrink-0 rounded-[20px] bg-track p-4">
      <p className="font-bold">{title}</p>
      <p className="mt-0.5 text-[15px] leading-snug text-muted">{text}</p>
      <div className="mt-3 flex flex-wrap items-center gap-1">{children}</div>
    </div>
  );
}
