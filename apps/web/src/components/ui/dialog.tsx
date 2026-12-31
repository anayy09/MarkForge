"use client";

import { useEffect, useRef, type ReactNode } from "react";

/**
 * A question over the page, on the platform's own element: it keeps the keyboard inside, closes on
 * Escape, and hides the page behind it from screen readers. Focus goes back to what opened it.
 */
export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const el = ref.current;
    const opener = document.activeElement;
    if (el && !el.open) {
      el.showModal();
      // The browser may pick a list that scrolls, and draw a box around all of it.
      if (!document.activeElement?.matches("button, input, textarea, a")) el.querySelector("h2")?.focus();
    }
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
      className="rise m-auto w-[calc(100%-2rem)] max-w-[490px] rounded-[32px] bg-sheet p-0 text-ink shadow-floating backdrop:bg-veil backdrop:backdrop-blur-[3px]"
    >
      <div className="p-7 sm:p-9">
        <h2 tabIndex={-1} className="text-[25px] outline-none font-extrabold leading-tight tracking-tight">{title}</h2>
        {children}
      </div>
    </dialog>
  );
}
