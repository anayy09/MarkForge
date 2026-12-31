"use client";

import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/cn";

/**
 * The one place a document is drawn.
 *
 * `sandbox` is empty on purpose, which is the strictest it can be. See `lib/preview.ts`.
 *
 * `fitWidth` scales a frame that has a natural width, a printed page, down to the space there
 * is. Scaling from outside means a change of window size redraws nothing.
 */
export function PreviewFrame({
  srcdoc,
  title,
  fitWidth,
  className,
}: {
  srcdoc: string;
  title: string;
  fitWidth?: number | undefined;
  className?: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);

  useEffect(() => {
    const el = box.current;
    if (!el || !fitWidth) {
      setScale(1);
      return;
    }
    const observer = new ResizeObserver(() => {
      if (el.clientWidth > 0) setScale(Math.min(1, el.clientWidth / fitWidth));
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [fitWidth]);

  return (
    <div ref={box} className={cn("min-h-0 flex-1 overflow-hidden", className)}>
      <iframe
        sandbox=""
        srcDoc={srcdoc}
        title={title}
        className="block border-0"
        style={{
          width: `${100 / scale}%`,
          height: `${100 / scale}%`,
          transform: `scale(${scale})`,
          transformOrigin: "0 0",
        }}
      />
    </div>
  );
}

/** Re-renders when the site's theme changes, for drawings that copy its colours. */
export function useThemeName(): string {
  const [name, setName] = useState("");
  useEffect(() => {
    const root = document.documentElement;
    const read = () => setName(root.dataset["theme"] ?? "");
    read();
    const observer = new MutationObserver(read);
    observer.observe(root, { attributes: true, attributeFilter: ["data-theme"] });
    return () => observer.disconnect();
  }, []);
  return name;
}
