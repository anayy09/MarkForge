# Target registry

> **These conventions change, and this page will go stale.** Each profile was checked against the vendor's own
> documentation on the date in its `verifiedAgainst.date`. The last full check was on 2026-12-31, and eight of the
> eleven remaining profiles had something to correct after five months.

A target is a JSON file in `targets/` and not code (ADR-0013, SPEC §10.9), so correcting one needs no release. The
schema is `packages/agentify/schema/target.v0.schema.json`. It requires `verifiedAgainst: {url, date}`, so a profile
nobody checked cannot exist.

## How to update a profile

1. Open the vendor's current documentation. Not a blog post, and not this page.
2. Edit `targets/<id>.json`.
3. Set `verifiedAgainst.url` to the page you read and `verifiedAgainst.date` to today. Put what you learned in `note`.
4. Run `node scripts/check-target-docs.mjs --update` for the tables below, then `node scripts/check-agentify.mjs`.

A new `kind` is a code change, because a kind is behaviour. Everything else is data.

## Targets with a gate

Each has the traceability gate of SPEC §10.6 and a test in `scripts/check-agentify.mjs`. The numbers are in
[AGENTIFY.md](AGENTIFY.md).

<!-- generated: first-class -->
| Id | Output | Kind | Verified against |
| --- | --- | --- | --- |
| `agents-md` | `AGENTS.md`, `docs/agent-context/{slug}.md` | flatMarkdown | [agents.md](https://agents.md/) |
| `claude-md` | `CLAUDE.md`, `.claude/context/{slug}.md` | flatMarkdown | [code.claude.com/docs/en/memory](https://code.claude.com/docs/en/memory) |
| `claude-skills` | `.claude/skills/{slug}/SKILL.md`, `.claude/skills/{slug}/references/detail.md` | skillPackage | [agentskills.io/specification](https://agentskills.io/specification) |
<!-- /generated: first-class -->

`claude-commands`, in the next table, has the gate too. Its file format comes from the vendor, but what goes inside is
our own design, so its gate measures less. Its tier is `authored` for that reason.

## Other targets

Valid and shipped, but without a gate or a test, except for `claude-commands`.

<!-- generated: stubs -->
| Id | Output | Verified against |
| --- | --- | --- |
| `aider-conventions` | `CONVENTIONS.md` | [aider.chat](https://aider.chat/docs/usage/conventions.html) |
| `claude-commands` | `.claude/commands/{slug}.md` | [code.claude.com](https://code.claude.com/docs/en/skills) |
| `cline-rules` | `.clinerules/{slug}.md` | [docs.cline.bot](https://docs.cline.bot/features/cline-rules) |
| `copilot-instructions` | `.github/copilot-instructions.md`, `.github/instructions/{slug}.instructions.md` | [docs.github.com](https://docs.github.com/en/copilot/how-tos/copilot-on-github/customize-copilot/add-custom-instructions/add-repository-instructions) |
| `cursor-rules` | `.cursor/rules/{slug}.mdc` | [docs.grok.com](https://docs.grok.com/build/agents-window/rules) |
| `gemini-md` | `GEMINI.md`, `docs/agent-context/{slug}.md` | [geminicli.com](https://geminicli.com/docs/cli/gemini-md/) |
| `generic` | `AGENT_CONTEXT.md`, `docs/agent-context/{slug}.md` | [agents.md](https://agents.md/) |
| `windsurf-rules` | `.windsurf/rules/{slug}.md` | [docs.devin.ai](https://docs.devin.ai/desktop/devin-local/customizations) |
<!-- /generated: stubs -->

## What to know about each tool

Checked on 2026-12-31. The sources are in each profile's `note`.

- **Claude Code** reads `AGENTS.md` by itself when there is no `CLAUDE.md`. When there is one, it reads only that,
  unless the `CLAUDE.md` holds `@AGENTS.md`. An `@path` import loads in full at launch and saves nothing, so what
  does not fit in `CLAUDE.md` is an ordinary link.
- **Codex** reads `AGENTS.md` files from the repository root down to the working folder, and stops at 32 KiB for all
  of them together.
- **Skills:** Claude Code and Copilot read `.claude/skills`, the folder we write. Codex and Devin read
  `.agents/skills`, so there the folder has to be copied. Codex shows only a skill's name and place at first, so the
  name has to say what it is for.
- **Cursor is now Grok Build.** The rules are still `.mdc` files in `.cursor/rules`.
- **Windsurf is now Devin Desktop.** New rules go in `.devin/rules`. It still loads `.windsurf/rules`, which is what
  we write.
- **Gemini CLI** stopped for free, Pro and Ultra accounts in June 2026. Company licences and paid API keys still work.
  Antigravity, which replaced it, reads `GEMINI.md` and `AGENTS.md`.
- **Cline** reads `.clinerules/` and `.cline/rules/`, both of them folders, and `AGENTS.md`.
- **Copilot** reads `AGENTS.md` too. Files in `.github/instructions` need an `applyTo` pattern.
- **Aider** does not find `CONVENTIONS.md` by itself. It has to be named in `.aider.conf.yml` or on the command line.
- **Slash commands** in `.claude/commands` still work, but Claude Code now prefers skills.

Where two sources disagree, a profile keeps to the stricter one. The Agent Skills specification requires `name` and
`description`, and Claude Code requires neither, so we write both.

## The removed MCP target

`mcp-manifest` wrote a `.mcp.json` and was removed on 2026-12-31. It handed the project's settings to MarkForge's own
server, which has no use for them, and that could put a secret into a shared file. To use the server, run
`markforge mcp` from your tool's own MCP settings.

## Staleness

Check 10 in `scripts/check-agentify.mjs` warns about a profile that was last checked more than 180 days ago. It does
not fail the build, because that would teach people to change the date without reading the page.
