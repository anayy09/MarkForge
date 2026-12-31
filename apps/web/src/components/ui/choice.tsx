"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { CaretDown, Check } from "@phosphor-icons/react";
import { cn } from "@/lib/cn";

const GAP = 6;
const EDGE = 12;

/**
 * One choice out of a few. The browser's own list cannot be styled, so this draws one, with the keys
 * people know from it: arrows, Home, End, Enter, Escape, and the first letters of a name.
 *
 * Focus never leaves the button, so losing it is all that has to be watched to close the list.
 */
export function Choice<T extends string>({
  id,
  label,
  value,
  options,
  onChange,
  className = "h-9 bg-track max-md:h-11",
}: {
  id?: string;
  /** Only where no visible label points at `id`. */
  label?: string;
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (value: T) => void;
  /** Its height and what it stands on. */
  className?: string;
}) {
  const listId = useId();
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const typed = useRef({ text: "", at: 0 });
  /** Which one is pointed at. Null while the list is closed. */
  const [active, setActive] = useState<number | null>(null);
  const [place, setPlace] = useState<CSSProperties>({});
  const isOpen = active !== null;
  const chosen = Math.max(0, options.findIndex((o) => o.value === value));

  const close = () => setActive(null);
  const choose = (index: number) => {
    close();
    const next = options[index];
    if (next && next.value !== value) onChange(next.value);
  };

  // In the top layer, so a sheet that scrolls cannot cut it off.
  useLayoutEffect(() => {
    if (!isOpen || !button.current || !list.current) return;
    list.current.showPopover?.();
    const at = button.current.getBoundingClientRect();
    const { offsetWidth: width, offsetHeight: height } = list.current;
    const below = window.innerHeight - at.bottom - GAP - EDGE;
    const above = at.top - GAP - EDGE;
    const isBelow = height <= below || below >= above;
    const shown = Math.min(height, isBelow ? below : above);
    setPlace({
      left: Math.max(EDGE, Math.min(at.right - Math.max(width, at.width), window.innerWidth - width - EDGE)),
      top: isBelow ? at.bottom + GAP : at.top - GAP - shown,
      minWidth: at.width,
      maxHeight: shown,
    });
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onMove = (e: Event) => {
      if (!list.current?.contains(e.target as Node)) setActive(null);
    };
    window.addEventListener("scroll", onMove, true);
    window.addEventListener("resize", onMove);
    return () => {
      window.removeEventListener("scroll", onMove, true);
      window.removeEventListener("resize", onMove);
    };
  }, [isOpen]);

  useEffect(() => {
    if (active !== null) list.current?.children[active]?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const find = (key: string): number => {
    const now = Date.now();
    typed.current = { text: (now - typed.current.at < 700 ? typed.current.text : "") + key.toLowerCase(), at: now };
    return options.findIndex((o) => o.label.toLowerCase().startsWith(typed.current.text));
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const last = options.length - 1;
    if (e.key === "Tab") {
      if (active !== null) choose(active);
      return;
    }
    if (e.key === "Escape") {
      if (active === null) return;
      close();
    } else if (e.key === "Enter" || e.key === " ") {
      if (active === null) setActive(chosen);
      else choose(active);
    } else if (e.key === "ArrowDown") setActive(active === null ? chosen : Math.min(last, active + 1));
    else if (e.key === "ArrowUp") setActive(active === null ? chosen : Math.max(0, active - 1));
    else if (e.key === "Home") setActive(0);
    else if (e.key === "End") setActive(last);
    else if (e.key.length === 1) {
      const found = find(e.key);
      if (found >= 0) setActive(found);
    } else return;
    // Also tells the sheet around it that this Escape was not meant for the sheet.
    e.preventDefault();
  };

  return (
    <>
      <button
        ref={button}
        id={id}
        type="button"
        role="combobox"
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={isOpen}
        aria-controls={isOpen ? listId : undefined}
        aria-activedescendant={isOpen ? `${listId}-${active}` : undefined}
        onClick={(e) => {
          // Safari does not focus a button that is clicked.
          e.currentTarget.focus();
          setActive(isOpen ? null : chosen);
        }}
        onKeyDown={onKeyDown}
        // Firefox clicks on the way up.
        onKeyUp={(e) => e.key === " " && e.preventDefault()}
        onBlur={close}
        className={cn(
          "inline-flex min-w-0 cursor-pointer items-center gap-2 rounded-full pl-4 pr-3 text-left font-semibold text-ink transition-[filter] hover:brightness-[0.97] dark:hover:brightness-110",
          className,
        )}
      >
        <span className="truncate">{options[chosen]?.label}</span>
        <CaretDown size={13} weight="bold" className={cn("ml-auto shrink-0 text-muted transition-transform duration-200", isOpen && "rotate-180")} />
      </button>
      {isOpen ? (
        <div
          ref={list}
          id={listId}
          role="listbox"
          aria-label={label ?? "Choices"}
          popover="manual"
          style={place}
          // Keeps the focus on the button.
          onMouseDown={(e) => e.preventDefault()}
          className="rise fixed inset-auto z-50 m-0 overflow-y-auto rounded-[20px] border-0 bg-sheet p-1.5 text-[15px] text-ink shadow-floating"
        >
          {options.map((o, i) => (
            <div
              key={o.value}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === chosen}
              onPointerMove={() => setActive(i)}
              onClick={() => choose(i)}
              className={cn(
                "flex min-h-9 cursor-pointer items-center gap-5 whitespace-nowrap rounded-[14px] px-3 max-md:min-h-11",
                i === active && "bg-track",
                i === chosen ? "font-semibold text-action" : "font-medium",
              )}
            >
              {o.label}
              <Check size={15} weight="bold" className={cn("ml-auto shrink-0", i !== chosen && "invisible")} />
            </div>
          ))}
        </div>
      ) : null}
    </>
  );
}
