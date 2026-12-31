"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ThemeToggle } from "@/components/site/theme";
import { cn } from "@/lib/cn";

const PAGES = [
  { href: "/", label: "Converter" },
  { href: "/agents", label: "AI agent files", short: "Agents" },
  { href: "/help", label: "Help" },
];

/** Said by the logo, for the converter, which is on the same page and would not hear a link. */
export const HOME_EVENT = "markforge:home";

export function SiteNav() {
  const path = usePathname();
  const home = () => {
    if (path === "/") window.dispatchEvent(new Event(HOME_EVENT));
  };

  return (
    <header className="relative z-20 flex h-[76px] shrink-0 items-center gap-1 px-4 sm:px-7 max-sm:h-16">
      <Link href="/" onClick={home} className="mr-1 flex min-h-11 items-center text-[20px] font-extrabold tracking-tight sm:mr-4">
        MarkForge
      </Link>
      <nav aria-label="Pages" className="flex items-center">
        {PAGES.map((p) => (
          <Link
            key={p.href}
            href={p.href}
            aria-current={path === p.href ? "page" : undefined}
            className={cn(
              "flex min-h-11 items-center rounded-full px-2.5 text-[15px] transition-colors sm:px-4 sm:text-base",
              path === p.href ? "bg-sheet font-semibold text-ink max-sm:hidden" : "font-medium text-muted hover:text-ink",
            )}
          >
            {p.short ? (
              <>
                <span className="sm:hidden">{p.short}</span>
                <span className="max-sm:hidden">{p.label}</span>
              </>
            ) : (
              p.label
            )}
          </Link>
        ))}
      </nav>
      <div className="ml-auto">
        <ThemeToggle />
      </div>
    </header>
  );
}
