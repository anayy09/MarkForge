"use client";

import { engine } from "@/lib/engine";

/** Pasting from Word, Google Docs or a web page, and copying back into them. */

/**
 * Whether the clipboard's HTML says more than its plain text does.
 *
 * Code editors also put HTML on the clipboard, made of coloured spans, and pasting from one must
 * give the text as written. So must text that is Markdown already, which is what the copy button
 * of an AI chat provides beside the HTML.
 */
export function isRichPaste(html: string, plain: string): boolean {
  if (!html.trim() || looksLikeMarkdown(plain)) return false;
  return /<(h[1-6]|ul|ol|table|strong|b|em|i|a|img|p|blockquote)[\s>]/i.test(html) && !isFromCodeEditor(html);
}

/** Editors wrap what they copy in one element that sets a fixed-width font or keeps the spaces. */
function isFromCodeEditor(html: string): boolean {
  const first = /<(?!html|head|body|meta|link|title|style)([a-z][a-z0-9]*)\b([^>]*)>/i.exec(
    html.replace(/<style[\s\S]*?<\/style>/gi, ""),
  );
  return (
    /^(pre|div|span)$/i.test(first?.[1] ?? "") &&
    /white-space:\s*pre\b|font-family:[^;]*(mono|consolas|courier|menlo)/i.test(first?.[2] ?? "")
  );
}

export function looksLikeMarkdown(text: string): boolean {
  return (
    /^(#{1,6} \S|```|~~~|> \S|\|.*\|\s*$|\[[^\]]+\]: \S)/m.test(text) ||
    /\*\*[^\s*][^*\n]*\*\*|\[[^\]\n]+\]\([^)\s]+\)/.test(text)
  );
}

export async function htmlToMarkdown(html: string): Promise<string> {
  const result = await engine.run({
    kind: "convert",
    bytes: new TextEncoder().encode(html),
    from: "html",
    to: "md",
    path: "pasted.html",
  });
  return new TextDecoder().decode(result.bytes).trimEnd();
}

/**
 * Puts text where the caret is, the way typing would.
 *
 * `execCommand` is deprecated and is still the only way to do this that Ctrl+Z can undo.
 */
export function insertText(area: HTMLTextAreaElement, text: string): void {
  area.focus();
  if (document.execCommand("insertText", false, text)) return;
  area.setRangeText(text, area.selectionStart, area.selectionEnd, "end");
  area.dispatchEvent(new Event("input", { bubbles: true }));
}

/**
 * Copies with formatting. The HTML arrives as a promise because Safari allows a clipboard write
 * only while it is still handling the click, and making the HTML takes longer than that.
 */
export async function copyRich(html: Promise<string>, plain: string): Promise<void> {
  if (typeof ClipboardItem === "undefined") throw new Error("This browser cannot copy formatted text.");
  await navigator.clipboard.write([
    new ClipboardItem({
      "text/html": html.then((h) => new Blob([styledForPaste(h)], { type: "text/html" })),
      "text/plain": new Blob([plain], { type: "text/plain" }),
    }),
  ]);
}

/**
 * Word, Outlook and Google Docs ignore style sheets in pasted HTML, so a table arrives without
 * lines and code in the body font. The few rules that matter are written on the elements.
 */
function styledForPaste(html: string): string {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const style = (selector: string, css: string) => {
    for (const el of Array.from(doc.querySelectorAll(selector))) {
      el.setAttribute("style", `${css};${el.getAttribute("style") ?? ""}`);
    }
  };
  style("table", "border-collapse:collapse");
  style("th,td", "border:1px solid #bfbfbf;padding:4px 8px");
  style("th", "font-weight:bold;background:#f2f2f2");
  style("pre,code", "font-family:Consolas,'Courier New',monospace");
  style("blockquote", "border-left:3px solid #bfbfbf;margin-left:0;padding-left:12px;color:#595959");
  return doc.body.innerHTML;
}
