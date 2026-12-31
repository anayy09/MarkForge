"use client";

import { useId, type ReactNode } from "react";
import { Choice } from "@/components/ui/choice";
import { cn } from "@/lib/cn";

/** A name on the left, its control on the right, and one line below when the name is not enough. */
function Row({ id, label, help, children }: { id: string; label: string; help?: string | undefined; children: ReactNode }) {
  return (
    <div>
      <div className="flex min-h-12 items-center justify-between gap-4 max-md:min-h-[54px]">
        <label htmlFor={id} className="flex min-h-11 flex-1 cursor-pointer items-center">
          {label}
        </label>
        {children}
      </div>
      {help ? <p className="-mt-1.5 mb-1.5 max-w-[38ch] text-[14px] leading-snug text-muted">{help}</p> : null}
    </div>
  );
}

export function Select<T extends string>({
  label,
  help,
  value,
  options,
  onChange,
}: {
  label: string;
  help?: string | undefined;
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  const id = useId();
  return (
    <Row id={id} label={label} help={help}>
      <Choice id={id} value={value} options={options} onChange={onChange} />
    </Row>
  );
}

export function Switch({
  label,
  help,
  checked,
  onChange,
}: {
  label: string;
  help?: string | undefined;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  const id = useId();
  return (
    <Row id={id} label={label} help={help}>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={cn(
          "relative h-7 w-12 shrink-0 rounded-full transition-colors before:absolute before:-inset-2 before:content-['']",
          checked ? "bg-fill" : "bg-control",
        )}
      >
        <span
          className={cn(
            "absolute left-[3px] top-[3px] h-[22px] w-[22px] rounded-full bg-white transition-transform",
            checked && "translate-x-5",
          )}
        />
      </button>
    </Row>
  );
}

export function TextField({
  label,
  help,
  value,
  onChange,
}: {
  label: string;
  help?: string | undefined;
  value: string;
  onChange: (value: string) => void;
}) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="mt-1.5 h-11 w-full rounded-2xl border border-control bg-transparent px-4 text-ink"
      />
      {help ? <p className="mt-1 text-[14px] leading-snug text-muted">{help}</p> : null}
    </div>
  );
}
