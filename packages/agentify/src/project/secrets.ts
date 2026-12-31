/**
 * What must not leave the device, and what nobody can see.
 *
 * Runs before a file is shown to a model, and again over every finished line.
 */
import type { ProjectFile } from "./rules.js";

export interface Removed {
  path: string;
  line: number;
  what: string;
}

const GONE = "[removed]";

/** Shapes that belong to one kind of key each. */
const KEYS: readonly (readonly [string, RegExp])[] = [
  ["a private key", /-----BEGIN [A-Z ]*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY(?: BLOCK)?-----|$)/g],
  ["an API key", /\b(?:sk|pk|rk)[-_](?:live|test|proj|ant|or|svcacct)?[-_]?[A-Za-z0-9_-]{16,}/g],
  ["a GitHub token", /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})/g],
  ["a GitLab token", /\bglpat-[A-Za-z0-9_-]{16,}/g],
  ["an AWS key", /\b(?:AKIA|ASIA|AGPA|AIDA|AROA)[0-9A-Z]{12,}\b/g],
  ["a Slack token", /\bxox[abeoprs]-[A-Za-z0-9-]{10,}/g],
  ["a webhook address", /https:\/\/(?:hooks\.slack\.com\/(?:services|workflows)|discord(?:app)?\.com\/api\/webhooks|[\w.-]*webhook\.office\.com)\/[^\s"'`)<>]+/g],
  ["a Google key", /\bAIza[A-Za-z0-9_-]{30,}/g],
  ["an npm token", /\bnpm_[A-Za-z0-9]{30,}/g],
  ["a PyPI token", /\bpypi-[A-Za-z0-9_-]{16,}/g],
  ["a Hugging Face token", /\bhf_[A-Za-z0-9]{20,}/g],
  ["a SendGrid key", /\bSG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}/g],
  ["a signed token", /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}/g],
];

const IN_ADDRESS = /([a-z][a-z0-9+.-]*:\/\/[^\s:/@"'`]*:)([^\s@/"'`]+)(?=@)/gi;
const SAFE_PASSWORD = /^(?:\$\{?.*|<.*>|\*+|x{3,}|\.{3}|\{\{.*|%.*%|user|username|pass|password|postgres|root|secret|example|changeme|\[removed\])$/i;

/** A name that says its value is secret, and the value. */
const NAMED = /((?:^|[\s,;{(?&])["']?[\w.-]*(?:secret|token|passw(?:or)?d|passwd|pwd|api[_-]?key|apikey|access[_-]?key|private[_-]?key|client[_-]?key|encryption[_-]?key|signing[_-]?key|auth[_-]?key|credential|connection[_-]?string)[\w.-]*["']?\s*(?:[:=]|=>)\s*["'`]?)([^\s"'`,;]{8,})/gim;
const AFTER_WORDS = /(\b(?:password|passphrase|token|secret|api key|access key)\s+(?:is|:|=)\s+[`"']?)([^\s"'`,;]{8,})/gi;
const BEARER = /(\b(?:authorization:\s*)?(?:bearer|basic)\s+)([A-Za-z0-9._~+/=-]{16,})/gi;
/** What stands where a value would, and is none. */
const NOT_A_VALUE = /^(?:\$|<|\{\{|%|\[removed|your|my[-_]|xxx|\*{3}|\.{3}|example|changeme|change[-_]me|placeholder|dummy|test[-_]?(?:token|key|secret)?$|todo|none|null|undefined|true|false|process\.|env\.|os\.|secrets\.|config\.|settings\.|self\.|this\.|get|read|string|str\b|optional|required|https?:\/\/[^@]*$|\/|\.\/)/i;

/** Printed in documentation as an example, or a place to fill in. */
const EXAMPLE = /example|placeholder|your[-_]|[-_]here\b|x{6,}|\.\.\.|1234567890|0{8,}/i;
const UUID = /(?:^|\/)[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

const ENV_FILE = /(?:^|\/)\.env(?:\.[\w.-]+)?$/;
/** Not letters of any language: they change how text is read, or hide it. */
const INVISIBLE = /[\u00ad\u200b\u2060-\u2064\u202a-\u202e\u2066-\u2069\ufeff\u{e0000}-\u{e007f}]/gu;

export function clean(file: ProjectFile): { file: ProjectFile; removed: Removed[] } {
  const removed: Removed[] = [];
  let text = file.text.replace(/\r\n?/g, "\n");
  const note = (at: number, what: string): void => void removed.push({ path: file.path, line: text.slice(0, at).split("\n").length, what });

  const hidden = text.match(INVISIBLE)?.length ?? 0;
  if (hidden > (text.startsWith("\ufeff") ? 1 : 0)) note(text.search(INVISIBLE), "characters nobody can see");
  text = text.replace(INVISIBLE, "");

  if (ENV_FILE.test(file.path)) {
    // Only the names are of use to an agent, whatever the values are.
    text = text.replace(/^(\s*(?:export\s+)?[\w.]+\s*=).+$/gm, "$1");
    return { file: { ...file, text }, removed };
  }
  for (const [what, shape] of KEYS) {
    text = text.replace(shape, (found, ...rest) => {
      if (!/^-----|^https?:/.test(found) && EXAMPLE.test(found)) return found;
      note(rest.find((r): r is number => typeof r === "number")!, what);
      // The lines stay, so that a place in the file is still the same place.
      return GONE + "\n".repeat(found.split("\n").length - 1);
    });
  }
  text = text.replace(IN_ADDRESS, (all, before: string, value: string, at: number) => {
    if (SAFE_PASSWORD.test(value)) return all;
    note(at, "a password in an address");
    return before + GONE;
  });
  for (const shape of [NAMED, AFTER_WORDS, BEARER]) {
    text = text.replace(shape, (all, before: string, value: string, at: number) => {
      if (NOT_A_VALUE.test(value) || EXAMPLE.test(value) || !looksRandom(value, 8)) return all;
      note(at + before.length, "a password or key");
      return before + GONE;
    });
  }
  if (file.path.endsWith("go.mod")) return { file: { ...file, text }, removed };
  text = text.replace(/[A-Za-z0-9+/_=-]{28,}/g, (word, at: number) => {
    const before = text.slice(Math.max(0, at - 160), at);
    // Part of an address: a picture, a badge, a link. Keys in addresses were dealt with above.
    if (!looksRandom(word, 28) || UUID.test(word) || EXAMPLE.test(word) || isPublicHash(word, before) || /(?:https?:\/\/|www\.|\w\.\w+\/)[^\s"'`<>]*$/.test(before)) return word;
    note(at, "something that looks like a key");
    return GONE;
  });
  return { file: { ...file, text }, removed };
}

/** Letters and digits in no order. A word, a path or a name repeats and follows patterns. */
function looksRandom(value: string, enough: number): boolean {
  if (value.length < enough) return false;
  const kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((k) => k.test(value)).length;
  if (enough < 20) return kinds >= 2 && /\d|[^A-Za-z0-9_-]/.test(value) && !/^[a-z]+(?:[-_.][a-z]+)*\d{0,2}$/i.test(value);
  // Words with joins between them, such as a long file name or a branch.
  if (kinds < 3 || !/\d/.test(value) || value.split(/[-_/=+]/).filter((p) => /^[a-z]{4,}$/i.test(p)).length >= 2) return false;
  const counts = new Map<string, number>();
  for (const c of value) counts.set(c, (counts.get(c) ?? 0) + 1);
  const entropy = [...counts.values()].reduce((sum, n) => sum - (n / value.length) * Math.log2(n / value.length), 0);
  return entropy > 3.7;
}

/** Digests that projects publish on purpose: pinned actions, lock files, checksums. */
const isPublicHash = (word: string, before: string): boolean =>
  /^(?:[0-9a-f]{32}|[0-9a-f]{40}|[0-9a-f]{64})$/i.test(word) || /(?:sha(?:1|256|384|512)[-:=\s]*|integrity["':=\s]*|@|checksum["':=\s]*|hash["':=\s]*)$/i.test(before) || /^sha\d{3}-/.test(word);

/** Places in a document that its readers do not see. Offsets in `text`. */
export function hiddenPlaces(text: string): [number, number][] {
  const places: [number, number][] = [];
  for (const shape of [/<!--[\s\S]*?(?:-->|$)/g, /^\[(?:\/\/|comment|_)\]:\s*(?:#|<>).*$/gim, /<(\w+)[^>]*(?:hidden|display:\s*none|font-size:\s*0|visibility:\s*hidden|opacity:\s*0)[^>]*>[\s\S]*?<\/\1>/gi]) {
    for (const m of text.matchAll(shape)) places.push([m.index, m.index + m[0].length]);
  }
  return places;
}
