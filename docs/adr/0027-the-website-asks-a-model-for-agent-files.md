# ADR-0027: The website asks a language model for agent files, and proves what it says

- Status: **Accepted**
- Date: 2026-12-31
- Relates to: `docs/AGENT-FILES-PLAN.md`; amends ADR-0009, ADR-0015 and ADR-0026, which keep every model out of the website
- Enforced by: apps/web/test/agents.test.ts, packages/agentify/test/project.test.ts, packages/cli/test/agent-files.test.ts

## Context

The old agent files page matched words. A sentence with "must" or "never" in it became a rule, so most of what it
wrote was no instruction. Rules in documents are written in ordinary sentences and in many languages, and telling
them from descriptions takes a reader. The owner confirmed that the model service may be used by the public website.

## Decision

**The model proposes, and code decides what is true.** For every rule the model gives the exact words and the file.
Code looks the words up, and checks that commands and paths in the line exist. What fails is dropped. The model's own
statement that something is true counts for nothing.

**A person settles what could do harm.** A line in a document can be planted, and its quote is then genuine. Lines
that could do harm are found by fixed patterns and by a second model, and are never written without a person saying
so. Lines from comments that readers do not see, and lines the project contradicts, are treated the same way.

**What leaves the device is cleaned, listed and agreed to.** Things that look like secrets are taken out in the
browser. The page then shows every file, and the exact text that would be sent, and waits. A PDF, Excel or PowerPoint
file goes to the server whole, because a browser cannot read it here, and the page says so.

**The key stays on the server, and so do the instructions.** `/api/agents` takes files and statements, never a prompt
or a model's name, so it cannot be used as a free model for something else. It answers only this site's own page and
has a limit for each visitor and for each day.

**The page works without the model.** Commands and versions come from the settings files by code alone, on the device.

**Nothing else on the site uses a model.** Conversion stays what it was, the same in every interface.

**This is the one place that asks again.** `client.ts` never repeats a failed call, because conversion has a
result without a model to fall back to. Here there is none, so a lost connection or a busy service gets two more tries, and
then another model is asked.

## Rejected alternatives

**Letting the model write the file.** Studies found that such files make agents slower and no better, and a wrong
line in them looks exactly like a right one.

**Telling the model to ignore planted instructions, and trusting that.** It was measured. Such lines came back in 17 of
32 tries, each with a real quote.

**Removing every line the second model doubts.** Most of its doubts about meaning were wrong. They are shown and change
nothing. Its doubts about harm do hold a line back.

## Consequences

The same project can give different rules twice. The limits are counted in each running copy of the server and start
again with it, so a hard limit needs a rule in the host's firewall. Finding secrets and harmful lines cannot be
complete, which is why the person sees the text before it is sent and every line before it is written.
