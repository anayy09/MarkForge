"use client";

import type { OutputFormat, Settings } from "@/lib/formats";

/**
 * What this page remembers, all of it on the user's own device.
 *
 * Every read is guarded: storage can be full, switched off, or hold what an older version of the
 * page wrote, and none of those is a reason for the converter not to open.
 */

const DRAFT = "markforge-draft";
const SETTINGS = "markforge-settings";

/** Browsers allow about five million characters for the whole site. */
export const MAX_DRAFT_CHARS = 1_500_000;

export interface Draft {
  name: string;
  from: "md" | "html";
  text: string;
  to?: OutputFormat;
}

function read<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function write(key: string, value: unknown): boolean {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export function loadDraft(): Draft | null {
  const d = read<Draft>(DRAFT);
  return d && typeof d.text === "string" && typeof d.name === "string" && d.text ? d : null;
}

/** False when the text is too long to keep, in which case the older copy is dropped too. */
export function saveDraft(draft: Draft): boolean {
  if (draft.text.length <= MAX_DRAFT_CHARS && write(DRAFT, draft)) return true;
  clearDraft();
  return false;
}

export function clearDraft(): void {
  try {
    localStorage.removeItem(DRAFT);
  } catch {
    // Storage is switched off, so there is nothing to clear.
  }
}

/**
 * Whether this tab was showing a document. Reloading comes back to it, while a new visit starts at
 * the beginning and offers the document instead.
 */
export function isWorking(): boolean {
  try {
    return sessionStorage.getItem("markforge-working") === "yes";
  } catch {
    return false;
  }
}

export function setWorking(on: boolean): void {
  try {
    if (on) sessionStorage.setItem("markforge-working", "yes");
    else sessionStorage.removeItem("markforge-working");
  } catch {
    // Storage is switched off, so a reload starts at the beginning.
  }
}

export const saveSettings = (s: Settings): boolean => write(SETTINGS, s);

/** Saved settings laid over the defaults, field by field, so an unknown field is ignored. */
export function loadSettings(defaults: Settings, flavors: readonly string[]): Settings {
  const saved = read<Partial<Settings>>(SETTINGS);
  if (!saved) return defaults;
  const merged = mergeKnown(defaults, saved);
  // A flavour that this version no longer offers.
  return flavors.includes(merged.markdown.flavor) ? merged : { ...merged, markdown: defaults.markdown };
}

export function mergeKnown<T extends object>(defaults: T, saved: unknown): T {
  if (typeof saved !== "object" || saved === null) return defaults;
  const out: Record<string, unknown> = { ...(defaults as Record<string, unknown>) };
  for (const [key, base] of Object.entries(defaults)) {
    const value = (saved as Record<string, unknown>)[key];
    if (typeof base === "object" && base !== null) out[key] = mergeKnown(base as object, value);
    else if (typeof value === typeof base) out[key] = value;
  }
  return out as T;
}

/* ---------------------------------------------------------------------- the user's template
 *
 * A Word file, so it goes in IndexedDB: localStorage holds text only and would need it spelled
 * as base64 within the same small allowance as the draft.
 */

export interface Template {
  name: string;
  bytes: Uint8Array;
}

function store<T>(mode: IDBTransactionMode, act: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open("markforge", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("files");
    open.onerror = () => reject(open.error ?? new Error("Storage is not available."));
    open.onsuccess = () => {
      const db = open.result;
      const request = act(db.transaction("files", mode).objectStore("files"));
      request.onsuccess = () => {
        resolve(request.result);
        db.close();
      };
      request.onerror = () => {
        reject(request.error ?? new Error("Storage is not available."));
        db.close();
      };
    };
  });
}

export async function loadTemplate(): Promise<Template | null> {
  try {
    return (await store("readonly", (s) => s.get("template") as IDBRequest<Template | undefined>)) ?? null;
  } catch {
    return null;
  }
}

/** False when the browser would not keep it. The template still works until the page closes. */
export async function saveTemplate(template: Template): Promise<boolean> {
  try {
    await store("readwrite", (s) => s.put(template, "template"));
    return true;
  } catch {
    return false;
  }
}

export async function removeTemplate(): Promise<void> {
  try {
    await store("readwrite", (s) => s.delete("template"));
  } catch {
    // Nothing could have been stored either.
  }
}

export async function forgetEverything(): Promise<void> {
  clearDraft();
  try {
    localStorage.removeItem(SETTINGS);
  } catch {
    // See clearDraft.
  }
  await removeTemplate();
}
