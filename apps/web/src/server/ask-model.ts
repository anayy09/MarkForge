import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { AgentCaller, AgentRequest } from "@markforge/llm/agent-rules";

/**
 * The language model behind the agent files page.
 *
 * The key and the prompts stay on the server. A visitor can send a project's files and nothing else,
 * and gets back rules or a review, so the address is of no use as a free chat.
 */

const TIME_LIMIT_MS = 100_000;

const key = (): string | undefined => process.env["MODEL_API_KEY"]?.trim() || undefined;
const address = (): string => (process.env["MODEL_API_BASE_URL"]?.trim() || "https://api.navigator.ai.ufl.edu/v1").replace(/\/+$/, "");

export const isModelSetUp = (): boolean => key() !== undefined;

class ModelError extends Error {
  constructor(readonly status: number, readonly waitMs = 0) {
    super(`the model answered with ${status}`);
  }
}

export function agentCaller(signal: AbortSignal, send: typeof fetch = fetch): AgentCaller {
  // Written by scripts/prepare-assets.mjs from packages/llm/prompts, where they are measured.
  const prompts = JSON.parse(readFileSync(join(process.cwd(), ".generated", "agent-prompts.json"), "utf8")) as AgentCaller["prompts"];
  return {
    prompts,
    ask: async ({ task, model, system, user, schema, maxTokens }: AgentRequest) => {
      const response = await send(`${address()}/chat/completions`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${key()}` },
        body: JSON.stringify({
          model: model.name, temperature: 0, max_tokens: maxTokens,
          messages: [{ role: "system", content: system }, { role: "user", content: user }],
          response_format: { type: "json_schema", json_schema: { name: task.replace(/-/g, "_"), strict: true, schema } },
          ...(model.thinking ? { chat_template_kwargs: { enable_thinking: true } } : {}),
        }),
        signal: AbortSignal.any([signal, AbortSignal.timeout(TIME_LIMIT_MS)]),
      });
      if (!response.ok) throw new ModelError(response.status, response.status === 429 ? Math.min(Math.max(Number(response.headers.get("retry-after")) || 12, 1), 30) * 1000 : 0);
      const answer = (await response.json()) as { choices?: { message?: { content?: string } }[] };
      // An answer cut off in the middle is no JSON, and the next model gets the question.
      return JSON.parse(answer.choices?.[0]?.message?.content ?? "");
    },
    after: async (e) => {
      if (signal.aborted) return "stop";
      // A model that needed all its time once will need it again.
      if (e instanceof SyntaxError || (e instanceof Error && e.name === "TimeoutError")) return "next";
      // The service counts by the minute, so a moment later there is room again.
      if (e instanceof ModelError && e.waitMs > 0) await new Promise((done) => setTimeout(done, e.waitMs));
      if (signal.aborted) return "stop";
      if (e instanceof ModelError && e.status < 500 && e.status !== 429) return e.status === 401 || e.status === 403 ? "stop" : "next";
      return "again";
    },
  };
}
