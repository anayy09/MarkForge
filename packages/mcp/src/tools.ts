/**
 * The tools this server exposes, and the reason each one is here.
 *
 * SPEC §8: "MCP server so coding agents can call the converter at runtime. This closes the
 * loop: the agent that consumes `CLAUDE.md` can also generate it." So `agentify` is not one
 * tool among several — it is the one the sentence is about, and `convert` and `fmt` are
 * here because an agent that can generate context files should also be able to read the
 * documents they came from.
 *
 * `check`, `diff`, `init`, and `serve` are not exposed: they are for a person at a terminal.
 *
 * ## No LLM, by construction
 *
 * `--no-llm` is the default on every surface, and here it is not a default that can be
 * overridden: nothing in this package constructs an `Assist` or an `AgentifyAssist`, so
 * there is no argument a client could pass to reach a model. An agent calling this server
 * gets the deterministic pipeline, offline, or it gets a diagnostic.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import {
  OUTPUT_FORMATS,
  convert,
  formatFromPath,
  isOutputFormat,
  parse,
  unknownFormatHelp,
  type ConvertOptions,
  type Format,
} from "@markforge/core";
import {
  createImageResolver,
  formatFile,
  readDocument,
  resolveInside,
  writeConversion,
  writeFileSafely,
} from "@markforge/core/node";
import { createNodePdfRenderer } from "@markforge/typst-node";

/** Fixed here rather than passed in, so no way of starting the server can leave it out. */
const nodePdfRenderer = createNodePdfRenderer();
import type { Diagnostic } from "@markforge/ir";
import { compile, authorityOf, type SourceDocument } from "@markforge/agentify";
import { loadRegistry } from "@markforge/agentify/registry-node";
import { toolError, toolText, type ToolDefinition, type ToolResult } from "./protocol.js";

export interface ToolContext {
  /**
   * The one directory this server may read from or write to.
   *
   * Every path a client supplies is resolved against it and rejected if it escapes.
   * An MCP server runs with its operator's privileges and takes paths from a model, so
   * "the model would not do that" is not a boundary. This is.
   */
  root: string;
  /** Where target profiles live. Defaults to `<root>/targets`. */
  targetsDir?: string;
}

/**
 * Resolves a client-supplied path inside the root, or throws. Links are followed first: a link
 * inside the root that leads out of it would otherwise be a way to read and write anywhere.
 */
export function resolveInRoot(root: string, candidate: string): string {
  const full = resolveInside(root, candidate);
  if (full === undefined || full === resolve(root)) {
    throw new Error(
      `path "${candidate}" resolves outside the server root. This server reads and writes ` +
        `only within ${root}.`,
    );
  }
  return full;
}

/** A PDF needs a reader this server does not carry, so it is not offered as an input. */
const FORMATS = ["md", "docx", "html", "pptx", "xlsx"] as const;
const IMAGE_MODES = ["files", "embed", "omit"] as const;

export const TOOLS: ToolDefinition[] = [
  {
    name: "convert",
    title: "Convert a document",
    description:
      "Convert a document between Markdown, DOCX, HTML, and PDF (also reads PPTX and XLSX). " +
      "Deterministic and offline: no model is consulted. Returns the diagnostics too, so a " +
      "degradation is visible rather than silent.",
    inputSchema: {
      type: "object",
      properties: {
        input: { type: "string", description: "Path to the input document, relative to the server root." },
        output: { type: "string", description: "Path to write, relative to the server root. Omit to return text inline." },
        from: { type: "string", enum: FORMATS, description: "Input format. Inferred from the input extension if omitted." },
        // Derived, not restated. This was a literal `["md","docx","html"]` and would have gone
        // on refusing `pdf` after core gained it — a three-of-four asymmetry no gate reports,
        // because `check-surface-parity.mjs` enumerates its own output list too.
        to: { type: "string", enum: OUTPUT_FORMATS, description: "Output format. Inferred from the output extension if omitted." },
        overwrite: { type: "boolean", description: "Replace the output, and any picture beside it, if it already exists. Refused otherwise." },
        images: {
          type: "string",
          enum: IMAGE_MODES,
          description: "For Markdown output: write pictures as files beside it (the default), embed them in the text, or leave them out.",
        },
      },
      required: ["input"],
      additionalProperties: false,
    },
  },
  {
    name: "fmt",
    title: "Normalise Markdown",
    description:
      "Normalise a .md or .markdown file in place, deterministically. With check=true it reports " +
      "whether the file would change without writing anything.",
    inputSchema: {
      type: "object",
      properties: {
        input: { type: "string", description: "Path to a Markdown file, relative to the server root." },
        check: { type: "boolean", description: "Report whether formatting is needed instead of writing." },
      },
      required: ["input"],
      additionalProperties: false,
    },
  },
  {
    name: "agentify",
    title: "Compile documents into agent context files",
    description:
      "Compile a set of source documents into agent context files (AGENTS.md, CLAUDE.md, " +
      "Claude skills, and so on). Every sentence emitted traces to a source document; " +
      "unsupported content is dropped and reported. This is the loop-closing tool: the agent " +
      "that reads CLAUDE.md can regenerate it.",
    inputSchema: {
      type: "object",
      properties: {
        sources: {
          type: "array",
          items: { type: "string" },
          description: "Paths to source documents, relative to the server root.",
        },
        targets: {
          type: "array",
          items: { type: "string" },
          description: "Target profile ids, e.g. claude-md, agents-md. Defaults to claude-md.",
        },
        budget: { type: "number", description: "Token budget for the primary file, overriding the profile." },
        dryRun: { type: "boolean", description: "Report what would be written without writing it." },
        overwrite: { type: "boolean", description: "Replace files that already exist with other content. Refused otherwise." },
      },
      required: ["sources"],
      additionalProperties: false,
    },
  },
];

/** Formats diagnostics the way the CLI does, so the two surfaces read alike. */
function describeDiagnostics(diagnostics: Diagnostic[]): string {
  if (diagnostics.length === 0) return "No diagnostics.";
  const lossy = diagnostics.filter((d) => d.lossy);
  const lines = diagnostics.map((d) => `  [${d.severity}] ${d.code}: ${d.message}`);
  return (
    `${diagnostics.length} diagnostic(s), ${lossy.length} lossy:\n${lines.join("\n")}` +
    (lossy.length > 0 ? `\n\nLossy diagnostics mean content did not survive the conversion.` : "")
  );
}

export async function callTool(
  name: string,
  args: Record<string, unknown>,
  ctx: ToolContext,
): Promise<ToolResult> {
  switch (name) {
    case "convert":
      return await runConvert(args, ctx);
    case "fmt":
      return await runFmt(args, ctx);
    case "agentify":
      return await runAgentify(args, ctx);
    default:
      return toolError(
        `unknown tool "${name}". This server exposes: ${TOOLS.map((t) => t.name).join(", ")}.`,
      );
  }
}

async function runConvert(args: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult> {
  const input = String(args["input"] ?? "");
  if (!input) return toolError("`input` is required");
  const inputPath = resolveInRoot(ctx.root, input);

  const from = (args["from"] as Format | undefined) ?? formatFromPath(input);
  if (!from) return toolError(unknownFormatHelp(input));
  if (!(FORMATS as readonly string[]).includes(from)) {
    return toolError(
      from === "pdf"
        ? "PDF files can be read by the markforge command line tool, not by this server."
        : `unknown input format "${String(from)}". Expected one of ${FORMATS.join(", ")}.`,
    );
  }

  const outputArg = args["output"] ? String(args["output"]) : undefined;
  const to = (args["to"] as Format | undefined) ?? (outputArg ? formatFromPath(outputArg) : "md");
  if (!to) return toolError(unknownFormatHelp(outputArg ?? ""));
  if (!isOutputFormat(to)) return toolError(`${String(to)} is an input format only. MarkForge reads it but does not write it.`);

  const images = args["images"] as (typeof IMAGE_MODES)[number] | undefined;
  if (images !== undefined && !IMAGE_MODES.includes(images)) {
    return toolError(`unknown \`images\` "${String(images)}". Expected one of ${IMAGE_MODES.join(", ")}.`);
  }
  // Checked before the work rather than after it.
  const outputPath = outputArg ? resolveInRoot(ctx.root, outputArg) : undefined;

  const bytes = await readDocument(inputPath, input);
  const options: ConvertOptions = {
    pdf: { render: nodePdfRenderer },
    images: {
      resolve: createImageResolver({
        folder: dirname(inputPath),
        boundary: ctx.root,
        outsideHint: `This server only reads files within ${ctx.root}.`,
      }),
    },
    ...(images !== undefined ? { markdown: { images } } : {}),
  };
  // No `assist`: this surface has no model path at all. See the module comment.
  const result = await convert(bytes, { ...options, from, to, path: input });

  if (outputPath !== undefined) {
    const overwrite = args["overwrite"] === true;
    const pictures = await writeConversion(outputPath, result, {
      assetRoot: ctx.root,
      overwriteOutput: overwrite,
      overwriteAssets: overwrite,
      overwriteHint: "Pass overwrite=true to replace it, or choose another output.",
    });
    return toolText(
      `Converted ${input} (${from}) to ${outputArg} (${to}), ${result.bytes.length} bytes.\n` +
        (pictures.length > 0 ? `Wrote ${pictures.length} picture(s): ${pictures.join(", ")}\n` : "") +
        `\n${describeDiagnostics(result.diagnostics)}`,
    );
  }

  // Decoding these as text would hand back noise that looks like a successful conversion.
  if (to === "docx" || to === "pdf") {
    return toolError(
      `${to} output is binary and cannot be returned inline. Pass \`output\` to write it to a file.`,
    );
  }
  return toolText(
    Buffer.from(result.bytes).toString("utf8") +
      `\n\n---\n${describeDiagnostics(result.diagnostics)}` +
      (result.assets.length > 0
        ? `\n${result.assets.length} linked picture(s) are not included here. Pass \`output\` to write them to files, or images=embed.`
        : ""),
  );
}

async function runFmt(args: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult> {
  const input = String(args["input"] ?? "");
  if (!input) return toolError("`input` is required");
  const path = resolveInRoot(ctx.root, input);
  const check = args["check"] === true;
  const { changed } = await formatFile(path, { check });
  if (check) return toolText(changed ? `${input} needs formatting.` : `${input} is already formatted.`);
  return toolText(changed ? `Formatted ${input}.` : `${input} was already formatted; nothing written.`);
}

async function runAgentify(args: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult> {
  const sourcePaths = Array.isArray(args["sources"]) ? (args["sources"] as unknown[]).map(String) : [];
  if (sourcePaths.length === 0) return toolError("`sources` must list at least one document");

  const targetList = args["targets"];
  const targets =
    Array.isArray(targetList) && targetList.length > 0 ? targetList.map(String) : ["claude-md"];
  const dryRun = args["dryRun"] === true;
  const budget = args["budget"];

  const registry = loadRegistry(ctx.targetsDir ?? join(ctx.root, "targets"));

  // Reads every format the ingest path reads, via `parse` from `@markforge/core` — the
  // same entry point the CLI's `agentify` uses. Restricting this tool to Markdown would
  // have been simpler and would have quietly made the MCP surface less capable than the
  // CLI for no reason a caller could see.
  const sources: SourceDocument[] = [];
  for (const p of sourcePaths) {
    const full = resolveInRoot(ctx.root, p);
    const format = formatFromPath(p);
    if (!format) return toolError(unknownFormatHelp(p));
    if (format === "pdf") return toolError("PDF files can be read by the markforge command line tool, not by this server.");
    const bytes = await readDocument(full, p);
    const parsed = await parse(bytes, format, p);
    // Only text-shaped formats carry a source string; decoding a DOCX as UTF-8 would
    // produce noise rather than text, and it is used only to locate nodes.
    const sourceText = format === "md" || format === "html" ? new TextDecoder().decode(bytes) : "";
    sources.push({
      path: p,
      document: parsed.document,
      sourceText,
      role: "unknown",
      authority: authorityOf(sourceText, [], p),
    });
  }

  const result = await compile(sources, {
    registry,
    targets,
    ...(typeof budget === "number" ? { budgetOverride: budget } : {}),
    // No `assist`. Deterministic extraction and rule-based classification only.
  });

  const files = result.results.flatMap((target) => target.files.map((file) => ({ file, path: resolveInRoot(ctx.root, file.path) })));
  if (!dryRun) {
    // All of them are looked at before any is written, so a refusal leaves nothing half done.
    const kept = args["overwrite"] === true ? [] : files.filter(({ file, path }) => existsSync(path) && readFileSync(path, "utf8") !== file.content);
    if (kept.length > 0) {
      return toolError(
        `${kept.map(({ file }) => file.path).join(", ")} already exist${kept.length === 1 ? "s" : ""} with other content, so nothing was written. ` +
          "Pass overwrite=true to replace, or dryRun=true to see what would be written.",
      );
    }
    for (const { file, path } of files) await writeFileSafely(path, file.content, { overwrite: true });
  }

  const lines: string[] = [];
  for (const target of result.results) {
    for (const file of target.files) {
      lines.push(`  ${file.path} — ${file.tokens} tokens`);
    }
    lines.push(
      `  ${target.target}: traceability ${(target.verification.traceability * 100).toFixed(1)}%` +
        (target.verification.passed ? "" : "  ** GATE FAILED **"),
    );
  }

  const verdict = result.passed
    ? "All targets passed the traceability gate."
    : "At least one target FAILED the traceability gate (SPEC §10.6, no bypass).";

  return {
    content: [
      {
        type: "text",
        text:
          `${dryRun ? "Would write" : "Wrote"} ${result.results.reduce((n, r) => n + r.files.length, 0)} file(s) ` +
          `from ${sources.length} source(s), ${result.units.length} context unit(s).\n` +
          lines.join("\n") +
          `\n\n${verdict}` +
          (result.drops.length > 0 ? `\n${result.drops.length} sentence(s) dropped as untraceable.` : "") +
          (result.conflicts.conflicts.length > 0
            ? `\n${result.conflicts.conflicts.length} conflict(s) between sources — see the report.`
            : ""),
      },
    ],
    ...(result.passed ? {} : { isError: true }),
  };
}
