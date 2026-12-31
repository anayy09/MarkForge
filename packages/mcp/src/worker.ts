/** Runs tool calls in a separate process. Started by `serve`, which holds the limits. */
import { answerJobs } from "@markforge/core/node";
import { callTool, type ToolContext } from "./tools.js";

export interface Job {
  name: string;
  args: Record<string, unknown>;
  ctx: ToolContext;
}

answerJobs<Job>(({ name, args, ctx }) => callTool(name, args, ctx));
