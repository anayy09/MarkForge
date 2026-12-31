import type { ButtonHTMLAttributes, ReactNode, Ref } from "react";
import { cn } from "@/lib/cn";

type Look = "main" | "soft" | "plain";

const LOOK: Record<Look, string> = {
  main: "bg-fill text-on-fill hover:brightness-110",
  soft: "bg-track text-ink hover:brightness-[0.97] dark:hover:brightness-125",
  plain: "text-ink hover:bg-track",
};

/** The shape of every button, also for a link that has to look like one. */
export const buttonClass = (look: Look = "plain", className?: string): string =>
  cn(
    "inline-flex min-h-11 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-full px-[18px] font-semibold",
    "transition-[background-color,filter,transform] duration-150 active:scale-[0.98]",
    "disabled:pointer-events-none disabled:opacity-45",
    LOOK[look],
    className,
  );

export function Button({
  look = "plain",
  className,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { look?: Look; ref?: Ref<HTMLButtonElement> }) {
  return <button type="button" className={buttonClass(look, className)} {...rest} />;
}

export function IconButton({
  label,
  className,
  children,
  ...rest
}: Omit<ButtonHTMLAttributes<HTMLButtonElement>, "aria-label"> & { label: string; ref?: Ref<HTMLButtonElement> }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={cn(
        "grid h-11 w-11 shrink-0 place-items-center rounded-full text-ink transition-colors hover:bg-track",
        "disabled:pointer-events-none disabled:opacity-45",
        className,
      )}
      {...rest}
    >
      {children}
    </button>
  );
}

/** A few choices of which one holds. */
export function Segments<T extends string>({
  label,
  value,
  options,
  onChange,
  className,
}: {
  label: string;
  value: T;
  options: readonly { value: T; label: ReactNode }[];
  onChange: (value: T) => void;
  className?: string;
}) {
  return (
    <div role="group" aria-label={label} className={cn("flex rounded-full bg-track p-1", className)}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={value === o.value}
          onClick={() => onChange(o.value)}
          className={cn(
            "flex-1 whitespace-nowrap rounded-full px-4 py-1.5 font-semibold transition-colors max-md:min-h-11",
            value === o.value
              ? "bg-picked text-action shadow-[0_1px_4px_rgb(20_40_80/0.16)] dark:shadow-none"
              : "text-muted hover:text-ink",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** One short fact, floating over the desk. */
export const pillClass =
  "inline-flex min-h-9 items-center gap-2 rounded-full bg-sheet px-4 text-[15px] font-semibold shadow-raised";
