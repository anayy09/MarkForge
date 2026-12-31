import { ArrowRight } from "@phosphor-icons/react/dist/ssr";
import { Eyebrow } from "@/components/ui/primitives";
import type { Baselines } from "@/lib/data";
import { Reveal, Section } from "@/components/landing/reveal";
import { DOCS } from "@/lib/links";

const LABELS: [keyof Omit<Baselines["entries"][number], "fixture" | "loop" | "census">, string][] = [
  ["structural", "Structure kept"],
  ["textSensitive", "Text and spacing kept"],
  ["textInsensitive", "Text kept"],
  ["tableF1", "Tables kept"],
  ["tableContentF1", "Table contents kept"],
  ["spanF1", "Bold, links and code kept"],
];

/** The averages, followed at the same size by the two cases that the averages would hide. */
export function Measured({ baselines }: { baselines: Baselines }) {
  const n = baselines.entries.length;
  const mean = (k: (typeof LABELS)[number][0]) =>
    (baselines.entries.reduce((sum, e) => sum + e[k], 0) / n) * 100;

  const sorted = [...baselines.entries].sort((a, b) => a.structural - b.structural);
  const floor = sorted.find((e) => e.structural > 0);
  const zero = baselines.entries.find((e) => e.loop === "scan->md" && e.structural === 0);

  return (
    <Section className="rule-t py-16 lg:py-24">
      <Reveal>
        <Eyebrow>Measured, not claimed</Eyebrow>
        <h2 className="display max-w-[22ch] text-3xl text-ink md:text-[2.75rem]">
          {n} test conversions, scored on every change.
        </h2>
        <p className="mt-5 max-w-prose text-[15px] leading-relaxed text-ink-muted">
          Each document is converted and read back, and the two are compared. A change to MarkForge
          that lowers a score does not go out. These are averages; the two hardest cases are below
          them.
        </p>
      </Reveal>

      <Reveal delay={0.06}>
        <dl className="mt-12 grid grid-cols-2 gap-x-6 gap-y-8 sm:grid-cols-3 lg:grid-cols-6">
          {LABELS.map(([key, label]) => (
            <div key={key}>
              <dd className="font-mono text-3xl tabular-nums tracking-tight text-ink md:text-4xl">
                {mean(key).toFixed(1)}
                <span className="text-lg text-ink-faint">%</span>
              </dd>
              <dt className="mt-1.5 text-[12px] leading-snug text-ink-muted">{label}</dt>
            </div>
          ))}
        </dl>
      </Reveal>

      <Reveal delay={0.1}>
        <div className="mt-14 grid gap-8 border-t border-rule pt-10 md:grid-cols-2 md:gap-14">
          {floor ? (
            <Outlier
              value={`${(floor.structural * 100).toFixed(1)}%`}
              title={floor.fixture}
              loop={floor.loop}
              body="The lowest score with any text at all. A PDF does not store lists, so lists that went into one come back as paragraphs."
            />
          ) : null}
          {zero ? (
            <Outlier
              value="0.0%"
              title={zero.fixture}
              loop={zero.loop}
              body="A scanned page is a picture. Without text recognition there is nothing to read, so it scores zero, and it is counted in the averages."
            />
          ) : null}
        </div>

        <a
          href={DOCS.fidelity}
          target="_blank"
          rel="noreferrer noopener"
          className="mt-10 inline-flex items-center gap-2 text-[13px] text-accent underline-offset-4 hover:underline"
        >
          All {n} results
          <ArrowRight size={13} />
        </a>
      </Reveal>
    </Section>
  );
}

function Outlier({
  value,
  title,
  loop,
  body,
}: {
  value: string;
  title: string;
  loop: string;
  body: string;
}) {
  return (
    <div>
      <div className="font-mono text-4xl tabular-nums tracking-tight text-accent">{value}</div>
      <div className="mt-2 font-mono text-[12px] text-ink">
        {title} <span className="text-ink-faint">{loop}</span>
      </div>
      <p className="mt-2.5 max-w-prose text-[12.5px] leading-relaxed text-ink-muted">{body}</p>
    </div>
  );
}
