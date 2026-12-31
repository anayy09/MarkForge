"use client";

import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/cn";
import { SCROLLBARS } from "@/lib/scrollbars";

/**
 * The one place a document is drawn.
 *
 * `sandbox` is empty on purpose, which is the strictest it can be. See `lib/preview.ts`.
 *
 * `pageWidth` is for a printed page: it is scaled from outside to the width there is, times
 * `zoom`, so neither a new window size nor zooming draws anything again. A page wider than its
 * room scrolls inside the frame.
 */
export function PreviewFrame({
  srcdoc,
  title,
  pageWidth,
  zoom = 1,
  css,
  className,
}: {
  srcdoc: string;
  title: string;
  pageWidth?: number | undefined;
  zoom?: number;
  /** Rules added after the document's own, for where it is shown and not for what it is. */
  css?: string | undefined;
  className?: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(0);

  useEffect(() => {
    const el = box.current;
    if (!el || !pageWidth) return;
    const observer = new ResizeObserver(() => el.clientWidth > 0 && setRoom(el.clientWidth));
    observer.observe(el);
    return () => observer.disconnect();
  }, [pageWidth]);

  const scale = pageWidth && room ? Math.min(1, room / pageWidth) * zoom : 1;
  return (
    <div ref={box} className={cn("min-h-0 flex-1 overflow-hidden", className)}>
      <iframe
        sandbox=""
        srcDoc={srcdoc.replace("</head>", () => `<style>${SCROLLBARS}${css ?? ""}</style></head>`)}
        title={title}
        style={{
          display: "block",
          border: 0,
          // A frame lets the desk show around its page only where both say the same scheme.
          ...(pageWidth ? { colorScheme: "light" } : {}),
          width: `${100 / scale}%`,
          height: `${100 / scale}%`,
          transform: scale === 1 ? undefined : `scale(${scale})`,
          transformOrigin: "0 0",
        }}
      />
    </div>
  );
}
