"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/cn";

/** A sheet that opens over the page. A click elsewhere or Escape closes it, and focus goes back. */
export function Popover({
  label,
  onClose,
  className,
  children,
}: {
  label: string;
  onClose: () => void;
  className?: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  // Before anything inside takes the focus.
  const [opener] = useState(() => (typeof document === "undefined" ? null : document.activeElement));
  useEffect(() => {
    close.current = onClose;
  });

  useEffect(() => {
    ref.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) close.current();
    };
    const onPointer = (e: PointerEvent) => {
      const target = e.target as Element;
      // The button that opened it closes it by itself; closing here as well would open it again.
      if (!ref.current?.contains(target) && !(opener instanceof Element && opener.contains(target))) close.current();
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    // A click inside the preview's frame reaches this page only as a loss of focus.
    const onBlur = () => {
      if (document.activeElement?.tagName === "IFRAME") close.current();
    };
    window.addEventListener("blur", onBlur);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer);
      window.removeEventListener("blur", onBlur);
      if (opener instanceof HTMLElement && document.activeElement === document.body) opener.focus();
    };
  }, [opener]);

  return (
    <div
      ref={ref}
      role="dialog"
      aria-label={label}
      tabIndex={-1}
      className={cn("rise z-40 rounded-[28px] bg-sheet text-ink shadow-floating outline-none", className)}
    >
      {children}
    </div>
  );
}
