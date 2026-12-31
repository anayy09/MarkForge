"use client";

import { useEffect, useState } from "react";
import { MoonStars, Sun } from "@phosphor-icons/react";
import { IconButton } from "@/components/ui/button";

const STORAGE_KEY = "markforge-theme";

const BAR = { light: "#eaf0fa", dark: "#171717" } as const;

/**
 * Runs before React, inline in <head>, so that the page never paints in the wrong theme first.
 *
 * Everyone starts in light. Dark is only for those who chose it here, with the button, and what
 * the browser or the system prefers is never asked.
 */
export const themeScript = `(function(){var d=false;try{
d=localStorage.getItem(${JSON.stringify(STORAGE_KEY)})==="dark";
}catch(e){}document.documentElement.setAttribute("data-theme",d?"dark":"light");})();`;

/** The bar of a phone's browser, which takes its colour from the page. */
function colourBar(theme: "light" | "dark"): void {
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", BAR[theme]);
  document.querySelector('meta[name="color-scheme"]')?.setAttribute("content", theme);
}

export function ThemeToggle() {
  /** Null until the page knows, so the button never shows the wrong picture. */
  const [isDark, setIsDark] = useState<boolean | null>(null);
  useEffect(() => {
    const theme = document.documentElement.dataset["theme"] === "dark" ? "dark" : "light";
    setIsDark(theme === "dark");
    colourBar(theme);
  }, []);

  const change = () => {
    const next = isDark ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", next);
    setIsDark(next === "dark");
    colourBar(next);
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // Storage is switched off. The choice holds until the page is closed.
    }
  };

  return (
    <IconButton label={isDark ? "Use the light theme" : "Use the dark theme"} onClick={change}>
      {isDark === null ? null : isDark ? <Sun size={20} /> : <MoonStars size={20} />}
    </IconButton>
  );
}
