"use client";

import { htmlToMarkdown, isRichPaste } from "@/lib/clipboard";

export interface Pasted {
  text: string;
  /** Set when formatting was turned into Markdown: what the clipboard held as plain text. */
  plain?: string;
}

/** What a paste means here: formatted text becomes Markdown, and everything else stays as it is. */
export function readPaste(data: DataTransfer): Promise<Pasted> | null {
  const html = data.getData("text/html");
  const plain = data.getData("text/plain");
  if (!isRichPaste(html, plain)) return null;
  return htmlToMarkdown(html).then(
    (markdown) => (markdown ? { text: markdown, plain } : { text: plain }),
    // Pasting has to give something. If the HTML defeats the converter, the plain text does.
    () => ({ text: plain }),
  );
}
