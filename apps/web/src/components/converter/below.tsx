import Link from "next/link";
import { buttonClass } from "@/components/ui/button";

const TEXT = `| Region | Sales |
| ------ | ----: |
| North  | 1,204 |
| South  |   980 |

$$\\frac{b - a}{a}$$

- [x] Draft`;

/** What the converter does, for whoever scrolls before trying it. */
export function Below() {
  return (
    <section className="relative z-10 bg-sheet px-5 py-14 sm:py-20">
      <div className="mx-auto grid max-w-[1120px] grid-cols-[minmax(0,1fr)] items-center gap-12 lg:grid-cols-[400px_1fr] lg:gap-[70px]">
        <div>
          <h2 className="headline text-[30px] sm:text-[38px]">Your text goes in. A real document comes out.</h2>
          <p className="mt-4 text-[18px] text-muted">
            Tables, checkboxes, footnotes, code, pictures and equations become the real thing in Word. Pick a style, or
            use your company&apos;s own template.
          </p>
          <Link href="/agents" className={buttonClass("soft", "mt-7 max-w-full shrink py-2.5 text-left")}>
            <span className="whitespace-normal">For developers: make AGENTS.md and CLAUDE.md</span>
          </Link>
        </div>
        <div className="flex min-w-0 max-sm:flex-col sm:relative sm:h-[340px]">
          <pre className="overflow-x-auto rounded-3xl bg-desk p-6 font-mono text-[14px] leading-[1.7] sm:absolute sm:left-0 sm:top-5 sm:w-[340px] dark:bg-track">{TEXT}</pre>
          <div className="rounded-3xl bg-white p-9 text-[17px] text-[#1a1d21] shadow-floating max-sm:-mt-6 max-sm:ml-8 sm:absolute sm:right-0 sm:top-0 sm:w-[360px] dark:bg-[#212121] dark:text-[#ececec]">
            <table className="w-full border-collapse [&_td:last-child]:text-right [&_td]:border [&_td]:border-[#bfc9d9] [&_td]:px-3 [&_td]:py-1.5 dark:[&_td]:border-[#4a4a4a]">
              <tbody>
                <tr className="bg-[#dce6f2] font-bold dark:bg-[#303030]"><td>Region</td><td>Sales</td></tr>
                <tr><td>North</td><td>1,204</td></tr>
                <tr><td>South</td><td>980</td></tr>
              </tbody>
            </table>
            <p className="mt-7 text-center font-['Cambria_Math',Cambria,Georgia,serif] text-[24px] italic">
              <span className="inline-block">
                <span className="block border-b-[1.5px] border-current px-2">b − a</span>
                <span className="block">a</span>
              </span>
            </p>
            <p className="mt-6">☑ Draft</p>
          </div>
        </div>
      </div>
    </section>
  );
}
