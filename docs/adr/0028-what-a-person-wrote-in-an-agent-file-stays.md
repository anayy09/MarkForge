# ADR-0028: What a person wrote in an agent file stays, and a changed source is pointed out

- Status: **Accepted**
- Date: 2026-12-31
- Relates to: `docs/AGENT-FILES-PLAN.md` items E-1 to E-3; continues ADR-0027
- Enforced by: packages/agentify/test/existing.test.ts, packages/cli/test/agent-files.test.ts, packages/cli/test/action.test.ts

## Context

Most projects that care about an `AGENTS.md` have one. People change it by hand, and that is the part of it that helps
most. The documents behind it change as well, and then the file says something that is no longer true.

## Decision

**A file that is there is added to and never rewritten.** New lines go under the heading they belong to. Every other byte
stays, line ends included. This holds for a file we wrote ourselves too, because nobody can tell who changed it since.

**It is no proof.** No rule may name the agent file as its source, or a line in it would prove itself.

**A line that no longer fits is pointed out and left.** On the website a person takes it out or keeps it. The command
line and the GitHub Action name it with the reason, and with what the source says now where that can be told.

**A small record says where lines came from.** `.markforge/agent-rules.json` holds the file, the line, its source and
the quote. Without it, commands, paths and versions are still compared with the project.

**The check uses no model and changes nothing.** It is `markforge agentify --check`, and the Action's `agents` command. It
gives notes, and fails only when `strict` is set.

**A `CLAUDE.md` that stands alone moves into `AGENTS.md`,** where every tool finds it, and leads there. Where both have
text, both keep it.

**Rules from one package's own files go into that folder's file,** in a project of two or more packages, when there are
at least three. Tools read it only when they work in that folder.

![Two lines of an existing file that no longer fit, above the new ones](../images/agent-files-kept.png)

## Rejected alternatives

**Marks around our part of the file.** People edit inside them, and then our part is written over.

**An Action that opens a pull request with new rules.** It would need a key and the right to write, and would add lines
that nobody asked for.

## Consequences

Run again and again, a file grows. The room for new lines shrinks as it does, to ten at the least. A line that a
person changed no longer matches the record, so only its commands, paths and versions are checked.
