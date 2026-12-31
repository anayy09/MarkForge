import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import { GeistMono } from "geist/font/mono";
import { themeScript } from "@/components/site/theme";
import { SCROLLBARS } from "@/lib/scrollbars";
import "./globals.css";

/** One family for everything but code, served from here and not from a font service. */
const figtree = localFont({
  src: "../../node_modules/@fontsource-variable/figtree/files/figtree-latin-wght-normal.woff2",
  weight: "300 900",
  variable: "--font-figtree",
  display: "swap",
  fallback: ["ui-sans-serif", "Segoe UI", "system-ui", "sans-serif"],
});

const TITLE = "MarkForge: turn AI answers and Markdown into Word files";
const DESCRIPTION =
  "Paste an AI answer or Markdown and download a Word file with real headings, tables and equations. Or open a Word file and get clean Markdown. Free, no account.";

export const metadata: Metadata = {
  metadataBase: new URL("https://markforge.app"),
  title: { default: TITLE, template: "%s | MarkForge" },
  description: DESCRIPTION,
  applicationName: "MarkForge",
  authors: [{ name: "MarkForge" }],
  openGraph: { title: TITLE, description: DESCRIPTION, type: "website" },
};

/** The light desk, for everyone. The theme button changes it with the theme. */
export const viewport: Viewport = { themeColor: "#eaf0fa", colorScheme: "light" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html
      lang="en"
      // Set by the inline script below before paint; React must not fight it on hydration.
      suppressHydrationWarning
      className={`${GeistMono.variable} ${figtree.variable}`}
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
        <style dangerouslySetInnerHTML={{ __html: SCROLLBARS }} />
      </head>
      <body className="min-h-dvh">
        <a
          href="#main"
          className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:rounded-full focus:bg-fill focus:px-5 focus:py-3 focus:text-on-fill"
        >
          Skip to content
        </a>
        {children}
      </body>
    </html>
  );
}
