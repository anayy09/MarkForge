import type { Picked } from "@/lib/files";

/**
 * What the home page passes to the converter: files dropped on it, or the text typed in its
 * example. Kept in memory for the one navigation between the two pages, and gone after it.
 */
export type Handoff = { files: Picked[] } | { text: string };

let waiting: Handoff | null = null;

export function handOff(what: Handoff): void {
  waiting = what;
}

export function takeHandoff(): Handoff | null {
  const what = waiting;
  waiting = null;
  return what;
}
