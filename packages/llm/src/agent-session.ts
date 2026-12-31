import type { AgentCaller } from "./agent-rules.js";
import { loadPrompt } from "./prompts.js";
import { digestOf, type LlmSession } from "./session.js";
import { LlmCallFailed } from "./structured.js";

/** The agent files feature over a session: with its cache, its budget and its offline mode. */
export function agentCaller(session: LlmSession): AgentCaller {
  const prompts = { "agent-rules": loadPrompt("agent-rules", "v1"), "agent-rules-review": loadPrompt("agent-rules-review", "v1"), "agent-rules-harm": loadPrompt("agent-rules-harm", "v1") };
  return {
    prompts: { find: prompts["agent-rules"], review: prompts["agent-rules-review"], harm: prompts["agent-rules-harm"] },
    ask: async ({ task, model, user, schema, maxTokens, about }) =>
      (await session.structured({ task, role: "strong", model, prompt: prompts[task], user, schema, inputDigest: digestOf({ user }), inputPreview: about, maxTokens })).value,
    after: async (e) => {
      if (!(e instanceof LlmCallFailed) || e.reason === "budget" || e.reason === "disabled") return "stop";
      // Its limit is counted by the minute.
      if (/\b429\b/.test(e.message)) await new Promise((done) => setTimeout(done, 15_000));
      return e.reason === "transport" ? "again" : "next";
    },
  };
}
