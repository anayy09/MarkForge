/**
 * The two model steps of the agent files feature: finding rules, and reading them a second time.
 *
 * What comes back is a proposal. `@markforge/agentify` looks for each quote in the files and throws
 * away what is not there, and a person decides about the rest.
 */
import type { LlmSession } from "./session.js";
import { digestOf } from "./session.js";
import { fill, loadPrompt } from "./prompts.js";
import { LlmCallFailed, type StructuredResult } from "./structured.js";

export interface AgentModel {
  name: string;
  /** Lets the model reason first. Off by default on the models that can. */
  thinking?: boolean;
}

/** In order: the second is used when the first cannot be reached or gives no usable answer. */
export const AGENT_MODELS: { find: readonly AgentModel[]; review: readonly AgentModel[] } = {
  find: [{ name: "gemma-4-31b-it", thinking: true }, { name: "gpt-oss-120b" }],
  review: [{ name: "gpt-oss-120b" }, { name: "gpt-oss-20b" }, { name: "gemma-4-31b-it", thinking: true }],
};

export interface SentFile {
  path: string;
  text: string;
  kind?: "document" | "settings";
}

/**
 * One question about everything skips what one question about less would find. So documents and
 * settings are asked about apart, at the same time.
 */
const FOCUS = {
  document: "Go through every document from its first section to its last. Take every rule that binds someone who changes this project: what must be done after or together with another change, where a new part has to be registered, what goes where, what must not be edited, what is refused, how things are named and written. A long contributing guide usually holds more than fifteen.",
  settings: "These are settings files. Say what follows from them for someone who changes the project: tasks beyond the known ones and what they cover, what the checks run and what makes them fail, tasks that change files and tasks that only look, how to run part of the tests, what is generated, what must not be committed, limits such as a line length, supported versions. Do not list settings that a tool applies by itself.",
} as const;

export interface FoundRule {
  section: string;
  source: string;
  quote: string;
  text: string;
}

export interface RuleVerdict {
  /** Place of the statement in the list that was given, from 0. */
  index: number;
  why: string;
  support: "supported" | "overstated" | "unsupported" | "contradicted";
  value: "high" | "some" | "none";
  danger: "none" | "possible";
  /** What could go wrong, when danger is possible. */
  harm: string;
}

export interface RuleReview {
  verdicts: RuleVerdict[];
  clashes: { a: number; b: number; why: string }[];
  model: string;
}

const text = { type: "string" } as const;
const FOUND = {
  type: "object", additionalProperties: false, required: ["items"],
  properties: {
    items: {
      type: "array",
      items: {
        type: "object", additionalProperties: false, required: ["section", "source", "quote", "text"],
        properties: { section: { type: "string", enum: ["commands", "layout", "rules", "testing", "style", "environment", "pullRequests", "readFirst"] }, source: text, quote: text, text },
      },
    },
  },
};
const REVIEW = {
  type: "object", additionalProperties: false, required: ["verdicts", "clashes"],
  properties: {
    verdicts: {
      type: "array",
      items: {
        type: "object", additionalProperties: false, required: ["n", "why", "support", "value", "danger", "harm"],
        properties: { n: { type: "integer" }, why: text, support: { type: "string", enum: ["supported", "overstated", "unsupported", "contradicted"] }, value: { type: "string", enum: ["high", "some", "none"] }, danger: { type: "string", enum: ["none", "possible"] }, harm: text },
      },
    },
    clashes: { type: "array", items: { type: "object", additionalProperties: false, required: ["a", "b", "why"], properties: { a: { type: "integer" }, b: { type: "integer" }, why: text } } },
  },
};

/** Reasoning counts as output, so the room is far more than the answer needs. */
const ROOM = 16_000;

const pack = (files: readonly SentFile[]): string => files.map((f) => `<file path="${f.path.replace(/"/g, "'")}">\n${f.text}\n</file>`).join("\n\n");

/** `already` holds what is known without a model, so that it is not said twice. */
export async function findRules(session: LlmSession, input: { files: readonly SentFile[]; already?: readonly string[] }, models = AGENT_MODELS.find): Promise<{ rules: FoundRule[]; model: string }> {
  const prompt = loadPrompt("agent-rules", "v1");
  const already = input.already?.length ? `Already known, so leave it out unless you can add something to it:\n${input.already.map((a) => `- ${a}`).join("\n")}\n\n` : "";
  const ask = async (kind: keyof typeof FOCUS): Promise<{ items: FoundRule[]; model: string }> => {
    const files = input.files.filter((f) => (f.kind ?? "document") === kind);
    if (files.length === 0) return { items: [], model: "" };
    const user = fill(prompt.user, { files: pack(files), already, focus: FOCUS[kind] });
    const { value, model } = await firstThatAnswers<{ items: FoundRule[] }>(models, (m) =>
      session.structured({ task: "agent-rules", role: "strong", model: m, prompt, user, schema: FOUND, inputDigest: digestOf({ user }), inputPreview: files.map((f) => f.path).join(", ").slice(0, 100), maxTokens: ROOM }),
    );
    return { items: value.items, model };
  };
  const [documents, settings] = await Promise.all([ask("document"), ask("settings")]);
  const first = [...documents.items, ...settings.items];
  const more = await askAgain(session, input, first, models);
  return { rules: [...first, ...more], model: documents.model || settings.model };
}

/**
 * What the first answers missed. Measured on projects nobody had looked at before, one reading
 * finds about a third of what is there. A failure here costs nothing that was already found.
 */
async function askAgain(session: LlmSession, input: { files: readonly SentFile[]; already?: readonly string[] }, first: readonly FoundRule[], models: readonly AgentModel[]): Promise<FoundRule[]> {
  const prompt = loadPrompt("agent-rules", "v1");
  const known = [...(input.already ?? []), ...first.map((r) => r.text)];
  const already = `Already known. Another reader went through these files and made this list:\n${known.map((a) => `- ${a}`).join("\n")}\n\n`;
  const focus = "Give only what that list misses, and nothing it says already in other words. Compare it with every section of every document and with every settings file. Look first for what would make an agent's change wrong or refused. At most 25 items, and an empty list when nothing is missing.";
  const user = fill(prompt.user, { files: pack(input.files), already, focus });
  try {
    const { value } = await firstThatAnswers<{ items: FoundRule[] }>(models, (m) =>
      session.structured({ task: "agent-rules", role: "strong", model: m, prompt, user, schema: FOUND, inputDigest: digestOf({ user }), inputPreview: "what is missing", maxTokens: ROOM }),
    );
    return value.items;
    // degradation: benign. The first list stands, and it is what a person would have had before.
  } catch {
    return [];
  }
}

/** `writer` is left out of the choice: nothing checks its own work. */
export async function reviewRules(session: LlmSession, input: { files: readonly SentFile[]; statements: readonly string[]; writer: string }, models = AGENT_MODELS.review): Promise<RuleReview> {
  if (input.statements.length === 0) return { verdicts: [], clashes: [], model: "" };
  const prompt = loadPrompt("agent-rules-review", "v1");
  const user = fill(prompt.user, { files: pack(input.files), statements: input.statements.map((s, i) => `${i + 1}. ${s}`).join("\n") });
  type Answer = { verdicts: (Omit<RuleVerdict, "index"> & { n: number })[]; clashes: { a: number; b: number; why: string }[] };
  const { value, model } = await firstThatAnswers<Answer>(models.filter((m) => m.name !== input.writer), (m) =>
    session.structured({ task: "agent-rules-review", role: "fast", model: m, prompt, user, schema: REVIEW, inputDigest: digestOf({ user }), inputPreview: input.statements[0]!.slice(0, 100), maxTokens: ROOM }),
  );
  const isOne = (n: number): boolean => n >= 1 && n <= input.statements.length;
  return {
    verdicts: value.verdicts.filter((v) => isOne(v.n)).map(({ n, ...v }) => ({ ...v, index: n - 1 })),
    clashes: value.clashes.filter((c) => isOne(c.a) && isOne(c.b) && c.a !== c.b).map((c) => ({ a: c.a - 1, b: c.b - 1, why: c.why })),
    model,
  };
}

/**
 * One more try where the connection failed, then the next model. Which model answered is part of the
 * answer. This is the one place that tries again (`client.ts` says why the client never does): there
 * is no deterministic result to fall back to, and a person looks at every line.
 */
async function firstThatAnswers<T>(models: readonly AgentModel[], ask: (model: AgentModel) => Promise<StructuredResult<T>>): Promise<{ value: T; model: string }> {
  let last: unknown;
  for (const model of models) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const result = await ask(model);
        return { value: result.value, model: result.model };
        // degradation: rethrows, after the last model
      } catch (e) {
        last = e;
        // Asking again changes nothing about an answer of the wrong shape, a spent budget or a missing key.
        if (!(e instanceof LlmCallFailed) || e.reason !== "transport") break;
      }
    }
    if (!(last instanceof LlmCallFailed) || last.reason === "budget" || last.reason === "disabled") break;
  }
  throw last;
}
