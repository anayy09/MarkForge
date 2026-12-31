"use client";

import { useEffect, useRef, type ReactNode } from "react";

/**
 * A modal, on the platform's own element: it keeps the keyboard inside, closes on Escape, and
 * hides the page behind it from screen readers. Focus goes back to whatever opened it.
 */
export function Dialog({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const el = ref.current;
    const opener = document.activeElement;
    if (el && !el.open) el.showModal();
    return () => {
      el?.close();
      // The element is gone from the page by now, so it cannot give focus back by itself.
      if (opener instanceof HTMLElement) opener.focus();
    };
  }, []);

  return (
    <dialog
      ref={ref}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="m-auto w-[calc(100%-2rem)] max-w-lg rounded-panel border border-rule bg-surface p-0 text-ink shadow-[0_24px_60px_-12px_rgb(var(--shadow-tint)/0.22)] backdrop:bg-ink/25 backdrop:backdrop-blur-sm"
    >
      <div className="p-6">
        <h2 className="text-[15px] font-medium text-ink">{title}</h2>
        {children}
      </div>
    </dialog>
  );
}
