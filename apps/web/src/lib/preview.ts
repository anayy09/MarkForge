"use client";

import { engine } from "@/lib/engine";
import { findPicture, isRemote, type Picture } from "@/lib/pictures";

/**
 * Every preview on the site, as a document for a frame that can do nothing but be looked at.
 *
 * A document from a stranger is a normal input here, and it can carry any HTML. Removing the
 * dangerous parts means keeping a list of them that is always one entry behind, so the frame
 * removes the ability instead: `sandbox` with no permissions runs no script, opens no window and
 * has no access to this page, and the policy below refuses every request that is not a picture
 * already inside the document.
 *
 * The HTML itself comes from the engine and never from a second Markdown library, which would
 * show one program's reading of a document while the download holds another's.
 */

const policy = (remote: boolean) =>
  `default-src 'none'; img-src data:${remote ? " https:" : ""}; style-src 'unsafe-inline'; font-src data:`;

export interface FrameDocument {
  srcdoc: string;
  /** Pictures on the web that the policy keeps from loading until the user agrees. */
  blockedPictures: number;
}

export async function frameDocument(
  html: string,
  options: {
    /** Extra CSS. Placed first, so the document's own rules win. */
    css?: string;
    bodyClass?: string;
    pictures?: readonly Picture[];
    /** Where the document sits among its pictures. */
    path?: string;
    remotePictures?: boolean;
  } = {},
): Promise<FrameDocument> {
  // A parsed document that belongs to no window: nothing in it runs or loads.
  const doc = new DOMParser().parseFromString(html, "text/html");
  let blockedPictures = 0;

  await Promise.all(
    Array.from(doc.querySelectorAll("img[src]"), async (img) => {
      const src = img.getAttribute("src") ?? "";
      if (isRemote(src)) {
        if (!options.remotePictures) blockedPictures += 1;
        return;
      }
      const picture = findPicture(options.pictures ?? [], options.path ?? "", src);
      if (picture) img.setAttribute("src", await dataUrl(picture.file));
    }),
  );
  // Links inside the document still jump. Any other would replace the preview with a web page,
  // or with an error in place of one, so it is pointed at a window the sandbox will not open.
  for (const a of Array.from(doc.querySelectorAll("a[href], area[href]"))) {
    if (!a.getAttribute("href")?.startsWith("#")) a.setAttribute("target", "_blank");
  }

  if (options.bodyClass) doc.body.classList.add(options.bodyClass);
  if (options.css) {
    const style = doc.createElement("style");
    style.textContent = options.css;
    doc.head.prepend(style);
  }
  const meta = doc.createElement("meta");
  meta.httpEquiv = "Content-Security-Policy";
  meta.content = policy(options.remotePictures === true);
  // First in the head: a policy applies only to what comes after it.
  doc.head.prepend(meta);

  return { srcdoc: `<!doctype html>${doc.documentElement.outerHTML}`, blockedPictures };
}

function dataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error ?? new Error("The picture could not be read."));
    reader.readAsDataURL(file);
  });
}

/** Markdown to an HTML fragment, through the engine. For showing, never for downloading. */
export async function markdownToHtml(
  markdown: string,
  options: { path?: string; signal?: AbortSignal } = {},
): Promise<string> {
  const result = await engine.run(
    {
      kind: "convert",
      bytes: new TextEncoder().encode(markdown),
      from: "md",
      to: "html",
      path: options.path ?? "preview.md",
      options: { html: { fullDocument: false } },
    },
    options.signal ? { signal: options.signal } : {},
  );
  return new TextDecoder().decode(result.bytes);
}

/**
 * The finished Word file, drawn from its own bytes.
 *
 * `docx-preview` builds elements with this page's `document`, so what it builds is never
 * attached here: it is turned back into text and shown in the frame like everything else.
 * It cannot run in the worker, which has no document at all.
 */
async function wordToHtml(bytes: Uint8Array): Promise<string> {
  const { renderAsync } = await import("docx-preview");
  const body = document.createElement("div");
  const styles = document.createElement("div");
  await renderAsync(new Blob([bytes as Uint8Array<ArrayBuffer>]), body, styles, {
    // Addresses made by this page mean nothing inside the frame.
    useBase64URL: true,
    // A document embedded in a document, which our writer never produces.
    renderAltChunks: false,
    ignoreLastRenderedPageBreak: false,
  });
  return `${styles.innerHTML}${body.innerHTML}`;
}

const PAGE_GAP = 20;

/** The finished Word file, ready for a frame, and the width the frame needs to show a page. */
export async function wordFrame(bytes: Uint8Array): Promise<{ srcdoc: string; width: number }> {
  const html = await wordToHtml(bytes);
  const desk = getComputedStyle(document.documentElement).getPropertyValue("--sunken").trim();
  const { srcdoc } = await frameDocument(html, {
    css: `body{margin:0;background:${desk}}.docx-wrapper.docx-wrapper{background:none;padding:${PAGE_GAP}px}`,
  });
  const points = /<section[^>]*\bwidth:\s*([\d.]+)pt/.exec(html)?.[1];
  return { srcdoc, width: (points ? (Number(points) * 96) / 72 : 816) + 2 * PAGE_GAP };
}

/**
 * The look of rendered Markdown, for the frame.
 *
 * The site's stylesheet does not reach into a frame, and the frame's policy lets no font in, so
 * the display face falls back to the serif it already names as its fallback. The colours are
 * read from the page so that a theme change is followed.
 */
export function proseCss(): string {
  const page = getComputedStyle(document.documentElement);
  const colours = ["ink", "ink-muted", "rule", "rule-strong", "sunken", "surface", "accent"]
    .map((name) => `--${name}:${page.getPropertyValue(`--${name}`).trim()}`)
    .join(";");
  return `:root{${colours};color-scheme:${page.colorScheme}}
body{margin:0;padding:16px 20px;background:var(--surface);color:var(--ink);font:14px/1.65 ui-sans-serif,system-ui,sans-serif;overflow-wrap:break-word}
*{box-sizing:border-box}
body>*{margin:0}
body>*+*{margin-top:.9em}
h1,h2,h3,h4,h5,h6{font-family:ui-serif,Georgia,serif;font-weight:400;line-height:1.15;letter-spacing:-.01em}
body>*+h1,body>*+h2,body>*+h3,body>*+h4{margin-top:1.6em}
h1{font-size:1.9em}h2{font-size:1.45em}h3{font-size:1.2em}h4,h5,h6{font-size:1.05em}
p,li{max-width:68ch}
ul,ol{padding-left:1.4em}li>p{margin:.3em 0}li+li{margin-top:.3em}
a{color:var(--accent);text-underline-offset:2px}
strong{font-weight:600}
code{background:var(--sunken);border-radius:2px;font-family:ui-monospace,Consolas,monospace;font-size:.86em;padding:.1em .32em}
pre{background:var(--sunken);border:1px solid var(--rule);border-radius:4px;font-size:12px;line-height:1.6;overflow-x:auto;padding:.85em 1em}
pre code{background:none;font-size:inherit;padding:0}
blockquote{border-left:2px solid var(--rule-strong);color:var(--ink-muted);margin-left:0;padding-left:1em}
table{border-collapse:collapse;display:block;font-size:13px;max-width:100%;overflow-x:auto}
th,td{border:1px solid var(--rule);padding:.4em .7em;text-align:left}
th{background:var(--sunken);font-weight:600}
hr{border:0;border-top:1px solid var(--rule)}
img{max-width:100%}`;
}
