import type { Metadata } from "next";
import { Workbench } from "@/components/forge/workbench";
import { getFlavors, getSamples } from "@/lib/data";

export const metadata: Metadata = {
  title: "Convert",
  description:
    "Paste Markdown or drop a Word file, see the result, and download it. Tables, equations and pictures included, and neither is uploaded.",
};

/**
 * Read at build time and handed down as props, so the workbench has its vocabulary before it
 * renders. Fetching the flavour list at runtime would put a loading state in front of data
 * that has been known since the build.
 */
export default function ForgePage() {
  return <Workbench flavors={getFlavors()} samples={getSamples()} />;
}
