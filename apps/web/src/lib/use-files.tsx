"use client";

import { useRef, type ReactNode } from "react";
import { fromInput, type Picked } from "@/lib/files";

/** The two file pickers, as functions to call and hidden inputs to put somewhere on the page. */
export function useFiles(accept: string, onFiles: (files: Picked[]) => void) {
  const files = useRef<HTMLInputElement>(null);
  const folder = useRef<HTMLInputElement>(null);
  const input = {
    type: "file",
    multiple: true,
    tabIndex: -1,
    "aria-hidden": true,
    className: "hidden",
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => {
      onFiles(fromInput(e.target.files));
      e.target.value = "";
    },
  } as const;

  const inputs: ReactNode = (
    <>
      <input ref={files} accept={accept} {...input} />
      {/* Not in React's types. Every browser implements the prefixed spelling. */}
      <input ref={folder} {...input} {...({ webkitdirectory: "" } as Record<string, string>)} />
    </>
  );
  return {
    inputs,
    openFiles: () => files.current?.click(),
    openFolder: () => folder.current?.click(),
  };
}
