"use client";

import Link from "next/link";
import { useState } from "react";
import { REPO_URL } from "@/lib/links";
import { forgetEverything } from "@/lib/storage";

export function SiteFooter() {
  const [cleared, setCleared] = useState(false);
  const link = "inline-flex min-h-11 items-center underline-offset-4 hover:text-ink hover:underline";
  return (
    <footer className="relative z-10 bg-sheet px-5 pb-8 pt-2 text-[14.5px] text-muted sm:px-7">
      <div className="mx-auto flex max-w-[1120px] flex-wrap items-center gap-x-7">
        <p className="mr-auto max-sm:w-full max-sm:pt-3">Free and open source</p>
        <Link href="/help" className={link}>What does not convert well</Link>
        <a href={`${REPO_URL}/issues/new`} target="_blank" rel="noreferrer noopener" className={link}>Report a problem</a>
        <a href={REPO_URL} target="_blank" rel="noreferrer noopener" className={link}>Source code</a>
        <button type="button" className={link} onClick={() => void forgetEverything().then(() => setCleared(true))}>
          <span aria-live="polite">{cleared ? "Saved data cleared" : "Clear saved data"}</span>
        </button>
      </div>
    </footer>
  );
}
