import { Closing } from "@/components/landing/closing";
import { CompileBand } from "@/components/landing/compile-band";
import { DiagnosticsExample } from "@/components/landing/diagnostics-example";
import { Hero } from "@/components/landing/hero";
import { Measured } from "@/components/landing/measured";
import { getAgentifyExample, getBaselines, getExamples } from "@/lib/data";

/**
 * Conversion first, because it is what people arrive for. Compiling agent context is a second
 * tool for a smaller audience and comes after the case for the first one is made.
 *
 * Every figure and every quoted line below was generated at build time by the real engine, from
 * `getExamples`, `getBaselines` and `getAgentifyExample`.
 */
export default function Home() {
  const examples = getExamples();
  const asHtml = examples["mergedCellsAsHtml"];
  const flattened = examples["mergedCellsFlattened"];

  return (
    <>
      <Hero />
      {asHtml && flattened ? (
        <DiagnosticsExample asHtml={asHtml} flattened={flattened} />
      ) : null}
      <CompileBand example={getAgentifyExample()} />
      <Measured baselines={getBaselines()} />
      <Closing />
    </>
  );
}
