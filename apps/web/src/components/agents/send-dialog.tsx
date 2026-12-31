"use client";

import { useState } from "react";
import { Check, Eye, LockSimple } from "@phosphor-icons/react";
import { Button, IconButton } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { isServerRead, type Loaded } from "@/lib/use-agent-project";
import { cn } from "@/lib/cn";

const kindOf = (path: string): string => {
  if (/\.env/.test(path)) return "names only";
  if (isServerRead(path)) return "sent whole";
  if (/\.docx$/i.test(path)) return "Word";
  if (/(?:^|\/)(?:tests?|specs?|__tests__)\/|[._-](?:test|spec)\.|(?:^|\/)test_/.test(path)) return "example test";
  if (/^\.github\/workflows\/|gitlab-ci|circleci/.test(path)) return "checks";
  return /\.(?:md|markdown|mdx|rst|adoc|html?)$/i.test(path) ? "guide" : "settings";
};

/** What would leave this device, before any of it does. */
export function SendDialog({ loaded, isModelThere, message, onStart, onCancel }: { loaded: Loaded; isModelThere: boolean | null; message: string | null; onStart: (isWithModel: boolean, without: ReadonlySet<string>) => void; onCancel: () => void }) {
  const [without, setWithout] = useState<ReadonlySet<string>>(new Set());
  const { files, choice, project } = loaded;
  const count = files.length - without.size;
  const { removed } = project.project;
  const other = choice.tree.length - files.length + choice.left.filter((l) => l.reason === "output" || l.reason === "ignored").reduce((n, l) => n + l.count, 0);
  const [shown, setShown] = useState<string | null>(null);
  const preview = shown === null ? undefined : project.sent.find((f) => f.path === shown)?.text;
  const toggle = (path: string) =>
    setWithout((now) => {
      const next = new Set(now);
      if (!next.delete(path)) next.add(path);
      return next;
    });

  if (isModelThere === false) {
    return (
      <Dialog title="Find what your settings say" onClose={onCancel}>
        <p className="mt-2 text-muted">The language model is not set up on this site. You still get your commands, versions and settings, and nothing leaves your device.</p>
        {message ? <p role="alert" className="mt-4 rounded-2xl bg-warn-wash px-4 py-3 text-warn">{message}</p> : null}
        <div className="mt-6 flex gap-2.5">
          <Button look="main" className="min-h-[50px] flex-1" onClick={() => onStart(false, without)}>Go on</Button>
          <Button look="soft" className="min-h-[50px]" onClick={onCancel}>Cancel</Button>
        </div>
      </Dialog>
    );
  }
  if (shown !== null) {
    return (
      <Dialog title="This is what would be sent" onClose={() => setShown(null)}>
        <p className="mt-2 break-all font-semibold">{shown}</p>
        <pre tabIndex={0} className="mt-3 max-h-[min(440px,54dvh)] overflow-auto whitespace-pre-wrap break-words rounded-2xl bg-track p-4 font-mono text-[14px] leading-relaxed">
          {preview ?? (isServerRead(shown) ? "The whole file goes to our server first, because a browser cannot read it here. Its text then goes to the language model." : "Nothing. The same text is already in another file.")}
        </pre>
        <Button look="main" className="mt-5 min-h-[50px] w-full" onClick={() => setShown(null)}>Back to the list</Button>
      </Dialog>
    );
  }
  return (
    <Dialog title={count === 1 ? "Send this file?" : `Send these ${count} files?`} onClose={onCancel}>
      <p className="mt-2 text-muted">{count === 1 ? "It goes" : "They go"} to our server and to the language model it uses, to find your rules. We do not keep {count === 1 ? "it" : "them"}.</p>
      <ul className="-mx-2 mt-4 max-h-[min(300px,34dvh)] overflow-y-auto [&_button]:-outline-offset-2">
        {files.map(({ path }) => {
          const isOn = !without.has(path);
          return (
            <li key={path} className="flex items-center rounded-xl hover:bg-track">
              <button type="button" role="checkbox" aria-checked={isOn} onClick={() => toggle(path)} className="flex min-h-11 min-w-0 flex-1 items-center gap-3 rounded-xl px-2 text-left">
                <Box isOn={isOn} />
                <span className={cn("min-w-0 truncate font-semibold", !isOn && "text-muted line-through")} title={path}>{path}</span>
                <span className="ml-auto shrink-0 text-[14.5px] text-muted">{kindOf(path)}</span>
              </button>
              <IconButton label={`See what is sent of ${path}`} className="hover:bg-sheet" onClick={() => setShown(path)}><Eye size={19} /></IconButton>
            </li>
          );
        })}
      </ul>
      {removed.length > 0 ? (
        <details className="group mt-3 rounded-[18px] bg-track px-4 py-3">
          <summary className="flex cursor-pointer list-none items-center gap-2 font-semibold">
            <LockSimple size={18} weight="bold" className="shrink-0" />
            {removed.length === 1 ? "1 thing that looks like a secret was taken out" : `${removed.length} things that look like secrets were taken out`}
          </summary>
          <ul className="mt-1.5 grid max-h-28 gap-0.5 overflow-y-auto text-[14.5px] text-muted">
            {removed.map((r) => <li key={`${r.path}${r.line}${r.what}`}>{`${r.what.charAt(0).toUpperCase()}${r.what.slice(1)} in ${r.path}, line ${r.line}`}</li>)}
          </ul>
        </details>
      ) : null}
      {other > 0 ? <p className="mt-3 text-[14.5px] text-muted">{other.toLocaleString("en-US")} other files are not needed and stay here.</p> : null}
      {files.some((f) => isServerRead(f.path) && !without.has(f.path)) ? <p className="mt-3 text-[14.5px]">PDF, Excel and PowerPoint files go to our server as they are, with any secret in them, because a browser cannot read them here. The secrets we find are taken out before the model gets the text.</p> : null}
      <p className="mt-3 text-[14.5px] text-muted">We take out what looks like a secret, and can miss one. Open a file to read what would be sent, or take it off the list.</p>
      {message ? <p role="alert" className="mt-4 rounded-2xl bg-warn-wash px-4 py-3 text-warn">{message}</p> : null}
      <div className="mt-5 flex flex-wrap gap-2.5">
        <Button look="main" className="min-h-[50px] flex-1" disabled={count === 0 || isModelThere === null} onClick={() => onStart(true, without)}>Send and find my rules</Button>
        <Button look="soft" className="min-h-[50px] flex-1" onClick={() => onStart(false, without)}>Do it without the model</Button>
      </div>
      <p className="mt-3 text-[14.5px] text-muted">Without it you get your commands and versions, and nothing is sent.</p>
    </Dialog>
  );
}

export const Box = ({ isOn }: { isOn: boolean }) => (
  <span aria-hidden className={cn("grid h-6 w-6 shrink-0 place-items-center rounded-lg transition-colors", isOn ? "bg-fill text-on-fill" : "shadow-[inset_0_0_0_2px_var(--control)]")}>
    {isOn ? <Check size={15} weight="bold" /> : null}
  </span>
);
