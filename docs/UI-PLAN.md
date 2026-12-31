# Website plan

The website, judged from scratch and planned again. The conversion engine is not part of this; see
[`ACTION-PLAN.md`](ACTION-PLAN.md) for that. The layout follows the second wireframe. The first had the
right order and looked boxy, so the panels and dividing lines went.

## How it was judged

On 2026-12-31, four reviewers worked separately on the running site, in both themes, on a desktop and a
phone, without knowing each other's opinion or the owner's: a first-time visitor playing a student, an
office worker and a developer; an interaction designer; a visual designer and plain-language editor; and
a researcher who compared twelve similar tools. The same document was also opened in real Word and set
beside the site's preview.

All three visitors ended up with a correct file. What fails is everything around the conversion.

## What is wrong

Severity: **A** stops or misleads people, **B** slows or confuses them, **C** is untidy.

| Id | Sev | Finding | Cause |
| --- | --- | --- | --- |
| F1 | A | The preview makes a good file look bad: no shading on table headings, stray bullets beside checkboxes, equations squeezed to the left or stacked letter by letter. Word shows the same file correctly. | The preview library does not mark the first table row, writes equations with the wrong tags, and draws its own bullets. |
| F2 | A | Text that lost its headings and tables when it was copied becomes one paragraph, under "Converted. Nothing was lost." | The message compares the result with what was pasted, not with what the person copied. |
| F3 | A | The controls run against the task. The output format comes before the document, "Open a file" is at the bottom, Download is in the middle and the options are at the far right. Download is the 17th stop of the Tab key. | Controls are grouped by panel and not by step. |
| F4 | A | 25 controls are visible at once. Most jobs need three. | Everything has a permanent place. |
| F5 | A | The home page does not let anyone start. It shows raw `<table>` code, internal test names and "0.0%", and the headline depends on the word Markdown. | It argues for the product instead of being it. |
| F6 | B | The page preview is too small on narrow screens: about 47% of its size at 1024 px and 46% on a phone, with no zoom. | Fitting to the width is the only mode, and the options always take 280 px. |
| F7 | B | An opened Word file fills more than a third of the screen with "3 KB". The original and the result cannot be compared. | The source is never drawn. |
| F8 | B | Citation marks from AI chats stay in the document until someone finds an unticked box. | The clean-up is off, and nothing says it is needed. |
| F9 | B | "Structure" shows program terms, replaces Download, and never finishes when PDF is chosen before its setup. | A developer tool sits in the main bar. |
| F10 | B | "Compile" says nothing about what it does. It shows "Targets", "Traced" and an internal id, has five tabs all named `SKILL.md`, and cannot download everything at once. | The words come from the code. |
| F11 | B | Two copy buttons, and nothing says which one a wiki or an email needs. | |
| F12 | B | Text is 11 or 12 px nearly everywhere, and 10 px in places. | |
| F13 | B | Borders of checkboxes and fields are 1.6 to 1 in light and 1.9 to 1 in dark. The guideline is 3 to 1. Small grey labels in dark are 4.3 to 1, below 4.5. | |
| F14 | B | The dark theme is the light one turned over. The dialog backdrop makes the page lighter, and the buttons look like another brand. | |
| F15 | B | On a phone the options are below the preview they change, Download scrolls away, and "drop it anywhere" is offered. | |
| F16 | B | "Nothing is uploaded" is shown on a page that also takes PDF, Excel and PowerPoint, which are uploaded. The upload question says a browser cannot read them, which is untrue of a PDF. | |
| F17 | B | Using a company's own Word template works very well and is mentioned nowhere on the home page. | |
| F18 | C | Signs of a generated page: a serif headline with one italic word, small spaced capitals in monospace, rows of statistics, slogan headings with a full stop, pairs of buttons, an off-white ground with one navy accent. | |
| F19 | C | Error codes such as `MF-IMAGE-0001` are shown to everyone. | |
| F20 | C | "Was this right? Yes" sends nothing to anyone. | |
| F21 | C | The home page example put values under the wrong headings when merged cells were split. **Fixed already**, in the engine. | |

## What must not be lost

- It converts while you type or paste, without a Convert button.
- Pasted formatting becomes headings and tables, with a way back.
- It asks before a file is sent, and says what is sent.
- Undo after starting over or replacing a document.
- Errors that say what to do next.
- A file can be dropped anywhere.
- The list of what changed. No other tool in the comparison has one.
- One clear Download button. No account, no ads.

## Decisions

1. **The converter is the home page.** Nearly every tool compared does this. `/forge` leads there, so old
   links keep working.
2. **One place to begin:** a large box to paste into, with "Open a file" in it. The result follows from
   what came in.
3. **The page floats on a desk, and one dock under it holds what can be done with it,** in order: the
   format, style, options, copy and download. On a phone the same dock is at the thumb.
4. **Styles are shown as the person's own document in each one.** The rest is behind Options, on a sheet
   that floats. Something is offered when the document needs it, and not before.
5. **The original is shown beside the result**, for Word files too.
6. **Problems are marked where they are,** with their fix, and counted above the result.
7. **The agent files get their own page and a name that says so**, with one link from the home page.
8. **Light by default,** whatever the system prefers. Light is white sheets on a pale blue desk.
9. **Dark is a soft charcoal,** with neutral surfaces, white text, blue on the main action, and a faint
   blue at the top of the page. It opens only from its button. The page is shown on dark paper, with a
   button for white paper. The file that is downloaded is never changed by it. A blue-tinted, a lighter
   grey and a black version were drawn and turned down.
10. **One typeface for the site,** Figtree, at 16 px and never under 14. Monospace only for code and
    Markdown. Shape comes from rounding, tone and shadow, and lines are used only where tone cannot show an
    edge.
11. **Choosing PDF is enough.** The part that makes PDFs is fetched at once, without a question, with its
    progress above the page. The Word pages stay on screen until the first PDF page is drawn, so there is
    never an empty screen.
12. **Plain words.** If a sentence explains the interface, the interface changes instead.

## The work

### 1. A preview that can be trusted

- [x] P-1 Table headings, first columns and banded rows look as they do in Word.
- [x] P-2 Equations are drawn properly, centred where they are in Word.
- [x] P-3 Checkboxes, bullets, numbers, code and quotes match Word.
- [x] P-4 Fit, larger and smaller, remembered. On a phone, text can be read without zooming.
- [x] P-5 Compare the preview with real Word on 20 documents, side by side, before this counts as done. 28
      were compared by eye, and the number of pages agrees in all 39 that were opened. Still different: a
      picture placed relative to the page, text on both sides of a floating picture, rows cut across two
      pages, and charts, which are shown as a box.
- [x] P-6 A Word file that was opened is drawn as the original.
- [ ] P-7 Test on a real phone. One simulated phone cut the page off on the left; two others did not.

### 2. The converter

- [x] C-1 The start screen: headline, paste, open, examples, one line on privacy.
- [x] C-2 The working screen: the text on a sheet, the page on the desk, the dock under it.
- [x] C-3 The format already open is not offered. Tidying Markdown moves into the menu of the text.
- [x] C-4 Styles as small drawings of the document itself, with "Use another Word file" beside them.
- [x] C-5 Options as one floating sheet, grouped, nothing nested deeper than one level.
- [x] C-6 Citation marks are found and offered for removal.
- [x] C-7 A paste without any formatting is recognised, and says how to copy it better.
- [x] C-8 "Things to check" above the result, each marked at its place, with its fix.
- [x] C-9 Markdown results lead with Copy, and say that it suits wikis, GitHub and notes apps. Word results
      copy for Word or email.
- [x] C-10 Several files convert at once without another click, each with its own download.
- [x] C-11 The upload question in the new words. The PDF setup asks nothing and shows its progress.
- [x] C-12 Structure, JSON and error codes leave the main screen. The report still includes the codes.
- [x] C-13 The question that sends nothing is removed.

### 3. The home page below the tool

- [x] H-1 One example document in three styles, drawn by hand so that nothing is loaded for it. The examples
      people can open are converted by the real engine.
- [x] H-2 What comes across, and company templates, in two sentences.
- [x] H-3 One link to the agent files.
- [x] H-4 Statistics, test names and slogans are removed. The figures stay in the documentation.
- [x] H-5 A Help page: what does not convert well, how files are handled, and how to copy from an AI chat.
- [x] H-6 A proper page for an address that does not exist.

### 4. AI agent files

- [x] G-1 A headline and one sentence that say what the files are for.
- [x] G-2 The new names throughout, and no internal ids.
- [x] G-3 Click a line to see its source.
- [x] G-4 Tabs that can be told apart, and one button to download everything.

### 5. Phone

- [x] M-1 "Your text" and "Result" as two views, opening on the result.
- [x] M-2 The dock fixed at the bottom of the screen, as one slim row. Download across the full width was
      built and was far too large.
- [x] M-3 Format, style, options and copy in the same dock.
- [x] M-4 Everything one can tap is at least 44 px high.

### 6. Look

- [x] L-1 Colours, type and spacing defined once, for light and for dark.
- [x] L-2 Every pair of colours measured: text 4.5 to 1, controls 3 to 1.
- [x] L-3 Dark paper keeps the pictures and the colours of the document recognisable, and dialogs darken
      the page behind them.
- [x] L-5 Pasting carries the text from the start screen into its sheet in one movement, and nothing moves
      when motion is reduced.
- [x] L-4 Every sentence on the site rewritten or removed, following the editor's table.

### 7. Proof

- [x] T-1 The Tab key goes: document, format, style, options, copy, download.
- [x] T-2 Everything works with the keyboard, and with motion reduced.
- [x] T-3 Checked at 390, 768, 1024, 1440 and 1920 px, in both themes, by looking.
- [x] T-4 The same three visitors do the same tasks again. None may meet an **A** finding. They met four, and
      all are fixed: a download could hold the text from before the last edit; a PDF ignored the style, page
      size, header and page numbers chosen for Word; "Keep my lines" silenced the warning about lost headings
      for every later document; and the MCP settings file was not valid JSON, so it is no longer offered.
- [x] T-5 The files are the same bytes as before. The one exception is a PDF with a style or page setting,
      which used to ignore it.
- [x] T-6 The site still builds and deploys, and old links still lead somewhere.
- [x] T-7 The README had no picture of the site. It has one now.

## Known and left

- A PDF is set in a serif font, because the fonts that ship with MarkForge have no match for the one Word uses.
- Headings and lists in an Arabic or Hebrew PDF start on the left. The paragraphs are right.
- An equation with a mistake in it is printed as it was typed, without a warning.
- Not tried on a real phone, in Safari or in Firefox, or with a screen reader.
- The AI agent files page has the new design and the old results. What it should become is planned separately.

## Order

The preview first, because everything else frames it. Then the look and the converter together, the phone
with them and not afterwards, then the home page, the agent files, and the proof.

## Not in this plan

Accounts, sharing, saved history on a server, and using a language model on the site.
