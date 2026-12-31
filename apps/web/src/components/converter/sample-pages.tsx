import { cn } from "@/lib/cn";

/**
 * One document in three styles, drawn by hand with the measures of the real ones, so that the
 * first screen shows what the site makes before anything has loaded.
 */
export function SamplePages() {
  return (
    <div aria-hidden className="relative mx-auto mt-10 h-[330px] max-w-[1180px] overflow-x-visible overflow-y-clip sm:mt-12 sm:h-[400px]">
      <SamplePage look="academic" className="absolute left-[2%] top-[70px] w-[520px] origin-bottom -rotate-[5deg] max-lg:hidden" />
      <SamplePage look="template" className="absolute right-[2%] top-[70px] w-[520px] origin-bottom rotate-[5deg] max-lg:hidden" />
      <SamplePage look="report" className="moves-page absolute left-1/2 top-5 w-[min(580px,calc(100%-32px))] -translate-x-1/2 shadow-floating" />
    </div>
  );
}

type Look = "report" | "academic" | "template";

const INK: Record<Look, string> = {
  report: "[--h:#1f3864] [--fill:#dce6f2] dark:[--h:#9cc2ff] dark:[--fill:#303030] font-[Calibri,Carlito,var(--font-figtree),sans-serif]",
  academic: "[--h:#1a1d21] [--fill:transparent] dark:[--h:#ececec] font-['Times_New_Roman',Tinos,serif]",
  template:
    "[--h:#0c6b62] [--fill:#d8efeb] dark:[--h:#7fd6ca] dark:[--fill:#24302e] border-t-[26px] border-[#0c6b62] dark:border-[#2c9486] font-[Calibri,Carlito,var(--font-figtree),sans-serif]",
};

function SamplePage({ look, className }: { look: Look; className: string }) {
  const isPlain = look === "academic";
  const cell = cn("border-[#bfc9d9] px-2.5 py-1.5 text-right first:text-left dark:border-[#4a4a4a]", isPlain ? "border-b" : "border");
  return (
    <div
      className={cn(
        "h-[880px] rounded-md bg-white p-8 text-left text-[15.5px] leading-[1.36] text-[#1a1d21] shadow-raised dark:bg-[#212121] dark:text-[#ececec] sm:px-[70px] sm:py-[58px]",
        INK[look],
        className,
      )}
    >
      <p className={cn("text-[27px] font-bold leading-tight text-[var(--h)]", isPlain && "text-center")}>Quarterly report</p>
      <p className="mt-2">Sales grew <b>12%</b> this quarter.</p>
      <p className="mt-5 text-[19px] font-bold text-[var(--h)]">Results</p>
      <table className={cn("mt-2 w-full border-collapse", isPlain && "border-y-2 border-current")}>
        <tbody>
          <tr className="bg-[var(--fill)] font-bold">
            <td className={cell}>Region</td><td className={cell}>Sales</td><td className={cell}>Change</td>
          </tr>
          <tr><td className={cell}>North</td><td className={cell}>1,204</td><td className={cell}>+8%</td></tr>
          <tr><td className={cell}>South</td><td className={cell}>980</td><td className={cell}>+17%</td></tr>
        </tbody>
      </table>
      <ol className="mt-3 list-decimal pl-7">
        <li>Agree the budget</li>
        <li>
          Hire two people
          <ul className="list-disc pl-5"><li>one designer</li><li>one engineer</li></ul>
        </li>
      </ol>
      <p className="mt-3 pl-3">☑ Draft</p>
      <p className="pl-3">☐ Review</p>
    </div>
  );
}
