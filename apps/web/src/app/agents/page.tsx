import type { Metadata } from "next";
import { AgentFiles } from "@/components/agents/agent-files";
import { getAgentifySample, getTargets } from "@/lib/data";

export const metadata: Metadata = {
  title: "Make AGENTS.md and CLAUDE.md from your documents",
  description:
    "Add your project documents and get the AGENTS.md and CLAUDE.md files that AI coding tools read, with every line linked to where it came from. Your files stay on your device.",
};

/**
 * Stub profiles are left out here and not in the page: each is a full profile, and they exist to
 * show how a vendor is added (ADR-0013), with conventions nobody has checked.
 */
export default function AgentsPage() {
  return <AgentFiles targets={getTargets().filter((t) => t.tier !== "stub")} sample={getAgentifySample()} />;
}
