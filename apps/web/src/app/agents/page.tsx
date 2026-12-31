import type { Metadata } from "next";
import { AgentFiles } from "@/components/agents/agent-files";
import { getExampleProject, getTargets } from "@/lib/data";

export const metadata: Metadata = {
  title: "Make AGENTS.md from your own project",
  description:
    "Choose your project and get a short AGENTS.md for AI coding tools. Every rule is shown beside the words it came from, and you decide what goes in.",
};

/**
 * Stub profiles are left out here and not in the page: each is a full profile, and they exist to
 * show how a vendor is added (ADR-0013), with conventions nobody has checked.
 */
export default function AgentsPage() {
  return <AgentFiles targets={getTargets().filter((t) => t.tier !== "stub")} example={getExampleProject()} />;
}
