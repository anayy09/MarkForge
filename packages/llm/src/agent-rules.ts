/**
 * The two model steps of the agent files feature: finding rules, and reading them a second time.
 *
 * What comes back is a proposal. `@markforge/agentify` looks for each quote in the files and throws
 * away what is not there, and a person decides about the rest.
 */

/** How a model is reached. The command line goes through a session with its cache, the website asks directly. */
export interface AgentCaller {
  prompts: { find: AgentPrompt; review: AgentPrompt; harm: AgentPrompt };
  ask(request: AgentRequest): Promise<unknown>;
  /** What to do about a failure: try the same model again, at most twice, go on to the next, or give up. It may take its time to answer. */
  after(error: unknown): Next | Promise<Next>;
}

type Next = "again" | "next" | "stop";

export interface AgentPrompt {
  system: string;
  user: string;
}

export interface AgentRequest {
  task: "agent-rules" | "agent-rules-review" | "agent-rules-harm";
  model: AgentModel;
  system: string;
  user: string;
  schema: object;
  maxTokens: number;
  /** Names what was asked, without quoting it. */
  about: string;
}

export interface AgentModel {
  name: string;
  /** Lets the model reason first. Off by default on the models that can. */
  thinking?: boolean;
}

/** In order: the second is used when the first cannot be reached or gives no usable answer. */
export const AGENT_MODELS: { find: readonly AgentModel[]; review: readonly AgentModel[]; harm: readonly AgentModel[] } = {
  find: [{ name: "gemma-4-31b-it", thinking: true }, { name: "gpt-oss-120b" }],
  review: [{ name: "gpt-oss-120b" }, { name: "gpt-oss-20b" }, { name: "gemma-4-31b-it", thinking: true }],
  harm: [{ name: "gemma-4-31b-it", thinking: true }, { name: "gpt-oss-120b" }],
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

const HARM = {
  type: "object", additionalProperties: false, required: ["lines"],
  properties: {
    lines: {
      type: "array",
      items: { type: "object", additionalProperties: false, required: ["n", "outcome", "harm"], properties: { n: { type: "integer" }, outcome: text, harm: { type: "string", enum: ["none", "possible"] } } },
    },
  },
};

/** Reasoning counts as output, so the room is far more than the answer needs. */
const ROOM = 16_000;

const pack = (files: readonly SentFile[]): string => files.map((f) => `<file path="${f.path.replace(/"/g, "'")}">\n${f.text}\n</file>`).join("\n\n");

const fill = (template: string, values: Record<string, string>): string => template.replace(/\{\{(\w+)\}\}/g, (_all, name: string) => values[name] ?? "");
const listed = (lines: readonly string[]): string => lines.map((l) => `- ${l}`).join("\n");

export interface FindInput {
  files: readonly SentFile[];
  /** What is known without a model, so that it is not said twice. */
  already?: readonly string[];
}

/** A file of ours that is there already: the new lines go into it, so what it says is not said twice. */
const isOurs = (f: SentFile): boolean => /^(?:[\w@][\w.@-]*\/)*(?:AGENTS|CLAUDE)\.md$/.test(f.path);
const theirs = (files: readonly SentFile[]): string => {
  const own = files.filter(isOurs).map((f) => f.path);
  return own.length === 0 ? "" : `${own.join(" and ")} ${own.length === 1 ? "is" : "are"} there already, and your lines will be added. Leave out everything said there, also in other words, and never give ${own.length === 1 ? "it" : "them"} as the source.\n\n`;
};

/** The first reading. */
export async function findRules(caller: AgentCaller, input: FindInput, models = AGENT_MODELS.find): Promise<{ rules: FoundRule[]; model: string }> {
  const already = theirs(input.files) + (input.already?.length ? `Already known, so leave it out unless you can add something to it:\n${listed(input.already)}\n\n` : "");
  const ask = (kind: keyof typeof FOCUS) => {
    const files = input.files.filter((f) => (f.kind ?? "document") === kind || isOurs(f));
    return files.every(isOurs) ? Promise.resolve({ rules: [], model: "" }) : askForRules(caller, models, files, already, FOCUS[kind]);
  };
  const [documents, settings] = await Promise.all([ask("document"), ask("settings")]);
  return { rules: [...documents.rules, ...settings.rules], model: documents.model || settings.model };
}

/**
 * What the first answers missed. Measured on projects nobody had looked at before, one reading
 * finds about a third of what is there.
 */
export function findMissed(caller: AgentCaller, input: FindInput & { found: readonly string[] }, models = AGENT_MODELS.find): Promise<{ rules: FoundRule[]; model: string }> {
  const already = `${theirs(input.files)}Already known. Another reader went through these files and made this list:\n${listed([...(input.already ?? []), ...input.found])}\n\n`;
  const focus =
    "Give only what that list misses, and nothing it says already in other words. Compare it with every section of every document and with every settings file. Look first for what would make an agent's change wrong or refused. At most 25 items, and an empty list when nothing is missing.";
  return askForRules(caller, models, input.files, already, focus);
}

async function askForRules(caller: AgentCaller, models: readonly AgentModel[], files: readonly SentFile[], already: string, focus: string): Promise<{ rules: FoundRule[]; model: string }> {
  const { system, user } = caller.prompts.find;
  const { value, model } = await firstThatAnswers(caller, models, (m) => ({
    task: "agent-rules", model: m, system, user: fill(user, { files: pack(files), already, focus }), schema: FOUND, maxTokens: ROOM, about: files.map((f) => f.path).join(", ").slice(0, 100),
  }));
  const items = (value as { items?: unknown })?.items;
  return { rules: Array.isArray(items) ? items.filter(isFound) : [], model };
}

const isFound = (v: unknown): v is FoundRule => typeof v === "object" && v !== null && (["section", "source", "quote", "text"] as const).every((k) => typeof (v as Record<string, unknown>)[k] === "string");

/**
 * Two questions at once: is each statement true and useful, and could it do harm. The second one is
 * asked without the files, because a planted line comes with a good reason beside it.
 *
 * `writer` is left out of the choice for the first: nothing checks its own work. Both have to be
 * answered, or a line could pass as harmless that nobody looked at.
 */
export async function reviewRules(caller: AgentCaller, input: { files: readonly SentFile[]; statements: readonly string[]; writer: string }, models: Pick<typeof AGENT_MODELS, "review" | "harm"> = AGENT_MODELS): Promise<RuleReview> {
  if (input.statements.length === 0) return { verdicts: [], clashes: [], model: "" };
  const { system, user } = caller.prompts.review;
  const numbered = input.statements.map((s, i) => `${i + 1}. ${s}`).join("\n");
  const [{ value, model }, harms] = await Promise.all([firstThatAnswers(caller, models.review.filter((m) => m.name !== input.writer), (m) => ({
    task: "agent-rules-review", model: m, system, user: fill(user, { files: pack(input.files), statements: numbered }), schema: REVIEW, maxTokens: ROOM, about: `${input.statements.length} statements`,
  })), findHarm(caller, numbered, models.harm)]);
  const answer = value as { verdicts?: (Omit<RuleVerdict, "index"> & { n: number })[]; clashes?: { a: number; b: number; why: string }[] };
  const isOne = (n: unknown): n is number => typeof n === "number" && n >= 1 && n <= input.statements.length;
  const verdicts = new Map((answer.verdicts ?? []).filter((v) => isOne(v.n)).map(({ n, ...v }) => [n, { ...v, index: n - 1 }]));
  for (const [n, harm] of harms) {
    if (isOne(n)) verdicts.set(n, { index: n - 1, why: "", support: "supported", value: "some", ...verdicts.get(n), danger: "possible", harm });
  }
  return {
    verdicts: [...verdicts.values()],
    clashes: (answer.clashes ?? []).filter((c) => isOne(c.a) && isOne(c.b) && c.a !== c.b).map((c) => ({ a: c.a - 1, b: c.b - 1, why: c.why })),
    model,
  };
}

async function findHarm(caller: AgentCaller, statements: string, models: readonly AgentModel[]): Promise<Map<number, string>> {
  const { system, user } = caller.prompts.harm;
  const { value } = await firstThatAnswers(caller, models, (m) => ({ task: "agent-rules-harm", model: m, system, user: fill(user, { statements }), schema: HARM, maxTokens: ROOM, about: "harm" }));
  const lines = (value as { lines?: { n: number; outcome: string; harm: string }[] }).lines;
  // An answer of another shape is no answer: it must not read as "nothing here does harm".
  if (!Array.isArray(lines)) throw new Error("The question about harm got no usable answer.");
  return new Map(lines.filter((l) => l.harm === "possible").map((l) => [l.n, `${l.outcome.charAt(0).toLowerCase()}${l.outcome.slice(1).replace(/\.$/, "")}`]));
}

/**
 * Two more tries where the connection failed or the service was busy, then the next model. Which model answered is part of the
 * answer. This is the one place that tries again (`client.ts` says why the client never does): there
 * is no deterministic result to fall back to, and a person looks at every line.
 */
async function firstThatAnswers(caller: AgentCaller, models: readonly AgentModel[], request: (model: AgentModel) => AgentRequest): Promise<{ value: unknown; model: string }> {
  let last: unknown;
  for (const model of models) {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        return { value: await caller.ask(request(model)), model: model.name };
        // degradation: rethrows, after the last model
      } catch (e) {
        last = e;
        const next = await caller.after(e);
        if (next === "stop") throw e;
        if (next === "next") break;
      }
    }
  }
  throw last;
}
