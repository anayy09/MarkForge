# Action plan

What is wrong with MarkForge today, what it lacks, and the order in which to fix it. This is the
working checklist: tick an item only when its fix is in and its check passes in real Word or on a
real Markdown file.

Audited on 2026-12-30 at commit `a4ae2f5`. The findings describe that commit.

**Worked through on 2026-12-31.** Everything is done except the visual redesign (milestone 8), which
has a branch of its own, and what section 9 lists.

## 1. The short version

**The goal.** Convert Markdown to Word and Word to Markdown, with output that needs no cleanup.

**Where it stands.** All 742 tests pass, and the app is still not usable for that goal:

- **Some Word files do not open.** Ordinary content such as a link inside a footnote makes Word
  report the file as corrupted. Using any of the three templates we ship does the same.
- **Content disappears without a word.** Equations, images, HTML blocks, reference links and line
  breaks in table cells are dropped while the app says "nothing was lost".
- **The result looks wrong.** Every line gets extra spacing, code falls out of lists, numbering is
  off, and tables are cramped.
- **Word to Markdown leaves a mess.** Lines are glued together, codes such as `&#x20;` appear in the
  text, pictures vanish, and code loses its indentation.

**Why the tests did not notice.** They convert a file out and back through MarkForge and compare it
with itself. A fault on both sides cancels out, and no test ever opened a file in Word.

**The good news.** The structure of the project is sound, and most of the damage comes from a small
number of root causes. Milestones 1 and 2 are mostly small fixes and remove most of what a user
would notice.

## 2. How this was tested

- About 130 Markdown cases converted and opened in real Word.
- 61 documents written in real Word, plus Pandoc, Google Docs style and private specimens, converted
  to Markdown and compared with Pandoc.
- 198 single constructs and 70 real README files taken through a full round trip, twice.
- Ten reference documents, four realistic documents compared page by page, images in five formats.
- Equations in both directions, with a working prototype of the fix.
- A security review of file reading, output, servers, the GitHub Action and dependencies.
- The web app used by hand: convert, compile, PDF, errors, large files, mobile.

The most serious claims were reproduced a second time independently. These are marked **[2x]**.

**Reading an item.** `[ ]` **ID** (severity, effort) what happens, then the fix. Severity: *critical*
(file will not open, or content is lost or changed), *high* (visibly wrong in common documents),
*medium*, *low*. Effort: S (hours), M (a day or so), L (several days), as engineering size.
Short paths: `render-docx` means `packages/render-docx/src/index.ts`, and so on.

---

## 3. Roadmap

Each milestone leaves the app better than before and can ship alone.

| # | Milestone | Items | Done when |
| --- | --- | --- | --- |
| 0 | Safety net | Q-1 to Q-6 | Every output file is checked for package integrity in CI, and a one-command Word check exists |
| 1 | Files open, nothing vanishes silently, urgent security | W-1 to W-16, S-1 to S-8, E-1, E-3, E-4, A-1 | All cases in the audit set open in Word, and every dropped construct raises a warning |
| 2 | Word output looks right | L-1 to L-22 | The four realistic documents need no manual change in Word |
| 3 | Equations | E-1 to E-18 | The equation set becomes editable Word equations and comes back as TeX; prices survive |
| 4 | Clean Markdown from Word | M-1 to M-34 | The 61 Word documents give Markdown that can be pasted into GitHub as is |
| 5 | Images and templates | I-1 to I-7, T-1 to T-8 | Pictures survive both ways; a user's own Word file works as a template |
| 6 | A converter people can use | A-1 to A-19 | A first-time user can paste, preview, download and report a problem without help |
| 7 | Other formats, `fmt`, hardening | F-1 to F-7, X-1 to X-5, S-9 to S-16 | Every format offered is good enough to offer |
| 8 | Visual redesign | To be planned | Separate brief, after the features above work |

**Recommended first step:** milestone 0 and milestone 1 together. The safety net is what stops these
faults coming back.

---

## 4. Decisions needed

Defaults below are my recommendation. Work starts on them unless you say otherwise.

- [x] **D-1 What the app is about.** The home page sells "Agent context, compiled from your own
      documents". Recommendation: lead with Markdown and Word conversion, and move Compile to a
      secondary page.
- [x] **D-2 Hide formats that are not ready.** Recommendation: hide HTML, Excel and PowerPoint input
      and PDF output in the web app until their items in milestone 7 are done.
- [x] **D-3 Markdown flavours.** Three of seven (MDX, Docusaurus, MkDocs) produce output their own
      tools reject or misread. Recommendation: keep GitHub, CommonMark and Obsidian; remove the rest.
- [x] **D-4 Default look.** Recommendation: "Report" (Calibri, blue headings), with Academic and
      Minimal as choices. Specification in section 6.
- [x] **D-5 Feedback channel.** Recommendation: a "Report a problem" button that opens a pre-filled
      GitHub issue with version, formats and warning codes, and never the document itself.
- [x] **D-6 Page size.** Always US Letter today. Recommendation: choose from the browser's region,
      with a visible A4 or Letter switch.

---

## 5. Defects

### Q. Quality safety net (milestone 0)

- [x] **Q-1** (critical, S) No check that a `.docx` is well formed as a package. Add a test helper:
      every relationship id resolves and is unique, every part has a content type, every cell ends
      in a paragraph, no illegal characters. Run it on every DOCX any test produces.
- [x] **Q-2** (critical, S) Nothing opens output in Word. Add a script that opens a folder of files in
      a private Word instance, reports failures and exports page images. It runs on a Windows machine
      with Word, before each release; CI keeps Q-1.
- [x] **Q-3** (high, M) Test documents are hand-written XML, so they miss what Word really writes.
      Add genuine Word documents (author name removed) and the audit's Markdown cases.
- [x] **Q-4** (critical, S) Conversion steps drop unknown content silently. Make every fallback branch
      raise a warning, and add a test that no node type can pass without one.
- [x] **Q-5** (medium, M) Compare text and structure with an independent parser, not only with our own.
- [x] **Q-6** (medium, S) Several documents and code comments claim behaviour that is not true, such as
      "nothing vanishes" and "Pandoc reference documents work unchanged". Correct them as each item lands.

### W. Markdown to Word: files that fail and content that is lost (milestone 1)

#### Word refuses the file

- [x] **W-1** (critical, S) **[2x]** The same footnote cited twice. Two references share one id. Emit a
      cross-reference to the first, or repeat the note. `render-docx:711`
- [x] **W-2** (critical, S) **[2x]** A link inside a footnote. The link is registered against the wrong
      part. Give each part its own relationship table. `render-docx:673`
- [x] **W-3** (critical, S) **[2x]** A table nested in an HTML table. The cell must end with a
      paragraph. `render-docx:983`
- [x] **W-4** (critical, S) **[2x]** Control characters, for example pasted coloured terminal output.
      Strip them and warn. `packages/ooxml/src/xml.ts:65`
- [x] **W-5** (critical, M) **[2x]** Any reference document, including our three templates. Nine of ten
      tried failed. Four causes: relationships are overwritten, content types are not extended, `.dotx`
      type is kept, and footnote settings dangle. Merge into the template's parts instead of replacing
      them. `render-docx:1084, 1118`
- [x] **W-6** (critical, S) An embedded image followed by a new link or a footnote. Ids collide. Use one
      id allocator for the whole file. `render-docx:579`

#### Content disappears with no warning

- [x] **W-7** (critical, M) **[2x]** All raw HTML blocks vanish with their text: `<p align=center>`,
      `<div>`, `<details>`, `<h1>`, `<img>`. Most README headers are written this way. Parse them, and
      render what can be rendered. `render-docx:996`, `adapters-md:261`
- [x] **W-8** (high, S) **[2x]** Each invisible item leaves an empty paragraph: front matter, comments,
      link definitions, unpaired tags. This is one direct source of the "unnecessary lines".
- [x] **W-9** (critical, S) **[2x]** `<br>` disappears and joins words, including in table cells.
- [x] **W-10** (critical, S) **[2x]** Text in angle brackets disappears: `List<String>` becomes `List`
      and `<your-api-key>` becomes nothing. Unknown tag names are text.
- [x] **W-11** (critical, S) **[2x]** Reference links lose their address and reference images vanish.
      Resolve them once in the Markdown reader; that fixes every output format.
- [x] **W-12** (high, M) Inline HTML loses its formatting: `H<sub>2</sub>O` becomes `H2O`. Also `sup`,
      `u`, `mark`, `kbd`, `b`, `i`, `a href`. The writer already supports most of these.
- [x] **W-13** (high, M) Front matter is discarded. Use title, author and date for a title block and
      for the Word file properties, with a switch to turn it off.
- [x] **W-14** (high, M) Alerts such as `> [!WARNING]` lose their label and look like body text.
- [x] **W-15** (medium, S) Footnotes cited only inside another note, or never cited, disappear.
- [x] **W-16** (medium, S) Bold, italic and strike are lost on inline code; bold text inside a link
      loses the link colour.

Equations and prices are in section E. Images are in section I.

### L. Markdown to Word: layout and appearance (milestone 2)

- [x] **L-1** (high, S) **[2x]** **Extra space after every line, list item, code line and table row.** The
      style sheet states no spacing, so Word applies its own 8 pt after each paragraph. This is the
      main cause of the spacing complaint. `render-docx:1173`
- [x] **L-2** (high, S) **[2x]** Every paragraph of a list item gets its own number, so all later numbers
      are wrong. Number only the first. `render-docx:860`
- [x] **L-3** (high, M) **[2x]** Code, tables, quotes and headings inside a list item jump to the left
      margin. Pass the list indent down. `render-docx:863`
- [x] **L-4** (high, S) An item that starts with code, a heading or a table has no bullet; empty items
      are dropped and the rest renumber.
- [x] **L-5** (high, S) **[2x]** Task checkboxes are dropped. Write them as real checkboxes.
- [x] **L-6** (high, M) **[2x]** Tables: no padding, no width, no header styling, black grid, and the next
      paragraph touches the table. Style per section 6.
- [x] **L-7** (high, S) Column alignment is ignored, so numbers sit on the left.
- [x] **L-8** (high, S) **[2x]** Two tables in a row merge into one. Put a small paragraph between them.
- [x] **L-9** (high, M) Code has no box or shading, wide line gaps, and spell-check marks.
- [x] **L-10** (high, S) Times New Roman in black throughout, with no space before headings.
- [x] **L-11** (high, S) Footnotes have no number at the bottom of the page and use body size.
- [x] **L-12** (high, M) Links to headings (`[go](#section)`) are dead. Add bookmarks.
- [x] **L-13** (high, M) Headings, lists and code inside a quote leave the quote; nested quotes look the
      same as outer ones; quotes have no visible bar.
- [x] **L-14** (medium, S) Pressing Enter after a heading gives another heading.
- [x] **L-15** (medium, S) Files open in Compatibility Mode. Write a settings part.
- [x] **L-16** (medium, S) A numbered list nested in bullets starts with `a.`; its start number is ignored.
- [x] **L-17** (medium, S) Bullets are the same small dot at every level.
- [x] **L-18** (medium, S) Windows line endings add a stray space to each code line.
- [x] **L-19** (medium, S) `\newpage`, `\pagebreak` and page-break HTML do not break the page.
- [x] **L-20** (medium, M) Right-to-left text and tables are not marked as such.
- [x] **L-21** (low, S) Horizontal rule is heavy and unevenly spaced; styles are missing from the
      quick gallery; captions depend on a style that is not defined; no language is set.
- [x] **L-22** (low, S) List depth beyond nine loses its bullet; `colspan="999"` makes a 34-page table;
      soft breaks between Chinese lines add a space.

### E. Equations (milestone 3)

**A working route exists.** A prototype turned all 98 valid expressions in a set of 103 into real,
editable Word equations **[2x]** and gave a reason for the five it refused. All 24 equations written in
Word came back as valid TeX. It uses `temml` 0.14.1 (MIT licence, no dependencies) plus two small
converters of our own, about 68 KB compressed, loaded only when a document contains maths. The
ready-made alternatives were narrower, wrong on some input, or under a licence we should avoid.

#### Broken today

- [x] **E-1** (critical, S) **[2x]** Word to Word with a display equation gives a file Word refuses to
      open. One missing namespace. Do first. `render-docx:58`
- [x] **E-2** (critical, M) **[2x]** Every equation in Markdown vanishes from the Word file, in text,
      headings, tables, lists and footnotes, mostly with no warning. `render-docx:776, 996`
- [x] **E-3** (critical, S) **[2x]** Prices and variables are read as maths: "A price of $5 and $10"
      becomes "A price of 10", and `$HOME and $PATH` becomes `PATH`. Rule below. `adapters-md:68`
- [x] **E-4** (critical, S) **[2x]** One unclosed `$$` deletes the rest of the document with no warning.
- [x] **E-5** (critical, M) **[2x]** `\(...\)` and `\[...\]`, the usual form in AI answers, are mangled,
      and `fmt` damages them in the source file. Also bare `\begin{equation}` and `\begin{align}`.
- [x] **E-6** (critical, M) Word equations reach Markdown, HTML and PDF as raw XML: 24 equations made
      21 KB of it. Convert them to TeX.
- [x] **E-7** (critical, S) Equations within a sentence are dropped from Word to Word and Word to PDF.
- [x] **E-8** (high, S) `$$x^2$$` on one line is turned into inline maths.
- [x] **E-9** (high, S) HTML output and the web preview show raw TeX. Write MathML, which browsers display.
- [x] **E-10** (high, M) PDF output prints TeX source. Convert it, and check each equation separately so
      one failure cannot stop the PDF. This part has no prototype yet.
- [x] **E-11** (high, M) HTML input loses maths: x² becomes x2.
- [x] **E-12** (medium, S) A Word heading made only of an equation stops being a heading.
- [x] **E-13** (medium, S) A `math` code fence stays code, and GitHub's backtick form keeps its backticks.
- [ ] **E-14** (medium, M) Old MathType objects leave an internal comment. Keep their picture.

#### Missing

- [x] **E-15** (medium, M) Equation numbers with working `\label` and `\eqref`.
- [x] **E-16** (medium, S) `\newcommand` shared across the whole document.
- [x] **E-17** (medium, S) A line in the summary: "15 equations converted, 1 kept as text".
- [x] **E-18** (low, S) Prototype gaps: table lines inside `array`, `\big` sizes, a length limit for
      very long expressions, and a warning for `|` inside maths in a table.

**Rule for `$`.** A single `$` starts maths only if the next character is not a space, the character
before is not a letter or digit, and the next `$` follows a non-space and is not followed by a digit.
Otherwise it is an ordinary dollar sign. A `$$` block needs its closing `$$`.

**When an equation cannot be converted,** keep its source visible in the document and warn with the
line and the reason. Never drop it and never write an empty equation.

### M. Word to Markdown (milestone 4)

#### Content lost or changed

- [x] **M-1** (critical, S) **[2x]** **Shift+Enter glues lines together** and leaves a stray `\` with blank
      lines: `Regards,` and `Jane Doe` become `Regards,Jane Doe\`. The most direct cause of messy
      output. `packages/adapters-docx/src/runs.ts:219`
- [x] **M-2** (critical, S) **[2x]** Code loses all indentation and blank lines, even in files MarkForge
      wrote. Whitespace rules run before code is recognised. `packages/ir/src/normalize.ts:264`
- [x] **M-3** (critical, M) **[2x]** Text boxes and shape labels disappear.
- [x] **M-4** (critical, S) **[2x]** A footnote and an endnote share one label, so the endnote shows the
      wrong text. Number them together.
- [x] **M-5** (critical, M) **[2x]** Numbering restarts at 1 whenever a list is interrupted by a picture,
      table or paragraph. Every how-to document has this. `packages/adapters-docx/src/index.ts:454`
- [x] **M-6** (critical, S) Wingdings and Symbol characters vanish, such as ticks and arrows.
- [x] **M-7** (critical, S) Moved text (tracked) appears twice, with internal comments around it.
- [x] **M-8** (critical, S) Content in custom XML wrappers is cut at 200 characters and written as live HTML.

#### Visible mess

- [x] **M-9** (high, S) **[2x]** Codes such as `&#x20;` and `&#x74;` in the text, whenever bold or italic
      includes a space at its edge. Move spaces outside the marks.
- [x] **M-10** (high, S) **[2x]** Numbered headings become list items: `1. # Intro`.
- [x] **M-11** (high, S) **[2x]** A picture and its caption run together on one line.
- [x] **M-12** (high, S) Page and column breaks add rules or stray asterisks.
- [x] **M-13** (high, S) A blank line between list items splits the list.
- [x] **M-14** (high, M) List Bullet 2 and List Number 2 do not nest.
- [x] **M-15** (high, M) Too many backslashes: `snake\_case`, `AT\&T`, `https\://`. Escape only when needed
      and prove it by parsing the result again.
- [x] **M-16** (high, M) Table of contents comes out as dead links and page numbers. Drop or rebuild it.
- [x] **M-17** (high, M) Internal links and cross-references point nowhere.
- [x] **M-18** (high, S) **[2x]** Bold and italic applied through the Strong and Emphasis styles are lost.
- [x] **M-19** (high, M) Links stored as field codes lose their address; `#fragment` is cut from links.
- [x] **M-20** (high, S) Task checkbox state is lost. Pairs with L-5.
- [x] **M-21** (high, S) Column alignment is lost.
- [x] **M-22** (high, M) Code language is lost. Store it in the Word file on the way out.
- [x] **M-23** (medium, S) Reviewer comments and names are printed into the Markdown by default; a
      comment containing `-->` spills into the document. Leave comments out, with a notice.
- [x] **M-24** (medium, S) A deleted paragraph (tracked) leaves three blank lines.
- [x] **M-25** (medium, S) The document title is plain text. Make it a heading or front matter.
- [x] **M-26** (medium, S) A drop cap becomes a heading.
- [x] **M-27** (medium, S) Tables have no header unless "repeat header" is on.
- [x] **M-28** (medium, S) Two paragraphs in a cell turn the whole table into HTML. Use `<br>`.
- [x] **M-29** (medium, M) Guessed headings have wrong levels; prices in large type become headings.
- [x] **M-30** (medium, M) Legal numbering (`1.1.1`, `A.`, `a)`) becomes `1.` with no notice.
- [x] **M-31** (medium, M) SmartArt, charts and lines leave `<!-- markforge:unknown -->` in the text.
- [x] **M-32** (medium, M) Code recognised only by style name. Detect Consolas and Courier text too.
- [x] **M-33** (medium, M) Hand-typed bullets and numbers are not turned into lists.
- [x] **M-34** (low, S) Intense Quote, underlined links from Google Docs, double strikethrough, hidden
      text, headers dropped without notice, links on pictures.

### I. Images (milestone 5)

- [x] **I-1** (critical, M) **[2x]** No image in Markdown reaches Word: relative, embedded, remote or
      linked. Load embedded images everywhere, relative ones from the file's folder, and remote ones
      only if the user agrees.
- [x] **I-2** (critical, M) **[2x]** Every picture in a Word file becomes `![]()` with no file. Write a
      media folder in the CLI and a zip in the web app, with embedded images as an option.
- [x] **I-3** (high, M) The web app has no way to supply images. Accept a folder or zip, or images
      dropped with the Markdown.
- [x] **I-4** (high, S) Large images run off the page; unknown sizes are squashed to 4 by 3 inches. Read
      the real size and fit it to the page.
- [x] **I-5** (medium, S) `<img width>` and link or image titles are ignored.
- [x] **I-6** (medium, S) Warn clearly for EMF, WMF and TIFF, which browsers cannot show.
- [x] **I-7** (medium, M) Captions from the alt text or title, as real Word captions.

### T. Templates (milestone 5, after W-5)

- [x] **T-1** (high, M) The template's own numbering is overwritten: headings become "1." and the
      user's first list starts at 2. Append our numbering.
- [x] **T-2** (high, M) Styles missing from the template are created empty, so links, code, quotes and
      tables lose their look. Create them from our real defaults, and first try Word's own names.
- [x] **T-3** (medium, M) Our templates put sample text in the user's file, such as the header "Quarterly
      Ingest Review". Rebuild all three from section 6.
- [x] **T-4** (medium, S) The style map the CLI recommends is read by nothing.
- [x] **T-5** (high, M) The web app cannot use a template. Add "Use my Word file as the style", kept
      between visits on the user's own machine.
- [x] **T-6** (medium, M) Three built-in looks in the web app and CLI: Report, Academic, Minimal.
- [x] **T-7** (medium, S) Page size, margins and orientation.
- [x] **T-8** (medium, S) Page numbers, and a header or footer from the title.

### A. The web app (milestone 6)

#### Broken or misleading

- [x] **A-1** (critical, S) **Fixes would not reach returning visitors.** The engine is cached for a year
      under a fixed file name. Put a content hash in the name. `apps/web/next.config.ts:90`.
      *Do this before the first release.*
- [x] **A-2** (critical, S) The app says "nothing was lost" after dropping every equation. Follows from Q-4.
- [x] **A-3** (high, S) Loading Markdown converts it to Markdown. Default to Word for Markdown, and to
      Markdown for Word.
- [x] **A-4** (high, S) Dropping a second file onto the open document is not handled, so the browser may
      leave the page and lose edits.
- [x] **A-5** (high, M) Conversion runs on every edit and blocks the page: about 1.8 s for a 100 KB file and
      5.6 s for 400 KB (measured on a busy machine). Move it to a worker.
- [x] **A-6** (medium, S) Wording is for the developers: "Infer structure", "evidence", "span F1", "corpus
      floor", "ADR-0003". Rewrite for users and hide advanced options.
- [x] **A-7** (medium, S) Error text is technical or wrong. See S-14.
- [x] **A-8** (medium, S) `.txt` is refused; `.doc` gets no advice on what to do.
- [x] **A-9** (medium, S) On a phone the toolbar scrolls sideways and an empty panel fills the screen.

#### Missing

- [x] **A-10** (critical, S) **Paste or type Markdown.** There is no way in except a file.
- [x] **A-11** (high, M) **Preview of the Word file.** Today only "3,168 bytes" is shown.
- [x] **A-12** (high, S) **Copy as rich text**, to paste straight into Word, Outlook or Google Docs.
- [x] **A-13** (high, M) **Paste from Word, Google Docs or a web page** to get Markdown. Needs F-1.
- [x] **A-14** (high, S) **Report a problem** (decision D-5), plus a one-click "Was this right?".
- [x] **A-15** (high, S) A plain summary after each conversion: what converted, what changed, where.
- [x] **A-16** (medium, M) Several files at once, downloaded as a zip.
- [x] **A-17** (medium, S) Keep the current draft and settings after a reload, on the user's machine only.
- [x] **A-18** (medium, S) "AI answer" clean-up: citation markers, `\(...\)` maths, stray asterisks.
- [x] **A-19** (medium, M) Table of contents option for Word output; `[TOC]` is printed as text today.

### S. Security and robustness

#### Urgent (milestone 1)

- [x] **S-1** (critical, M) **[2x]** **Exporting to PDF runs document text as code.** A crafted Markdown file
      can print the contents of files in the working folder into the PDF. Ordinary text such as
      `` `foo`(bar) `` also fails, and everything after `//` is deleted. Emit text as strings and give
      the compiler no file access. `packages/render-pdf/src/typst.ts:19`
- [x] **S-2** (critical, S) **[2x]** **`fmt` overwrites files it should not touch.** It destroyed an Excel
      workbook and flattened a Python file, and reported success. Accept only Markdown, check the
      encoding, and write through a temporary file. `packages/cli/src/index.ts:493`
- [x] **S-3** (critical, S) **[2x]** UTF-16 and Windows-1252 files turn to garbage, reported as success.
- [x] **S-4** (high, S) The GitHub Action pastes inputs into a shell. A file name can run a command in
      a workflow that passes changed file names. `action.yml:109`
- [x] **S-5** (high, M) A crafted Markdown file can run script in the web preview. Show previews in a
      sandboxed frame with a strict content policy, and add site security headers.
- [x] **S-6** (high, S) One malformed request stops `markforge serve`. `packages/http/src/index.ts:188`
- [x] **S-7** (high, S) Next.js 15.5.22 has published critical advisories, probably not reachable in
      this setup. Upgrade to 15.5.29 or later.
- [x] **S-8** (medium, S) The preview loads remote images although the page says nothing leaves the tab.
      Ask first.

#### Hardening (milestone 7)

- [x] **S-9** (high, M) A 351-byte spreadsheet can use 12 s and 390 MB; stray far cells in real files do
      the same. Clamp table sizes and cap total cells.
- [x] **S-10** (medium, M) No limits on unzipping or conversion time, and no rate limit on the upload route.
- [x] **S-11** (medium, S) The MCP server follows links out of its folder, for reading and writing.
- [ ] **S-12** (medium, M) Large list-heavy files are slow to parse; many `<style>` tags are quadratic.
- [ ] **S-13** (medium, S) Outdated dependencies, including the PDF reader; no update bot; actions are
      not pinned to commits.
- [x] **S-14** (medium, S) Misleading errors: a password-protected file is called "not a readable ZIP
      container", an old `.doc` is called a ZIP, and empty files give the same text.
- [x] **S-15** (low, S) Dangerous links (`javascript:`, `file:`) and a template's macros and remote
      template pass through without notice.
- [x] **S-16** (low, S) Very deep nesting and names like `constructor` give confusing errors.

### F. Other formats (milestone 7)

| Format | Today | Do |
| --- | --- | --- |
| HTML output | Good after F-3 | Keep |
| PDF input | Good for prose, tables flatten | Keep, label "text only" |
| PDF output | Fails or deletes text | Hide until S-1 and F-4 |
| HTML input | Joins separate blocks onto one line | Hide until F-1 |
| Excel input | Wrong dates, exposes hidden sheets | Hide until F-5 |
| PowerPoint input | Notes on the wrong slide | Hide until F-6 |

- [x] **F-1** (critical, L) **[2x]** HTML input: `<div>One</div><div>Two</div>` gives `OneTwo`. Use a standard
      HTML parser, treat blocks as blocks, and handle Word and Google Docs HTML.
- [x] **F-2** (high, S) HTML input: common characters such as `&eacute;` stay as codes; bold set by style is lost.
- [x] **F-3** (critical, S) HTML output re-indents code, which changes it. The title is always "Document".
- [x] **F-4** (high, L) PDF output has no images, no typeset maths, no checkboxes, no alignment, and
      footnote markers in the wrong place. Long code runs off the page.
- [x] **F-5** (critical, M) **[2x]** Excel: 25 December 2026 becomes `46381`, 25.6% becomes a raw number, and
      hidden sheets are exported.
- [x] **F-6** (critical, M) PowerPoint: speaker notes attach to the wrong slide; tables become lists.
- [x] **F-7** (high, S) Remove or repair the flavours in decision D-3. Obsidian must keep `[[links]]`.

### X. `fmt`, the Markdown formatter (milestone 7, after S-2)

- [x] **X-1** (high, M) **[2x]** It joins every wrapped line, which breaks `:::note` blocks and definition lists.
- [x] **X-2** (high, M) It rewrites HTML tables and loses their sizes, alignment and line breaks.
- [x] **X-3** (high, S) **[2x]** It escapes wikilinks, `[TOC]` and template tags, and can break a link that
      contains `$`.
- [x] **X-4** (high, S) It corrupts MDX files. Refuse them.
- [x] **X-5** (medium, M) It changes 68 of 70 README files. Keep the author's bullets, rules, numbering
      and line endings by default.

---

## 6. Default Word style ("Report")

Mock-ups were checked in Word. Academic and Minimal change fonts, colours and table lines only.

| Element | Setting |
| --- | --- |
| Base | Spacing stated explicitly as zero, so Word adds none of its own |
| Body | Calibri 11, 8 pt after, line spacing 1.12, left aligned |
| Heading 1 | 20 pt bold, dark blue `1F3864`, 0 before, 8 after |
| Heading 2 | 15 pt bold, 18 before, 6 after |
| Heading 3 | 12.5 pt bold, 14 before, 4 after |
| Heading 4 | 11 pt bold, 12 before, 3 after |
| All headings | Stay with the next paragraph; Enter gives body text |
| Lists | No gap between tight items, normal gap after the list; round, open and square bullets |
| Quote | 3 pt blue bar on the left, grey text, 14 pt indent |
| Code | Consolas 9.5 on light grey with a thin border, no spell-check |
| Table | Full width, padded cells, thin light grid, bold shaded header, 10 pt text, alignment kept |
| Rule | Thin grey line |
| Footnote | 9 pt, numbered |

Academic: Cambria 11.5, black headings, three-line tables, left aligned. Minimal: Aptos 10.5 with
Calibri as the fallback, light large headings, horizontal table lines only.

## 7. What already works: do not break it

- Headings 1 to 6, paragraphs, bold, italic, strike, inline code, plain links, hard line breaks.
- Bullets and numbers to nine levels, mixed nesting, start numbers, restarts.
- Merged table cells, escaped pipes, empty cells, repeated header rows.
- Footnotes in headings, tables, lists and quotes, including several paragraphs.
- Chinese, Arabic text, emoji, smart quotes, non-breaking spaces.
- Empty paragraphs used as spacing in Word are cleaned correctly.
- Tracked insertions and deletions within a paragraph.
- Repeated round trips do not add blank lines.
- The Compile page works on its sample set, though it repeats some sentences.
- XML entity attacks, path traversal in archives, and HTML escaping of Word text are handled. No
  secret was found in the git history.

## 8. Not tested yet

- LibreOffice, Google Docs, Pages, Word for Mac and older Word versions.
- The deployed website; everything ran locally.
- A live Google Docs export (imitated by hand).
- Scanned PDFs, malicious PDFs, and Firefox and Safari.
- `agentify` quality beyond its sample set.

## 9. What is left

- **E-14** Old MathType equations: an object with no picture is left out with a warning. Keeping the
  picture is written and untested, because no available file has one.
- **S-12** HTML with many style tags is linear now. Very long list-heavy Markdown is still slow: most of
  the time goes into numbering every node of the document, which some readers do twice.
- **S-13** No package has a known advisory, updates are proposed automatically, and actions are pinned.
  The PDF reader library is still two major versions behind.
- **M-30** The notice exists. An option to write legal numbering as text does not.
- **T-7** Margins can be set through the API and not from the command line or the page.

Known differences after Markdown to Word and back are listed, each with its reason, in
`packages/core/test/word-round-trip.test.ts`.
