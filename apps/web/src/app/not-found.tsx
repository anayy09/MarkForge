import Link from "next/link";
import { SiteNav } from "@/components/site/nav";
import { buttonClass } from "@/components/ui/button";

export default function NotFound() {
  return (
    <div className="flex min-h-dvh flex-col">
      <SiteNav />
      <main id="main" className="grid flex-1 place-content-center justify-items-center px-4 pb-32 text-center">
        <h1 className="headline text-[36px] sm:text-[52px]">This page does not exist</h1>
        <Link href="/" className={buttonClass("main", "mt-8 min-h-12 px-6")}>Go to the converter</Link>
      </main>
    </div>
  );
}
