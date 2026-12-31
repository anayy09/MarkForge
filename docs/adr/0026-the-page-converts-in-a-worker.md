# ADR-0026: The web page converts in a worker and previews what it made

- Status: **Accepted**
- Date: 2026-12-31
- Relates to: `docs/ACTION-PLAN.md` items A-1 to A-19, S-5, S-8; amends ADR-0015
- Enforced by: apps/web/test/privacy.test.ts

## Context

The page ran the engine on its own thread, on every edit, so a 100 KB document froze it for more
than a second. The engine was cached for a year under a fixed name, so a visitor who came back would
have kept the old one after every fix. Previews were put into the page itself, behind a list of
forbidden tags that two crafted inputs got past. Word output had no preview at all.

## Decision

**The engine runs in a Web Worker.** A run that is out of date or takes over 60 seconds is stopped by
ending the worker. It is still the bundle the surface parity check measures.

**Files with a long cache life have a hash in their name.**

**Every preview is a sandboxed frame with no script and its own content policy.** That replaces the
list of forbidden tags: what cannot run needs no filter to catch it.

**The Word preview draws the real output, with the looks worked out by the page.** `docx-preview`
(Apache-2.0, loaded only when a Word preview is shown) builds the structure. It draws only what a file
says outright, and a Word file leaves most of its looks to styles, table conditions and numbering. The
page works those out first, in the order Word applies them, and draws equations itself as MathML. The
page calls the result an approximation, because only Word knows how Word lays out a page.

**The PDF writer is fetched when PDF is chosen, without a question.** The finished pages are drawn with
pdf.js, because the viewer in the browser cannot be sized or themed. The Word pages stay until the first
PDF page is ready.

**One hidden frame may be measured by the page.** Breaking a document into pages needs its real layout, so
it is laid out once in a frame with `allow-same-origin`. That frame has no `allow-scripts` and the same
content policy as the visible one, so nothing in the document can run there either.

**Nothing leaves the page unless the user sends it.** PDF, Excel and PowerPoint input ask before
uploading. The server only reads the file, in a process that is ended at the time limit, and the page
writes the result. A problem report
opens a GitHub issue form holding version, formats and warning codes, never text or a file name.

## Rejected alternatives

**Preview Word output by converting it back to HTML with our own reader.** A fault made by the writer
and undone by the reader would look fine in the preview and wrong in Word.

**A feedback service.** It would receive people's documents, need running, and answer nobody.

## Consequences

The frame cannot follow links or run scripts, so a preview is to look at. `docx-preview` needs the
page's own thread, so long documents are previewed on request.
