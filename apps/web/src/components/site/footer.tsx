import { DOCS, REPO_URL } from "@/lib/links";

/**
 * One line.
 *
 * This was three columns of nine links, which is a site map for a site with three pages. A
 * footer that size is a navigation surface, and a navigation surface at the bottom of a page
 * is where links go to be scrolled past. What survives is the licence, the source, and the
 * two pages someone might want after using it: where to report a problem, and the known limits.
 */
const LINKS = [
  { label: "Source code", href: REPO_URL },
  { label: "Report a problem", href: `${REPO_URL}/issues/new` },
  { label: "Known limits", href: DOCS.limits },
];

export function SiteFooter() {
  return (
    <footer className="rule-t mt-20">
      <div className="mx-auto flex max-w-[1400px] flex-col gap-3 px-5 py-8 sm:flex-row sm:items-center lg:px-8">
        <p className="text-[12px] text-ink-faint">Free and open source, under the Apache 2.0 licence.</p>
        <nav className="flex items-center gap-5 sm:ml-auto">
          {LINKS.map((link) => (
            <a
              key={link.label}
              href={link.href}
              target="_blank"
              rel="noreferrer noopener"
              className="text-[12px] text-ink-muted transition-colors hover:text-accent"
            >
              {link.label}
            </a>
          ))}
        </nav>
      </div>
    </footer>
  );
}
