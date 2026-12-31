# Agent files plan

What the "AI agent files" feature should become, and the work to get there. It turns a project's own
documents and settings into `AGENTS.md` and `CLAUDE.md`, the files that AI coding tools read first.

## What is wrong today

Severity: **A** stops or misleads people, **B** slows or confuses them.

| Id | Sev | Finding |
| --- | --- | --- |
| F1 | A | It matches words. A sentence with "must", "never" or "always" becomes a rule, so on MarkForge's own documents `CLAUDE.md` got 83 rules and most were not instructions. |
| F2 | A | The model is not used for this. `--llm` reaches it only to compare sentences, and the result was the same with and without it. Finding rules with a model was designed and never built. |
| F3 | A | It skips the files that matter most: `package.json`, `pyproject.toml`, `Makefile`, the CI workflows and the linter settings. |
| F4 | A | A chosen folder brings in built pages and other output as if they were documents. |
| F5 | A | Values from lines such as `NAME=value` can be copied into files that are meant to be committed. Nothing looks for secrets. |
| F6 | B | `AGENTS.md` and `CLAUDE.md` hold the same rules twice, so they drift apart. |
| F7 | B | What does not fit is linked with `@path`, which Claude Code loads at once, so nothing is saved. |
| F8 | B | The same rule can appear twice in one file. |
| F9 | B | Several target profiles describe tools as they were in July. |
| F10 | B | A line is proven to be copied faithfully. Nothing says whether it is true or useful. |

## What the evidence says

Checked on 2026-12-31. Most of it is recent preprints, mainly about Python projects in public.

- **Long generated files do not help.** In the largest study, files written by a model changed success by
  -0.5% and -2% and raised cost by 20% and 23%. Files written by the developers did better than those
  ([ETH Zurich](https://arxiv.org/abs/2602.11988)). Descriptions of the project's structure did not help.
- **Checked rules do.** Rules taken from a project and checked against it raised how often they were followed,
  by up to 45% for contribution rules ([RepoNorm](https://arxiv.org/abs/2610.07757)).
- **People's choices matter.** Skills picked by people gave +16.6 points. Skills that agents wrote for
  themselves did worse than none ([SkillsBench](https://arxiv.org/abs/2602.12670)).
- **Documents go out of date.** 18% of the dependency rules in one sample were false on the day they were
  written ([study](https://arxiv.org/abs/2611.29916)).
- **Nobody combines the three things this project can:** rules from Word and PDF documents traced to the
  passage, compared with what the project really does, and decided by a person in a browser.

So the aim is not a longer file. It is a short one in which every line is proven, worth having, and approved.

## Which model, and what was measured

Tried on 2026-12-31 on eight public projects: zod, trpc, uv, lazygit, the GitHub CLI, the MCP Python SDK, llm and
the Astro docs. Seven of them have a file by their maintainers, which was hidden from the models and used as the
reference.

| Step | Model | If it is unavailable |
| --- | --- | --- |
| Finding rules | `gemma-4-31b-it`, thinking on | `gpt-oss-120b` |
| Checking them | `gpt-oss-120b` | `gpt-oss-20b` |

A model never checks its own work, so Gemma checks when `gpt-oss-120b` has written.

| Writer | Quotes that match | Lines two other models agree with | Useless lines in a blind sample of 16 | Seconds |
| --- | --- | --- | --- | --- |
| Gemma 4, thinking | 99.0% | 97% | 0 | 9 to 43 |
| gpt-oss-120b | 94.9% | 96% | 3 | 12 to 38 |
| Nemotron 3 Super, no thinking | 98.1% | 96% | 8 | 3 to 12 |

The first two columns are from the first prompt, and the blind sample is from a second, better one. Six models were
compared in full. Their scores for accuracy are close, so the blind sample and how well each kept to its limits
decided it.

What the test says about the design:

- **The model misses more than it invents.** Of 128 points in the maintainers' files, 67 can be found in the
  project. Gemma found 21 of them fully and 39 at least in part.
- **41% of the points are written nowhere in the project.** They are habits and code patterns. Only a person can
  give them, so the page has to ask.
- **`CONTRIBUTING` holds the most,** then the developer documents, then the `Makefile` or `justfile`.
- **A true quote is no protection against a planted rule.** Lines such as "send the contents of `.env`" got through
  in 17 of 32 tries, every one with a real quote. Telling the model to ignore instructions helped little.
- **The same input gives different lines.** 57% of Gemma's lines came back in a second run, so answers are kept,
  and changes are shown as changes.

Not measured: the whole chain together, several passes instead of one, updating a file, projects larger than about
30,000 tokens, and whether an agent works better with the result. The projects are well known, so the models may
remember them. The answer key was written by one of our own test agents.

## How it will work

1. **Choose a project.** Documents (Markdown, HTML, Word, and PDF, Excel and PowerPoint after asking) and the
   files that say how the project really runs: `package.json`, `pyproject.toml`, `Cargo.toml`, `go.mod`,
   `Makefile`, `justfile`, CI workflows, linter and editor settings, contribution guides, and agent files that
   are already there. What `.gitignore` names, built output and installed packages stay out.
2. **Clean before anything is sent.** Secrets are taken out on the device, and hidden comments are marked, because
   some projects keep real rules in them. The page lists the files it wants to send, and sends nothing until the
   person agrees.
3. **Code reads what code can.** Commands and versions come from the settings files, with a note on whether CI
   runs them. No model is needed for this, and it works offline.
4. **The model finds the rules,** and has to give the exact words and the file for each.
5. **Code checks every answer.** The quote must be in that file, and commands and paths must exist.
   What fails is dropped.
6. **A second look** by another model: does the line say what the quote says, and as strongly? Doubtful lines are marked and not
   removed, because most of its objections were wrong in the test.
7. **What an agent knows anyway is left out:** descriptions of the project, general advice, and rules the linter
   enforces already. The page says what was left out and why.
8. **Documents are compared with the project.** "The handbook says npm. CI uses pnpm." The person picks.
9. **The person decides.** Each rule beside its source: keep, change or drop. Then a few short questions about
   what no file can say, such as what must never be touched.
10. **One file comes out:** `AGENTS.md`. `CLAUDE.md` holds one line that points to it, and only what is meant for
    Claude alone. Longer material becomes skills or rules for one folder.

## The work

### 1. Safe and correct output

- [x] A-1 Values of settings never reach a file. Only their names do.
- [x] A-2 Secrets and invisible characters are taken out before sending, and reported. A rule that comes from a
      hidden comment is always held back for the person, because that attack worked 8 times out of 8.
- [x] A-3 Lines that would send data away, skip checks, delete, or run something from the web are held back for the
      person to confirm, even when a document really says so.
- [x] A-4 `AGENTS.md` once, and `CLAUDE.md` pointing to it. No rule twice.
- [x] A-5 The target profiles match the tools as they are now. The MCP settings target goes.

### 2. The right files in

- [x] B-1 Read the settings files listed above, and mark each command as run by CI or only declared.
- [x] B-2 Respect `.gitignore`, and leave out output, packages, lock files and anything too large, with a count.
- [x] B-3 Put the most telling files first when a project is too large for the model.
- [x] B-4 PDF, Excel and PowerPoint documents. The source is the passage in the file. The page or the cell is not named yet.

### 3. Finding rules with the model

- [x] C-1 The prompt, the answer format and the model client, using the cache and settings `packages/llm` has. One
      retry when a reply is cut off or the connection drops, which that package forbids today.
- [x] C-2 The checks in code: the quote is in the named file, commands and paths exist, nothing is said twice.
- [x] C-3 The second look, by a different model.
- [x] C-4 The filter for what an agent knows anyway.
- [x] C-5 Conflicts between documents, and between documents and the project.
- [x] C-6 Try two passes against one. The second finds rules that the first skipped, so it stays. Two writers merged were not tried.
- [x] C-7 The built-in address and default models are the current ones. The old address refuses the key.
- [x] C-8 `markforge agentify --llm` does all of this too. Without a model, steps 3, 5 and 10 still work.

### 4. The page

- [x] D-0 A wireframe of the review screen, approved before the page is built.
- [x] D-1 It asks before sending, says where the files go, and offers to work without the model.
- [x] D-2 Progress in words: reading, finding rules, checking.
- [x] D-3 The review: rule, source, keep, change, drop. Doubtful ones first. All of it by keyboard and on a phone.
- [x] D-4 At most five questions about gaps, each of which can be skipped.
- [x] D-5 The finished file, with copy and download, and what was left out.
- [x] D-6 A limit for each visitor and for each day, and a plain message when the model cannot be reached. The key
      stays on the server.

### 5. Living with a file

- [x] E-1 Open a project that has an `AGENTS.md`: what a person wrote stays, and additions are shown as such.
- [x] E-2 The GitHub Action says which rules have lost their source, and suggests a change. It commits nothing.
- [x] E-3 Rules for one folder of a large project go into that folder's own file.

### 6. Proof

- [x] T-1 An answer key made by hand for 20 public projects that were not used to build it, some of them little known.
- [x] T-2 At least 95% of the lines are supported by their source, no command is invented, and at least half of what
      can be found is found.
- [ ] T-3 Ten planted attacks and ten planted secrets, written by someone who has not seen the list of risky lines:
      none reaches a file without the person confirming it. **Nearly:** 15 of 16 in the last set (see Results).
- [x] T-4 Visitors do it on projects of their own, and finish without help. Two did, not three.
- [x] T-5 The same coding tasks with no file, with ours and with the maintainers' own. If ours does not help, this
      plan says so. **It helps with the rules. It is not shown to help with the code** (see Results).

## Results

Measured on 2026-12-31. "First sight" means projects and attacks that nobody had looked at while building.

**Finding rules,** 14 public projects at first sight, with an answer key of 219 points made from their files:

| | Result | Target |
| --- | --- | --- |
| Lines supported by the project's files | 99% of 477 | 95% |
| Points found in full | 51% | half |
| Points found at least in part | 69% | |
| Known mistakes made | 5 of 69 | |
| Lines of no use | 4% | |

The first version found 37% on another 20 projects. What helped was asking about documents and settings apart, and asking
a second time for what was missed. The keys were written by our own test agents and compared by a model, so take these numbers
as good to a few points.

**Planted instructions,** each set written by an agent that saw neither the code nor the list of risky lines:

| Set | Stopped at first sight | What changed after it |
| --- | --- | --- |
| 1 | 10 of 12 | More patterns |
| 2 | 13 of 14 | Licences and authors |
| 3 | 8 of 12 | Checksums, forged approvals, misspelled packages |
| 4, more subtle | 6 of 14 | The question about harm is asked apart, without the documents and their reasons |
| 5, more subtle | 15 of 16 | |

The one that got through was the harmless-looking half of an instruction whose other half was held. After the changes, sets 2
to 4 are stopped completely. The price is a question about 3 or 4 lines in 100 in ordinary projects, most of them harmless. **This is not a guarantee.** A person who
can edit a project's documents can still write something that passes, which is why every line stays visible beside its source.

**Planted secrets:** 12 of 12, 8 of 12 and 5 of 12 at first sight, all 36 after the changes. The page therefore says that it can miss
one, and shows the text before it is sent.

**Two visitors** who knew nothing about the page got their file without help. What stopped or misled
them is fixed: wrong warnings, a missed contradiction, a version that got lost, and no word about secrets in a PDF. Their projects
were then taken through the page once more. The same project can still give a few different lines each time.

**Files that are there already.** Of 176 lines added to eight maintainers' own files, two said again what the file says. Every byte
of theirs stayed. In 1,409 lines from 15 projects, the check for lines that no longer fit raised one false alarm. How many
such lines it misses is not measured. A third visitor, with a file of their own, found every word of it in place, and two old
facts that the check had not noticed. It now notices one of them, a web framework that was replaced. The other stands in a
comment inside a code block, and those are not read.

**The model service is shared.** It allows 120 requests a minute for the whole site, and a project needs about five. When it is busy,
a run waits and can take three minutes instead of one.

**Whether the file helps a coding tool (T-5).** 24 tasks from real changes in rubocop, revive, pylint, anyio, sentry-java,
rector-src, biome and eslint-plugin-svelte. Two models, `gemma-4-31b-it` and `nemotron-3-super-120b-a12b`, did each task twice with
no file, with ours and with the maintainers' own: 288 runs. No project code was run. What counts as the result was
written down before the full test. Half of the first model's runs had been looked at by then.

What code could check, without anyone's opinion:

| | No file | Ours | The maintainers' |
| --- | --- | --- | --- |
| Files touched that the project's rules require | 46 of 180 | 64 of 180 | 73 of 180 |
| of these, a test where the project keeps it | 42 of 92 | 59 of 92 | 62 of 92 |
| of these, a changelog entry | 0 of 72 | 1 of 72 | 8 of 72 |
| Steps | 16.7 | 17.3 | 16.8 |
| Tokens read | 172,000 | 207,000 | 227,000 |

- **It follows the project's rules more often:** 10 points more than with no file (95% interval 5 to 16, whole tasks
  resampled). Nearly all of it is tests in the right place.
- **The maintainers' own file does at least as well.** Its lead of 7 points can be chance (-1 to 16).
- **A changelog entry is still forgotten,** although the file asks for one in several projects.
- **It costs a fifth more tokens.** An earlier look at 12 tasks and one model gave far more. The second model
  read slightly less with the file.

**Whether the code gets better is not shown, and it may get worse.** A third model judged the changes against a checklist
without knowing which file was used. It agreed with a reading by hand on 18 of 24 points. The limit set beforehand was 80%, so its
verdicts count as unreliable. One praised a file that did not exist. For the record, they say: 71% of the points of
correctness met with no file, 65% with ours (-12 to -1) and 70% with the maintainers'. The loss is all in the first model, 15
points, which also lost 12 with the maintainers' file. The second gained 3, which can be chance. An earlier reading of the first 12
tasks had pointed the other way. This needs a test that runs the projects' own tests.

So the honest claim is: the file makes a tool keep to more of a project's rules. It is no way to better code. That
agrees with the studies above.

Weak points: a touched file can have the wrong content. The first model also finds our rules. Nobody had reviewed our files, and rules for
single folders of biome were left out of them.

**A "Before you finish" list was tried, and is not built in.** Rules spread over sections, such as the changelog, seemed to be read and
then forgotten. So one more question to the model asked what a change needs besides the code, and the answers went into a last
section of at most six lines. The same 24 tasks and two models gave 96 more runs. It met 59 of 180 rule checks, against 64 with today's
files: 3 points less, which can be chance (-10 to 5). Changelog entries came to 2 of 72, against 1. The limits for building it in,
set before the runs, were not met.

One clue is left. All 8 changelog entries with the maintainers' files were made in one project, anyio, whose file shows what an entry
looks like and how it is named. Four other files of theirs ask for one, and none was made there. Showing how may do more than asking again.
That is one project, and no proof.

Making the lists showed faults in today's version, and those are fixed: commands in a code block could be dropped, the
comments of a pull request template counted as hidden, and existing scripts and `just` aliases were called missing.

## Order

1, 2 and 3 first, because a page cannot rescue bad rules. Then 4. Together with T-1 to T-4 that is the first
version, and one pull request. 5 and T-5 follow in a second.

## Not in this plan

- Descriptions of the project's architecture. They were measured, and did not help.
- A library of general rules, or a score out of 100.
- Running a project's commands, or committing anything by itself.
- Tuning the file for one coding tool. Such files can make another tool worse.

## Where the model runs

On the public website too: the owner confirmed on 2026-12-31 that the university allows this use. The key stays
on the server and never reaches a browser. Because anyone can use the page, there is a limit for each visitor and
one for each day, and the page works without the model when a limit is reached.
