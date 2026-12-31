"use client";

import { useEffect, useState } from "react";
import { PAGE_GAP, READING_CSS, wordFrame } from "@/lib/preview";

export interface WordPage {
  srcdoc: string;
  /** Of the page with the space around it. */
  width: number;
  /** Of the page alone. */
  paperWidth: number;
}

/** A Word file drawn as pages, or why not. The last drawing stays until the next one is ready. */
export function useWordPage(bytes: Uint8Array | null, paper: "white" | "dark"): { page: WordPage | null; failed: boolean } {
  const [page, setPage] = useState<WordPage | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!bytes) {
      setPage(null);
      return;
    }
    let isCurrent = true;
    setFailed(false);
    wordFrame(bytes, { paper }).then(
      ({ srcdoc, width }) => isCurrent && setPage({ srcdoc, width, paperWidth: width - 2 * PAGE_GAP }),
      () => isCurrent && setFailed(true),
    );
    return () => {
      isCurrent = false;
    };
  }, [bytes, paper]);

  return { page, failed };
}

/** For a small picture of the first page: nothing around it, and nothing to scroll. */
export const THUMBNAIL = ":root{color-scheme:light}html,body{overflow:hidden;background:#fff!important}.docx-wrapper.docx-wrapper{padding:0;gap:0}";

/** Room under the last page for the dock, and pages that keep clear of the edges. */
export const ON_DESK = ":root{color-scheme:light}html,body{background:transparent!important}body{padding-bottom:120px}";

/**
 * For a phone, where a whole page would have letters half the size of these. The page takes the
 * width of the screen and its text flows again, as in Word's own mobile view.
 */
export const READING = `:root{color-scheme:light}html,body{background:transparent!important}body{padding-bottom:96px}${READING_CSS}`;
