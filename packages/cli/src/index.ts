#!/usr/bin/env node
/**
 * The `markforge` command line interface.
 *
 * All eight subcommands are built as of 2026-08-01: `convert`, `fmt`, `check`, `agentify`,
 * `diff`, `init`, `serve`, and `mcp`. `diff` and `init` were declared-but-refusing for five
 * phases, which was the right behaviour and was not delivery.
 *
 * `--json` emits exactly one object on stdout and sends human output to stderr, so
 * piping is safe.
 */
import { Command, Option } from "commander";
import { readFile, writeFile } from "node:fs/promises";
import { existsSync, realpathSync } from "node:fs";
import { isIP } from "node:net";
import { dirname, isAbsolute, resolve, relative } from "node:path";
import {
  ExitCode,
  FLAVORS,
  OUTPUT_FORMATS,
  convert,
  formatFromPath,
  isOutputFormat,
  parse,
  unknownFormatHelp,
  type Assist,
  type ConvertOptions,
  type DocumentLook,
  type Format,
  type PageSetup,
} from "@markforge/core";
import { createImageResolver, formatFile, printable, readDocument, writeConversion } from "@markforge/core/node";
import {
  canonicalJsonPretty,
  countNodes,
  validateDocument,
  DiagnosticCode,
  type Diagnostic,
} from "@markforge/ir";
import { readAvailableStyles, reportCoverage } from "@markforge/render-docx";
import { createNodePdfRenderer } from "@markforge/typst-node";
import { createTesseractRecognizer } from "@markforge/adapters-ocr";
import {
  CAPABILITIES_PATH,
  ChatClient,
  DEFAULT_API_KEY_ENV,
  DEFAULT_MODELS,
  probeCapabilities,
  resolveApiKey,
  saveCapabilities,
  type LlmRunReport,
} from "@markforge/llm";
import {
  agentifyAssistFrom,
  assistFrom,
  buildSession,
  modelAddress,
  resolveLlmRequest,
  withLlmOptions,
  type LlmFlags,
} from "./llm-config.js";
import { checkAgentFiles, runAgentFiles, type AgentFilesFlags } from "./agent-files-command.js";
import { runAgentify, type AgentifyFlags } from "./agentify-command.js";
import { runDiff } from "./diff-command.js";
import { runInit } from "./init-command.js";
import { nodePdfReader } from "./pdf-reader.js";
import { loadConfig, type Config } from "./config.js";
import { describeConversion } from "./summary.js";
import { runFidelityCheck } from "./fidelity-command.js";
import type { AgentifyAssist } from "@markforge/agentify";

/**
 * Ends the command. `process.exit` straight after a network call aborts Node on Windows with exit
 * code 127, though the work is done and written, so the process is left to end by itself. The timer
 * is for a library that keeps a thread open; it does not hold the process up.
 */
function finish(code: number): void {
  process.exitCode = code;
  setTimeout(() => process.exit(code), 3000).unref();
}

/** The Markdown flavours (ADR-0021), from the renderer that has them, so the two lists are one. */
const FLAVOR_NAMES = Object.keys(FLAVORS).sort();

/** Rejects an unknown flavour rather than silently falling back to GFM. */
function mdFlavor(name: string): string {
  if (Object.prototype.hasOwnProperty.call(FLAVORS, name)) return name;
  process.stderr.write(
    `markforge: unknown --md-flavor "${name}". Known flavours: ${FLAVOR_NAMES.join(", ")}
`,
  );
  process.exit(ExitCode.ERROR);
}

const program = new Command();

program
  .name("markforge")
  .description("Fidelity-preserving document conversion and Markdown formatting")
  .version("0.1.0");

interface GlobalFlags {
  json?: boolean;
  strict?: boolean;
  quiet?: boolean;
}

/** stderr, so `--json` output on stdout stays machine-readable. */
function log(message: string, flags: GlobalFlags): void {
  if (!flags.quiet) process.stderr.write(message + "\n");
}

/**
 * Reports an error once, with exactly one `markforge:` prefix.
 *
 * Some library messages name the tool because they are also read by API users, and this
 * function used to be a bare template string — so those arrived as
 * "markforge: markforge: the LLM is enabled but…". Fixed here rather than by editing every
 * message, because the next message to name the tool would reintroduce it.
 */
function fail(message: string): void {
  process.stderr.write(
    (message.startsWith("markforge:") ? message : `markforge: ${message}`) + "\n",
  );
}

/**
 * The PDF writer, injected for the same reason as `nodePdfReader`.
 *
 * Also a platform capability rather than an opt-in: `markforge convert report.md -o report.pdf`
 * takes no flag. The compiler and the shipped font set both live in `@markforge/typst-node`,
 * so this surface, the HTTP server, the MCP server, and `scripts/check-pdf-determinism.mjs`
 * all compile through one configuration. Three copies would drift, and when they drift the
 * gate stops measuring the path that ships.
 */
const nodePdfRenderer = createNodePdfRenderer();

/**
 * Assembles the optional assistance from the flags as typed.
 *
 * Returns nothing at all unless `--llm` or `--ocr` was given, which is what makes
 * `--no-llm` the default rather than a mode (ADR-0009). The two are independent: `--ocr`
 * is local tesseract and needs no network, `--llm` is the gateway and covers both the
 * vision transcription and heading tie-breaks. Given both, tesseract wins for
 * transcription, because a local recogniser that is already installed should not be
 * silently replaced by a network call.
 */
function buildAssist(
  opts: Record<string, unknown>,
  argv: string[],
  failures: string[],
): { assist?: Assist; describe?: string; report?: () => LlmRunReport } {
  const request = resolveLlmRequest(argv);
  const wantsOcr = opts["ocr"] === true;
  if (!request.enabled && !wantsOcr) return {};

  const onFailure = (context: { task: string; nodeOrPage: string; reason: string; message: string }): void => {
    failures.push(
      `llm ${context.task} did not answer for ${context.nodeOrPage} (${context.reason}): ` +
        `${context.message}`,
    );
  };

  const assist: Assist = {};
  let describe: string | undefined;
  let report: (() => LlmRunReport) | undefined;

  if (request.enabled) {
    const built = buildSession(opts as LlmFlags);
    const wired = assistFrom(built, onFailure);
    assist.headingTiebreak = wired.headingTiebreak;
    if (!wantsOcr) assist.recognize = wired.recognize;
    describe = built.describe();
    report = () => built.session.report();
  }

  if (wantsOcr) {
    assist.recognize = createTesseractRecognizer({
      ...(typeof opts["tessdata"] === "string" ? { langPath: opts["tessdata"] } : {}),
    });
  }

  return {
    assist,
    ...(describe !== undefined ? { describe } : {}),
    ...(report !== undefined ? { report } : {}),
  };
}

/**
 * Two throwaway calls that ask the endpoint what it supports, then remember the answer.
 *
 * The result goes to `.markforge/llm-capabilities.json`, which is gitignored: it describes
 * one deployment at one moment, and committing it would make a colleague inherit a claim
 * about a gateway they may not be pointed at.
 */
async function probeEndpoint(
  flags: LlmFlags,
  global: GlobalFlags,
): Promise<{ guidedDecoding: boolean; seed: boolean; evidence: string[]; savedTo: string }> {
  const baseUrl = modelAddress(flags);
  const apiKeyEnv = flags.llmApiKeyEnv ?? DEFAULT_API_KEY_ENV;
  const model = flags.llmModelFast ?? DEFAULT_MODELS.fast;
  // Required here with no readOnly escape: a probe is a network call by definition, so
  // there is nothing it could do without a key.
  const apiKey = resolveApiKey(apiKeyEnv, { required: true })!;

  log(`probing ${baseUrl} with ${model} (two throwaway calls)...`, global);
  const capabilities = await probeCapabilities(new ChatClient({ baseUrl, apiKey }), baseUrl, model);
  saveCapabilities(CAPABILITIES_PATH, capabilities);

  if (!global.json) {
    for (const line of capabilities.evidence) log(`  ${line}`, global);
    log(`  recorded in ${CAPABILITIES_PATH}`, global);
  }
  return {
    guidedDecoding: capabilities.guidedDecoding,
    seed: capabilities.seed,
    evidence: capabilities.evidence,
    savedTo: CAPABILITIES_PATH,
  };
}

function reportDiagnostics(diagnostics: Diagnostic[], flags: GlobalFlags): void {
  if (flags.json || flags.quiet) return;
  const lossy = diagnostics.filter((d) => d.lossy);
  if (lossy.length === 0) return;
  process.stderr.write(`\n${lossy.length} lossy diagnostic(s):\n`);
  for (const d of lossy.slice(0, 20)) {
    process.stderr.write(`  ${d.severity.padEnd(7)} ${d.code}  ${d.message}\n`);
  }
  if (lossy.length > 20) process.stderr.write(`  ...and ${lossy.length - 20} more\n`);
}

/** The Word options as typed, over the config file. Only what was asked for, so defaults stay the writer's. */
function wordOptions(
  opts: Record<string, unknown>,
  config: Config,
  referenceDoc: Uint8Array | undefined,
): NonNullable<ConvertOptions["docx"]> {
  const { referenceDoc: _path, ...fromConfig } = config.docx ?? {};
  const page: PageSetup = {
    ...(opts["pageSize"] !== undefined ? { size: opts["pageSize"] as "letter" | "a4" } : {}),
    ...(opts["landscape"] === true ? { orientation: "landscape" as const } : {}),
  };
  return {
    ...fromConfig,
    ...(opts["onMissingStyle"] !== undefined ? { onMissingStyle: opts["onMissingStyle"] as "warn" | "error" | "synthesize" } : {}),
    ...(opts["look"] !== undefined ? { look: opts["look"] as DocumentLook } : {}),
    ...(Object.keys(page).length > 0 ? { page } : {}),
    ...(opts["toc"] === true ? { tableOfContents: true } : {}),
    ...(opts["titleBlock"] === false ? { titleBlock: false } : {}),
    ...(opts["pageNumbers"] === true ? { pageNumbers: true } : {}),
    ...(opts["revisions"] !== undefined ? { revisionMode: REVISIONS[opts["revisions"] as keyof typeof REVISIONS] } : {}),
    ...(referenceDoc ? { referenceDoc } : {}),
  };
}

/** The part of the Word options a PDF has too. */
function pdfDesign({ look, page, header, footer, tableOfContents, titleBlock }: NonNullable<ConvertOptions["docx"]>): NonNullable<NonNullable<ConvertOptions["pdf"]>["design"]> {
  return {
    ...(look ? { look } : {}),
    ...(page ? { page } : {}),
    ...(header ? { header } : {}),
    ...(footer ? { footer } : {}),
    ...(tableOfContents ? { tableOfContents } : {}),
    ...(titleBlock === undefined ? {} : { titleBlock }),
  };
}

const REVISIONS = { clean: "clean", insertions: "showInsertions", all: "showAll" } as const;

/** Options that mean nothing for this conversion. Said aloud, or they look broken. */
function unusedOptions(opts: Record<string, unknown>, from: Format, to: Format): string[] {
  const used = (names: Record<string, string>): string[] =>
    Object.entries(names).filter(([key]) => opts[key] !== undefined && opts[key] !== (key === "titleBlock")).map(([, name]) => name);
  return [
    ...(to === "docx" ? [] : used({ referenceDoc: "--reference-doc", onMissingStyle: "--on-missing-style" })),
    // A PDF always has page numbers, so asking for them is not a mistake.
    ...(to === "docx" || to === "pdf" ? [] : used({
      look: "--look", pageSize: "--page-size", landscape: "--landscape", toc: "--toc", titleBlock: "--no-title-block", pageNumbers: "--page-numbers",
    })),
    ...(to === "md" ? [] : used({ mdFlavor: "--md-flavor", images: "--images", imageDir: "--image-dir", overwrite: "--overwrite", keepComments: "--keep-comments" })),
    ...(to === "md" || to === "docx" ? [] : used({ revisions: "--revisions" })),
    // Only these hold pictures. The others keep the address the author wrote.
    ...(to === "docx" || to === "pdf" ? [] : used({ allowOutsideImages: "--allow-outside-images", allowRemoteImages: "--allow-remote-images" })),
    ...(from === "md" ? [] : used({ tidy: "--tidy" })),
    // Markdown to Markdown leaves the author's lines where they are.
    ...(from === "md" && to !== "md" ? [] : used({ keepLineBreaks: "--keep-line-breaks" })),
  ];
}

const convertCommand = program
  .command("convert")
  .description("Convert a document between formats")
  .argument("<input>", "input file")
  .requiredOption("-o, --output <path>", "output file")
  // Interpolated rather than spelled out: this string said "(md, docx, html)" while the two
  // error messages below already derived theirs from OUTPUT_FORMATS, so adding a format made
  // the help text wrong and the errors right.
  .addOption(new Option("--to <format>", "output format; inferred from --output otherwise").choices(OUTPUT_FORMATS))
  .addOption(
    new Option("--from <format>", "input format; inferred from the input path otherwise")
      .choices(["md", "docx", "html", "pptx", "xlsx", "pdf"]),
  )
  .option("--reference-doc <path>", "Word file whose styles the output uses")
  .addOption(new Option("--look <name>", "built-in look for Word and PDF output").choices(["report", "academic", "minimal"]))
  .addOption(new Option("--page-size <size>", "page size for Word and PDF output").choices(["letter", "a4"]))
  .option("--landscape", "turn the pages of Word or PDF output sideways")
  .option("--toc", "add a table of contents to Word or PDF output")
  .option("--no-title-block", "do not write the front matter as a title at the top of Word or PDF output")
  .option("--page-numbers", "number the pages of Word output; a PDF always has numbers")
  .addOption(
    new Option("--images <mode>", "pictures in Markdown output: files beside it, embedded in the text, or left out (default: files)")
      .choices(["files", "embed", "omit"]),
  )
  .option("--image-dir <folder>", "folder for --images files, relative to the output (default: <input name>_media)")
  .option("--overwrite", "replace pictures that are already in the image folder")
  .option("--allow-outside-images", "let the document use pictures from outside its own folder")
  .option("--allow-remote-images", "download pictures the document links to on the web (https only)")
  .option("--keep-comments", "write reviewer comments into Markdown output")
  .addOption(
    new Option("--revisions <which>", "tracked changes in Word and Markdown output: accepted, additions marked, or all marked (default: clean)")
      .choices(Object.keys(REVISIONS)),
  )
  .option("--keep-line-breaks", "start a new line wherever the Markdown input does")
  .option("--tidy", "clean up Markdown input that was copied from an AI chat")
  .option("--no-infer", "skip structure inference; evidence stays evidence")
  .option("--explain", "print the inference decision log")
  .option("--emit-ir <path>", "also write the IR as canonical JSON")
  .option("--report <path>", "also write the conversion report as JSON")
  .addOption(
    new Option("--on-missing-style <mode>", "when the reference document lacks a style (default: synthesize)")
      .choices(["warn", "error", "synthesize"]),
  )
  .option(
    "--md-flavor <name>",
    `Markdown flavour: ${FLAVOR_NAMES.join(", ")} (ADR-0021). Decides which constructs the ` +
      `output can express, so a flavour that cannot hold a footnote reports it.`,
  )
  .option("--json", "emit a machine-readable result on stdout")
  .option("--strict", "exit 2 if anything was lost")
  .option("--verbose", "list everything that was noted, not only what needs checking")
  .option("--quiet", "suppress human output")
  .option(
    "--llm",
    "allow the optional LLM layer: ambiguous heading tie-breaks, and vision transcription " +
      "of a scan. Off unless given",
  )
  .option("--ocr", "transcribe a scanned PDF locally with tesseract (needs --tessdata)")
  .option("--tessdata <dir>", "directory holding <lang>.traineddata for --ocr")
  .option("--no-llm", "the default: convert deterministically, with no network access");
withLlmOptions(convertCommand);
convertCommand
  .action(async (input: string, opts: Record<string, unknown>) => {
    const flags = opts as GlobalFlags;
    try {
      const config = await loadConfig(process.cwd(), (message) => log(`markforge: ${message}`, flags));
      if (config.strict === true) flags.strict = true;

      const inputPath = resolve(input);
      const output = String(opts["output"]);
      const outputPath = resolve(output);
      const bytes = await readDocument(inputPath, printable(input));

      const from = (opts["from"] as Format | undefined) ?? formatFromPath(input);
      const to = (opts["to"] as Format | undefined) ?? formatFromPath(output);
      if (!from) {
        const help = unknownFormatHelp(printable(input));
        fail(help.includes("does not know") ? `${help} If the name is misleading, say what it is with --from.` : help);
        process.exit(ExitCode.ERROR);
      }
      if (!to) {
        fail(`cannot tell what kind of file to write from "${printable(output)}". Pass --to ${OUTPUT_FORMATS.join("|")}.`);
        process.exit(ExitCode.ERROR);
      }
      // Caught here rather than in the renderer so the message names the flag the
      // user typed, not an internal function.
      if (!isOutputFormat(to)) {
        fail(`${to} is an input format only. MarkForge reads it but does not write it. Pass --to ${OUTPUT_FORMATS.join("|")}.`);
        process.exit(ExitCode.ERROR);
      }
      if (existsSync(outputPath) && realpathSync(outputPath) === realpathSync(inputPath)) {
        fail(`the output is the same file as the input, so it would be destroyed. Choose another name for -o.`);
        process.exit(ExitCode.ERROR);
      }
      const imageDir = (opts["imageDir"] as string | undefined)?.replace(/\\/g, "/").replace(/\/+$/, "");
      if (imageDir !== undefined && (imageDir === "" || isAbsolute(imageDir))) {
        fail(`--image-dir must be a folder relative to the output, because the Markdown links to it.`);
        process.exit(ExitCode.ERROR);
      }

      const unused = unusedOptions(opts, from, to);
      if (unused.length > 0) log(`markforge: ${unused.join(", ")} had no effect on a conversion from ${from} to ${to}.`, flags);

      const referenceDocPath = (opts["referenceDoc"] as string | undefined) ?? config.docx?.referenceDoc;
      const referenceDoc = referenceDocPath
        ? await readDocument(resolve(referenceDocPath), referenceDocPath)
        : undefined;

      // Assistance is assembled here, in the composition root, and is empty unless the
      // user asked for it. `assistFailures` collects what went wrong so a failed call
      // becomes a reported diagnostic rather than a silently deterministic result.
      const assistFailures: string[] = [];
      const assist = buildAssist(opts, process.argv, assistFailures);
      if (assist.describe && !flags.json) log(assist.describe, flags);

      const result = await convert(bytes, {
        from,
        to,
        // Relative, so the recorded provenance does not embed this machine's
        // directory layout (SPEC §1 forbids absolute paths in output).
        path: relative(process.cwd(), inputPath).replace(/\\/g, "/"),
        infer: opts["infer"] === false ? false : (config.inference ?? {}),
        explain: opts["explain"] === true,
        // Options the user typed, over the config file, over the defaults each writer has.
        markdown: {
          ...config.markdown,
          ...(typeof opts["mdFlavor"] === "string" ? { flavor: mdFlavor(opts["mdFlavor"]) } : {}),
          ...(opts["images"] !== undefined ? { images: opts["images"] as "files" | "embed" | "omit" } : {}),
          ...(imageDir !== undefined ? { imageDir } : {}),
          ...(opts["keepComments"] === true ? { comments: true } : {}),
          ...(opts["revisions"] !== undefined ? { revisionMode: REVISIONS[opts["revisions"] as keyof typeof REVISIONS] } : {}),
        },
        markdownInput: {
          ...(opts["tidy"] === true ? { cleanAssistantText: true } : {}),
          ...(opts["keepLineBreaks"] === true ? { keepLineBreaks: true } : {}),
        },
        docx: wordOptions(opts, config, referenceDoc),
        images: {
          resolve: createImageResolver({
            folder: dirname(inputPath),
            boundary: opts["allowOutsideImages"] === true ? null : dirname(inputPath),
            outsideHint: "Add --allow-outside-images if you trust this document",
            allowRemote: opts["allowRemoteImages"] === true,
          }),
        },
        // The reader is always present in the Node build; anything the user opted into
        // is layered over it. Merged here rather than inside `buildAssist` so that
        // `--no-llm` staying the default and PDFs being readable stay independent.
        pdf: { render: nodePdfRenderer, design: pdfDesign(wordOptions(opts, config, undefined)) },
        assist: { readPdf: nodePdfReader, ...assist.assist },
      });

      for (const failure of assistFailures) log(`  ${failure}`, flags);

      /*
       * A failed assist call becomes a real diagnostic, not just a line of prose.
       *
       * `resolveAmbiguities` in `@markforge/infer` swallows the exception with the comment
       * "the caller diagnoses the failure with its own vocabulary (it knows whether this was
       * a budget, transport, or schema problem)". That division of labour is right and the
       * caller only did half of it: these failures went into `llmFailures` and onto stderr,
       * but never into `result.diagnostics` — so `--strict` could not see them,
       * `reportDiagnostics` did not print them, and `MF-LLM-0001` was a code with an
       * emission site for one case and none for this one.
       *
       * Found by `scripts/check-surface-parity.mjs`: pointed at an unreachable endpoint with
       * the ambiguous fixture, `--llm` made four calls, all four failed, and the run exited 0
       * with `ok: true`. SPEC §1.3 requires every degradation to carry a diagnostic, and
       * ADR-0009 says in as many words that a failed call falls back "with a diagnostic".
       *
       * Not `lossy`: nothing was lost. The deterministic answer is the correct answer and it
       * is what `--no-llm` would have produced. What changed is that a capability the user
       * explicitly asked for did not happen, which is a warning.
       */
      for (const failure of assistFailures) {
        result.diagnostics.push({
          code: DiagnosticCode.LLM_CALL_FAILED,
          severity: "warning",
          lossy: false,
          // Nothing was lost — the deterministic answer is correct — but a capability the
          // user explicitly asked for did not happen, and `--strict` keyed on `lossy`
          // alone could never fail on that. See `DiagnosticBag.capabilityUnavailable`.
          degraded: true,
          message:
            `${failure} The deterministic result stands, which is what --no-llm would have ` +
            `produced. Nothing was lost; a requested model opinion was not obtained.`,
          producedBy: { kind: "rule", name: "markforge-cli", version: "0.1.0" },
        });
      }

      const pictures = await writeConversion(outputPath, result, {
        assetRoot: resolve(dirname(outputPath), imageDir ?? "."),
        // Naming the file with -o is asking for it to be written. The pictures were not named.
        overwriteOutput: true,
        overwriteAssets: opts["overwrite"] === true,
        overwriteHint: "Pass --overwrite to replace the pictures, or --image-dir to use another folder.",
      });

      const lossy = result.diagnostics.filter((d) => d.lossy);
      const strictFailing = result.diagnostics.filter((d) => d.lossy || d.degraded === true);

      /*
       * Asked for the model, got none of it.
       *
       * A single failed call is a degradation the deterministic path absorbs — that is
       * ADR-0009's position and it is unchanged. But when `--llm` was explicitly requested
       * and *every* call failed, the run did not do the thing it was asked to do, and
       * reporting `ok: true` with exit 0 makes that indistinguishable from success in a
       * pipeline. `liveCalls === 0` alongside `failures === calls` is the endpoint being
       * unreachable rather than a model being unhelpful.
       */
      const llmReport = assist.report?.();
      const llmTotallyFailed =
        llmReport !== undefined && llmReport.calls > 0 && llmReport.failures === llmReport.calls;

      /*
       * `--emit-ir` and `--report`, both listed in SPEC section 8's `convert` row since Phase 0
       * and neither implemented until 2026-08-01. Found by trying to use `--emit-ir` while
       * debugging a fixture, which is the same way `check --reference-doc` was found to be
       * described in two specification documents before it existed.
       *
       * The IR is written with `canonicalJsonPretty`: SPEC section 2.7 fixes the canonical form
       * (NFC, sorted keys, absent-vs-null by omission), so two runs produce identical bytes and
       * the file can be diffed. `JSON.stringify` would not guarantee key order.
       */
      if (typeof opts["emitIr"] === "string") {
        await writeFile(resolve(opts["emitIr"] as string), canonicalJsonPretty(result.document), "utf8");
        log(`  IR written to ${opts["emitIr"] as string}`, flags);
      }
      if (typeof opts["report"] === "string") {
        await writeFile(
          resolve(opts["report"] as string),
          JSON.stringify(
            {
              input, output, from, to,
              bytesWritten: result.bytes.byteLength,
              documentId: result.document.id,
              diagnostics: result.diagnostics,
              lossyCount: lossy.length,
              decisions: result.decisions,
              llm: llmReport ?? null,
            },
            null,
            2,
          ) + "\n",
          "utf8",
        );
        log(`  report written to ${opts["report"] as string}`, flags);
      }

      if (flags.json) {
        process.stdout.write(
          JSON.stringify(
            {
              ok: !llmTotallyFailed,
              input, output, from, to,
              bytesWritten: result.bytes.byteLength,
              pictures,
              documentId: result.document.id,
              diagnostics: result.diagnostics,
              lossyCount: lossy.length,
              decisions: result.decisions,
              // Present and null when the LLM was off, so a consumer can tell "no model
              // was consulted" from "this build does not report it".
              llm: llmReport ?? null,
              llmFailures: assistFailures,
            },
            null,
            2,
          ) + "\n",
        );
      } else {
        log(describeConversion(input, output, result, pictures, { to, verbose: opts["verbose"] === true }), flags);
        if (result.explanation) process.stderr.write("\n" + result.explanation);
        if (flags.strict && strictFailing.length > 0) {
          log(`Exit code 2: --strict was given and ${strictFailing.length} thing(s) changed.`, flags);
        }
      }

      if (llmTotallyFailed) {
        fail(
          `--llm was requested and every one of the ${llmReport.calls} model call(s) failed ` +
            `(${llmReport.mode} mode, endpoint unreachable or refusing). The deterministic ` +
            `output was written and is the same result --no-llm would produce, so nothing is ` +
            `wrong with ${output} — but the model was not consulted, and exiting 0 here would ` +
            `make that indistinguishable from success.`,
        );
        finish(ExitCode.ERROR);
        return;
      }

      // Exit 2 only under --strict: losing something is worth knowing about always,
      // but only worth *failing* on when the user asked.
      finish(flags.strict && strictFailing.length > 0 ? ExitCode.STRICT_LOSSY : ExitCode.SUCCESS);
    // degradation: rethrows
    } catch (error) {
      fail((error as Error).message);
      finish(ExitCode.ERROR);
    }
  });

program
  .command("fmt")
  .description("Normalise Markdown files in place")
  .argument("<files...>", ".md or .markdown files to format")
  .option("--check", "do not write; exit 3 if any file would change")
  .option("--write", "write changes (default when --check is absent)")
  .option("--force-type", "format files with another extension as Markdown")
  .option("--json", "emit a machine-readable result on stdout")
  .option("--quiet", "suppress human output")
  .action(async (files: string[], opts: Record<string, unknown>) => {
    const flags = opts as GlobalFlags;
    const check = opts["check"] === true;
    const results: { file: string; changed: boolean; error?: string }[] = [];
    /** One line each, however many files it is true of. */
    const notices = new Set<string>();

    try {
      const config = await loadConfig(process.cwd(), (message) => log(`markforge: ${message}`, flags));
      for (const file of files) {
        try {
          const { changed, diagnostics } = await formatFile(resolve(file), {
            check,
            forceType: opts["forceType"] === true,
            ...(config.markdown ? { markdown: config.markdown } : {}),
          });
          results.push({ file, changed });
          for (const d of diagnostics) notices.add(d.message);
        // degradation: benign: reported below and in --json, and the command exits 1. One file that
        // cannot be formatted does not stop the others.
        } catch (error) {
          results.push({ file, changed: false, error: (error as Error).message });
        }
      }

      const changed = results.filter((r) => r.changed);
      const refused = results.filter((r) => r.error !== undefined);

      if (flags.json) {
        process.stdout.write(
          JSON.stringify({ ok: refused.length === 0, mode: check ? "check" : "write", results, changedCount: changed.length }, null, 2) + "\n",
        );
      } else {
        for (const r of changed) log(`${check ? "would reformat" : "formatted"} ${printable(r.file)}`, flags);
        const done = results.length - refused.length;
        log(
          !check
            ? `${changed.length} of ${done} file(s) changed`
            : changed.length === 0
              ? `${done} file(s) already formatted`
              : `${changed.length} of ${done} file(s) need formatting`,
          flags,
        );
      }
      for (const notice of notices) log(`markforge: ${notice}`, flags);
      for (const r of refused) fail(printable(r.error!));

      process.exit(
        refused.length > 0 ? ExitCode.ERROR : check && changed.length > 0 ? ExitCode.NEEDS_FORMATTING : ExitCode.SUCCESS,
      );
    // degradation: rethrows
    } catch (error) {
      fail((error as Error).message);
      process.exit(ExitCode.ERROR);
    }
  });

const checkCommand = program
  .command("check")
  .description("Validate documents, a DOCX reference document, and the LLM endpoint")
  .argument("[paths...]", "documents to parse and validate against the IR schema")
  .option("--reference-doc <path>", "report which named styles a DOCX template defines")
  .option(
    "--fidelity <baselines>",
    "measure the named documents against committed baselines; exit 4 on a regression (SPEC §8)",
  )
  .option("--tolerance <n>", "override the baselines' tolerance for this run")
  .option(
    "--md-flavor <name>",
    `render through this flavour while measuring: ${FLAVOR_NAMES.join(", ")} (ADR-0021)`,
  )
  .option("--llm", "probe the endpoint for guided decoding and seed support, and record it")
  .option("--json", "emit a machine-readable result on stdout")
  .option("--strict", "exit 2 if a document reports a lossy diagnostic")
  .option("--quiet", "suppress human output");
withLlmOptions(checkCommand);
checkCommand
  .action(async (paths: string[], opts: Record<string, unknown>) => {
    const flags = opts as GlobalFlags;
    const report: Record<string, unknown> = { ok: true };
    let exit: number = ExitCode.SUCCESS;

    try {
      const config = await loadConfig(process.cwd(), (message) => log(`markforge: ${message}`, flags));
      if (config.strict === true) flags.strict = true;

      // --- Fidelity against baselines (SPEC §8). The clause that made exit 4 reachable.
      if (typeof opts["fidelity"] === "string") {
        if (paths.length === 0) {
          fail("check --fidelity needs at least one document to measure.");
          process.exit(ExitCode.ERROR);
        }
        const { result, text } = await runFidelityCheck(
          paths.map((p) => resolve(p)),
          (path) => formatFromPath(path),
          opts as never,
        );
        report["fidelity"] = result;
        if (!flags.json && flags.quiet !== true) process.stderr.write(text);
        if (!result.ok) {
          report["ok"] = false;
          exit = ExitCode.FIDELITY_REGRESSION;
        }
      }

      // --- Reference document coverage (SPEC §4.2.1, TEMPLATES.md §2.2).
      if (typeof opts["referenceDoc"] === "string") {
        const path = resolve(opts["referenceDoc"]);
        if (!existsSync(path)) {
          process.stderr.write(`markforge: no such file: ${printable(String(opts["referenceDoc"]))}\n`);
          process.exit(ExitCode.ERROR);
        }
        const styles = readAvailableStyles(new Uint8Array(await readFile(path)));
        const coverage = reportCoverage(styles);
        report["referenceDoc"] = {
          path: opts["referenceDoc"],
          stylesDefined: styles.length,
          pandocNamesDefined: coverage.defined,
          pandocNamesMissing: coverage.missing,
          total: coverage.total,
          styleMap: coverage.skeleton,
        };
        if (!flags.json) {
          log(
            `${opts["referenceDoc"]}: ${styles.length} named style(s); ` +
              `${coverage.defined.length} of ${coverage.total} Pandoc names defined.`,
            flags,
          );
          // The skeleton, not just a count: measured against real templates, most define a
          // small minority of these names (OPEN_QUESTIONS §4), so adapting one has to be an
          // edit rather than an investigation.
          log(`\n  Paste into docx.styleMap in markforge.config.json, filling the blanks:`, flags);
          for (const [role, name] of Object.entries(coverage.skeleton)) {
            log(`    ${JSON.stringify(role)}: ${JSON.stringify(name)},`, flags);
          }
          if (coverage.missing.length > 0) {
            log(
              `\n  Not defined by this template: ${coverage.missing.join(", ")}.\n` +
                `  Roles mapped to these fall back to onMissingStyle (default: synthesize, ` +
                `deriving from the template's own docDefaults).`,
              flags,
            );
          }
        }
      }

      // --- Endpoint capability probe (SPEC §6.3, OPEN_QUESTIONS §3).
      if (opts["llm"] === true) {
        const probe = await probeEndpoint(opts as LlmFlags, flags);
        report["llm"] = probe;
        if (!probe.guidedDecoding) {
          // Not a failure: the repair loop covers it. But it is a quality difference the
          // run report must state rather than absorb (ADR-0009 consequences).
          log(
            `\n  Guided decoding is unavailable on this endpoint, so structured output ` +
              `relies on the prompt plus the repair loop.`,
            flags,
          );
        }
      }

      // --- Document validation.
      const documents: Record<string, unknown>[] = [];
      for (const file of paths) {
        const path = resolve(file);
        if (!existsSync(path)) {
          process.stderr.write(`markforge: no such file: ${printable(file)}\n`);
          process.exit(ExitCode.ERROR);
        }
        const format = formatFromPath(file);
        if (!format) {
          fail(unknownFormatHelp(printable(file)));
          process.exit(ExitCode.ERROR);
        }
        const bytes = await readDocument(path, printable(file));
        // `check` reads PDFs too, so it needs the reader for the same reason `convert`
        // does. Missing it here would have made `markforge check paper.pdf` fail with a
        // "this build has no PDF reader" message on a build that plainly has one.
        const parsed = await parse(bytes, format, file, { readPdf: nodePdfReader });
        const validation = validateDocument(parsed.document);
        const lossy = parsed.diagnostics.lossy();
        documents.push({
          file,
          format,
          valid: validation.valid,
          errors: validation.errors,
          nodes: countNodes(parsed.document.body as never),
          lossyCount: lossy.length,
          diagnostics: parsed.diagnostics.all(),
        });
        if (!flags.json) {
          log(
            `${printable(file)}: ${validation.valid ? "valid IR" : "INVALID IR"}, ` +
              `${countNodes(parsed.document.body as never)} node(s), ` +
              `${lossy.length} lossy diagnostic(s)`,
            flags,
          );
          // `validation.errors` holds objects, not strings, so a bare template literal
          // printed ten lines of `[object Object]` — a message that tells a user their
          // document is invalid and then refuses to say where. Formatted rather than
          // JSON-dumped, because a path and a sentence is what someone acts on.
          for (const error of validation.errors.slice(0, 10)) {
            const where = typeof error === "object" && error !== null && "path" in error
              ? String((error as { path: unknown }).path)
              : "";
            const what = typeof error === "object" && error !== null && "message" in error
              ? String((error as { message: unknown }).message)
              : String(error);
            log(`    ${where}${where ? ": " : ""}${what}`, flags);
          }
        }
        if (!validation.valid) exit = ExitCode.ERROR;
        else if (flags.strict && lossy.length > 0 && exit === ExitCode.SUCCESS) {
          exit = ExitCode.STRICT_LOSSY;
        }
      }
      if (documents.length > 0) report["documents"] = documents;

      if (
        paths.length === 0 &&
        opts["referenceDoc"] === undefined &&
        opts["llm"] !== true
      ) {
        // Nothing asked for. Saying so beats exiting 0 on a command that did nothing,
        // and naming the corpus harness is the honest boundary of what `check` covers.
        process.stderr.write(
          `markforge check: nothing to check. Pass document paths, --reference-doc <path>, ` +
            `or --llm.\n` +
            `Corpus fidelity baselines are a separate, committed harness: run ` +
            `\`node scripts/run-fidelity.mjs --check\` (exit 4 on regression).\n`,
        );
        process.exit(ExitCode.ERROR);
      }

      report["ok"] = exit === ExitCode.SUCCESS;
      if (flags.json) process.stdout.write(JSON.stringify(report, null, 2) + "\n");
      finish(exit);
    // degradation: rethrows
    } catch (error) {
      fail((error as Error).message);
      finish(ExitCode.ERROR);
    }
  });

const agentifyCommand = program
  .command("agentify")
  .description("Compile source documents into agent context files (SPEC §10)")
  .argument("<sources...>", "documents or directories to compile")
  .option("--targets <ids>", "comma-separated target profile ids (default: claude-md, and agents-md too with --llm)")
  .option("--registry <dir>", "directory of target profile JSON files", "targets")
  .option("--out-dir <dir>", "where output files are written", ".")
  .option("--budget <tokens>", "override every target's primary token budget")
  .option("--manifest <path>", "provenance manifest path", ".markforge/provenance.json")
  .option("--conflicts <mode>", "report | failOnConflict", "report")
  .option("--dry-run", "verify and report, but write nothing")
  .option("--explain-drops", "list every unit and sentence that did not reach an output file")
  .option("--json", "emit a machine-readable result on stdout")
  .option("--strict", "exit 2 if any unit or sentence did not reach an output file")
  .option("--quiet", "suppress human output")
  .option(
    "--llm",
    "let a language model find the rules in a project folder. Each one has to be proven by an exact " +
      "quote and is read by a second model. Sends the chosen files to the endpoint. Off unless given",
  )
  .option("--include-held", "with --llm: also write the lines held back because they could do harm or contradict the project")
  .option("--settings-only", "for a project folder: only the commands and versions its settings files name. No model, no network")
  .option("--check", "compare the AGENTS.md and CLAUDE.md that are there with the project, and exit 6 if a line no longer fits. Writes nothing, asks no model")
  .option("--no-llm", "the default: compile deterministically, with no network access")
  /*
   * Hidden on purpose, and not part of the CLI contract.
   *
   * The adjudicated half of §10.4 is a **measured no-op**: with CORPUS §2.14.1's veto active,
   * `--llm` and `--no-llm` produce byte-identical output on every fixture there is, because the
   * veto blocks the one merge the adjudicator proposes. Recall is 0 of 3 on unseen pairs
   * (docs/ROADMAP.md).
   *
   * So this flag exists for re-enablement work and manual experiment, not for users. Listing it
   * in `--help` would advertise a capability that currently does nothing and read as something
   * a user is missing out on. `docs/CLI-CONTRACT.md` records it as explicitly unstable and
   * outside the semver surface, which is the honest place for it — hidden and undocumented
   * would be a different problem.
   */
  .addOption(
    new Option(
      "--dedup-adjudicate",
      "EXPERIMENTAL, unstable, outside the semver surface: run the model adjudication half of " +
        "§10.4. Currently a no-op behind the §2.14.1 veto — see docs/ROADMAP.md",
    ).hideHelp(),
  );
withLlmOptions(agentifyCommand);
/** The full manifest is for whoever names a place for it. Agent files keep a short record instead. */
const agentFlags = (opts: Record<string, unknown>): AgentFilesFlags => {
  const { manifest, ...rest } = opts as AgentFilesFlags;
  return { ...rest, ...(manifest !== undefined && agentifyCommand.getOptionValueSource("manifest") === "cli" ? { manifest } : {}) };
};
agentifyCommand.action(async (sources: string[], opts: Record<string, unknown>) => {
  const flags = opts as GlobalFlags;
  try {
    if (opts["check"] === true) {
      const found = await checkAgentFiles({ inputs: sources, cwd: process.cwd(), log: (message) => flags.json || log(message, flags) });
      if (flags.json) process.stdout.write(`${JSON.stringify({ ok: found.exit === ExitCode.SUCCESS, ...found }, null, 2)}\n`);
      process.exitCode = found.exit;
      return;
    }
    if (opts["settingsOnly"] === true) {
      const made = await runAgentFiles({ inputs: sources, flags: agentFlags(opts), cwd: process.cwd(), log: (message) => flags.json || log(message, flags) });
      if (flags.json) process.stdout.write(`${JSON.stringify({ ok: made.exit === ExitCode.SUCCESS, ...made, llm: null }, null, 2)}\n`);
      process.exitCode = made.exit;
      return;
    }
    const request = resolveLlmRequest(process.argv);
    let assist: AgentifyAssist | undefined;
    let llmReport: (() => LlmRunReport) | undefined;
    if (request.enabled && opts["dedupAdjudicate"] !== true) {
      const built = buildSession(opts as LlmFlags);
      if (!flags.json) log(built.describe(), flags);
      const made = await runAgentFiles({ inputs: sources, flags: agentFlags(opts), cwd: process.cwd(), session: built.session, log: (message) => flags.json || log(message, flags) });
      if (flags.json) process.stdout.write(`${JSON.stringify({ ok: made.exit === ExitCode.SUCCESS, ...made, llm: built.session.report() }, null, 2)}\n`);
      process.exitCode = made.exit;
      return;
    }
    if (request.enabled) {
      const built = buildSession(opts as LlmFlags);
      assist = agentifyAssistFrom(built.session);
      if (!flags.json) {
        log(built.describe(), flags);
        log("  --dedup-adjudicate: model adjudication is ON. Experimental, unstable, and measured as a no-op behind the CORPUS §2.14.1 veto (docs/ROADMAP.md).", flags);
      }
      llmReport = () => built.session.report();
    }

    const { result, exit, written } = await runAgentify({
      inputs: sources,
      flags: opts as AgentifyFlags,
      cwd: process.cwd(),
      ...(assist ? { assist } : {}),
      log: (message) => log(message, flags),
    });

    if (flags.json) {
      process.stdout.write(
        JSON.stringify(
          {
            ok: result.passed,
            targets: result.report.targets,
            sources: result.report.sources,
            units: result.units.length,
            merges: result.report.merges,
            conflicts: result.conflicts,
            written,
            drops: result.drops,
            diagnostics: result.diagnostics,
            llm: llmReport ? llmReport() : null,
          },
          null,
          2,
        ) + "\n",
      );
    } else {
      reportDiagnostics(result.diagnostics, flags);
      if (!result.passed) {
        process.stderr.write(
          `\nmarkforge: the traceability gate failed. SPEC §10.6 makes it mandatory and gives ` +
            `it no bypass flag — there is deliberately no --force. Run with --explain-drops ` +
            `to see every sentence that traced to no context unit.\n`,
        );
      }
    }
    finish(exit);
  // degradation: rethrows
  } catch (error) {
    fail((error as Error).message);
    finish(ExitCode.ERROR);
  }
});

/**
 * `serve` — the stateless HTTP API of SPEC §8.
 *
 * Binds to loopback unless told otherwise. A converter that accepts a document over the
 * network is exactly the shape ADR-0009 is cautious about, so reaching it from another
 * machine is a thing the operator asks for by typing `--host`, not a default they would
 * have to discover and turn off.
 */
program
  .command("serve")
  .description("Local HTTP API (stateless, no document retention)")
  .option("--port <n>", "port to listen on; 0 picks a free one", "3000")
  .option("--host <addr>", "address to bind; defaults to loopback only", "127.0.0.1")
  .option("--max-body <bytes>", "reject request bodies larger than this", String(32 * 1024 * 1024))
  .option("--allow-origin <origin...>", "CORS origins to permit; none by default")
  .option("--allow-host <name...>", "names this server may be reached by, besides localhost and IP addresses")
  .option("--timeout <seconds>", "stop a conversion that takes longer than this", "60")
  .option("--max-concurrent <n>", "conversions running at once; more are refused with 503")
  .option("--json", "emit the listening address as JSON on stdout")
  .action(async (opts: {
    port: string; host: string; maxBody: string; timeout: string; maxConcurrent?: string;
    allowOrigin?: string[]; allowHost?: string[]; json?: boolean;
  }) => {
    const { createServer, ROUTES } = await import("@markforge/http");
    // A limit that is not a number compares false with everything, which would mean no limit.
    const limit = (name: string, value: string): number => {
      const n = Number(value);
      if (Number.isFinite(n) && n > 0) return n;
      fail(`${name} must be a number above zero, not "${value}".`);
      process.exit(ExitCode.ERROR);
    };
    const server = createServer({
      maxBodyBytes: limit("--max-body", opts.maxBody),
      limits: { timeoutMs: limit("--timeout", opts.timeout) * 1000 },
      allowedHosts: [...(isIP(opts.host) === 0 ? [opts.host] : []), ...(opts.allowHost ?? [])],
      ...(opts.maxConcurrent !== undefined ? { maxConcurrent: limit("--max-concurrent", opts.maxConcurrent) } : {}),
      ...(opts.allowOrigin ? { allowedOrigins: opts.allowOrigin } : {}),
    });

    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(Number(opts.port), opts.host, resolve);
    });

    const address = server.address();
    const bound = typeof address === "object" && address ? `${opts.host}:${address.port}` : opts.host;

    if (opts.json) {
      // stdout stays machine-readable (SPEC §8): exactly one JSON object, human text
      // to stderr. A supervisor reading `.url` to know where we landed on port 0 is
      // the reason this exists.
      process.stdout.write(JSON.stringify({ url: `http://${bound}`, routes: ROUTES }) + "\n");
    } else {
      process.stderr.write(
        `markforge serve: listening on http://${bound}\n` +
          ROUTES.map((r) => `  ${r.method} ${r.path}  — ${r.description}\n`).join("") +
          `Stateless: nothing is written to disk and no document is retained.\n` +
          `No LLM on this surface: @markforge/http does not depend on @markforge/llm.\n`,
      );
    }
  });

/**
 * `mcp` — the MCP server of SPEC §8, over stdio.
 *
 * A separate subcommand from `serve` because they are different protocols on different
 * transports: `serve` is HTTP for a client with a socket, `mcp` is JSON-RPC on stdin and
 * stdout for a coding agent that spawned us.
 *
 * Nothing may reach stdout except protocol messages, so this command sets no `--json`
 * flag and prints no banner.
 */
program
  .command("mcp")
  .description("MCP server over stdio, for a coding agent to call at runtime")
  .option("--root <dir>", "the only directory the server may read or write", process.cwd())
  .option("--targets <dir>", "target profile directory; defaults to <root>/targets")
  .action(async (opts: { root: string; targets?: string }) => {
    const { serve } = await import("@markforge/mcp");
    await serve({
      root: resolve(opts.root),
      ...(opts.targets ? { targetsDir: resolve(opts.targets) } : {}),
    });
  });

/*
 * `diff` and `init` — the last two of SPEC section 8's seven, built 2026-08-01.
 *
 * They stood as stubs that refused by name for five phases, which was the right behaviour and
 * was not delivery. `diff` in particular is why `@markforge/fidelity` is a package rather than
 * test-suite code (OPEN_QUESTIONS 7a): that argument named `check` and `diff` as its two
 * consumers, and until now only one of them existed.
 */
program
  .command("diff")
  .description("Semantic IR diff between two documents, not a text diff")
  .argument("<a>", "first document")
  .argument("<b>", "second document")
  .option("--metric", "also print fidelity scores for the pair")
  .option("--json", "emit a machine-readable result on stdout")
  .option("--quiet", "suppress human output")
  .action(async (a, b, opts) => {
    try {
      const { result, text } = await runDiff(a, b, (path) => formatFromPath(path), opts);
      if (opts.json === true) process.stdout.write(`${JSON.stringify(result, null, 2)}
`);
      else if (opts.quiet !== true) process.stdout.write(text);
      // Exit 0 whether or not they differ. A diff that exited non-zero on a difference would
      // be unusable in any pipeline that expects to *find* one, which is all of them.
      process.exit(ExitCode.SUCCESS);
    // degradation: rethrows
    } catch (error) {
      fail((error as Error).message);
      process.exit(ExitCode.ERROR);
    }
  });

program
  .command("init")
  .description("Scaffold config and lint config in the current directory")
  .option("--print-config", "print the resolved configuration instead of writing anything")
  .option("--force", "overwrite existing files")
  .option("--json", "emit a machine-readable result on stdout")
  .action(async (opts) => {
    try {
      const { result, text } = await runInit(process.cwd(), opts);
      if (opts.json === true && opts.printConfig !== true) {
        process.stdout.write(`${JSON.stringify(result, null, 2)}
`);
      } else {
        process.stdout.write(text);
      }
      process.exit(ExitCode.SUCCESS);
    // degradation: rethrows
    } catch (error) {
      fail((error as Error).message);
      process.exit(ExitCode.ERROR);
    }
  });

// commander's own async entry point, unrelated to @markforge/core's `parse`.
program.parseAsync(process.argv).catch((error: Error) => {
  fail(error.message);
  process.exit(ExitCode.ERROR);
});
