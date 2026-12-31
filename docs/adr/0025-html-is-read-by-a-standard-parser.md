# ADR-0025: HTML is read by a standard parser, and what we write is made safe

- Status: **Accepted**
- Date: 2026-12-31
- Relates to: `docs/ACTION-PLAN.md` items F-1 to F-3, S-5, S-12, S-15, S-16; ADR-0015
- Enforced by: packages/adapters-html/test/pages.test.ts

## Context

HTML was read by a hand-written parser that knew a handful of entities and put loose text straight
under the document. `<div>One</div><div>Two</div>` became `OneTwo`, and a real web page became one
line. HTML cannot be read by a small parser: half of the standard is about recovering from what
people actually write.

## Decision

**`parse5` reads HTML.** It implements the standard's own algorithm, so MarkForge sees the page a
browser sees. It is MIT licensed, needs no DOM, runs in Node and in a browser, and has one dependency.

**A second step turns that tree into paragraphs.** Block elements end a paragraph and inline ones do
not. It also recognises what Word, Google Docs, KaTeX and MathJax write.

**HTML we write is made safe.** Scripts, event handlers and addresses that run code or open local
files are removed, and the user is told. Raw HTML in a Markdown file goes through the same filter.

## Rejected alternatives

**Repair the hand-written parser.** Every repair would re-create a page of the standard.

**A DOM such as jsdom.** Far larger, and a DOM can run scripts and load files, which a converter
should not be able to do.

## Consequences

The browser bundle grows by the size of the parser. Nesting deeper than 256 levels is kept as plain
text, with a notice, because the document tree is walked by functions that call themselves.
