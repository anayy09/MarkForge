/** The page's own look. Plain on purpose: a reader opens this file in a browser and prints it. */
export const DEFAULT_STYLESHEET = `
:root { --fg: #1f2328; --bg: #fff; --muted: #59636e; --border: #d1d9e0; --soft: #f6f8fa; --link: #0969da;
  --note: #0969da; --tip: #1a7f37; --important: #8250df; --warning: #9a6700; --caution: #cf222e; }
@media (prefers-color-scheme: dark) {
  :root { --fg: #e6edf3; --bg: #0d1117; --muted: #9198a1; --border: #3d444d; --soft: #161b22; --link: #6cb6ff;
    --note: #6cb6ff; --tip: #57ab5a; --important: #b392f0; --warning: #daaa3f; --caution: #ff7b72; }
}
:root { color-scheme: light dark; }
* { box-sizing: border-box; }
body { max-width: 46rem; margin: 2.5rem auto; padding: 0 1.25rem;
  font: 16px/1.6 system-ui, -apple-system, "Segoe UI", sans-serif; color: var(--fg); background: var(--bg);
  overflow-wrap: break-word; }
h1, h2, h3, h4, h5, h6 { line-height: 1.25; margin: 1.8em 0 0.6em; }
h1 { font-size: 1.9em } h2 { font-size: 1.45em } h3 { font-size: 1.2em } h4, h5, h6 { font-size: 1em }
body > :first-child { margin-top: 0; }
a { color: var(--link); text-underline-offset: 0.15em; }
p, ul, ol, dl, pre, blockquote, figure, aside { margin: 0 0 1em; }
ul, ol { padding-left: 1.75em; } li > ul, li > ol { margin-bottom: 0; } li + li { margin-top: 0.2em; }
li > pre, li > table, li > blockquote, li > aside { margin-top: 0.6em; }
.contains-task-list { list-style: none; padding-left: 0.25em; }
.contains-task-list .contains-task-list { padding-left: 1.75em; }
code, pre { font-family: ui-monospace, SFMono-Regular, Consolas, monospace; font-size: 0.875em; }
code { background: var(--soft); padding: 0.15em 0.35em; border-radius: 4px; }
pre { background: var(--soft); border: 1px solid var(--border); padding: 0.9rem 1rem; overflow-x: auto; border-radius: 6px; line-height: 1.45; }
pre code { background: none; padding: 0; font-size: 1em; }
table { border-collapse: collapse; display: block; width: max-content; max-width: 100%; overflow-x: auto; margin: 0 0 1em; }
th, td { border: 1px solid var(--border); padding: 0.45em 0.8em; text-align: left; vertical-align: top; }
thead th { background: var(--soft); }
th > :last-child, td > :last-child, li > :last-child, aside > :last-child, blockquote > :last-child { margin-bottom: 0; }
blockquote { padding-left: 1rem; border-left: 3px solid var(--border); color: var(--muted); }
hr { border: 0; border-top: 1px solid var(--border); margin: 2em 0; }
img { max-width: 100%; height: auto; }
figcaption { color: var(--muted); font-size: 0.9em; margin: 0.4em 0; }
dt { font-weight: 600; } dd { margin: 0 0 0.8em 1.5em; }
.admonition { --accent: var(--note); border-left: 4px solid var(--accent); padding: 0.6rem 1rem; }
.admonition-title { color: var(--accent); font-weight: 600; margin-bottom: 0.3em; }
.admonition-tip { --accent: var(--tip); } .admonition-important { --accent: var(--important); }
.admonition-warning { --accent: var(--warning); } .admonition-caution { --accent: var(--caution); }
.toc ul { list-style: none; padding-left: 1.25em; } .toc > ul { padding-left: 0; }
.math-display { overflow-x: auto; margin: 0 0 1em; text-align: center; }
.footnotes { border-top: 1px solid var(--border); margin-top: 2.5em; padding-top: 1em; font-size: 0.9em; color: var(--muted); }
.footnote-ref a, .footnote-back { text-decoration: none; }
@media print {
  body { max-width: none; margin: 0; padding: 0; font-size: 11pt; }
  pre { white-space: pre-wrap; } table { display: table; width: auto; }
  h1, h2, h3, h4 { break-after: avoid; } pre, tr, figure, .admonition { break-inside: avoid; }
}
`.trim();
