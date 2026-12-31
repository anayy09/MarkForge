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

/** What stands where a secret was. */
export const REMOVED = "[removed]";
const GONE = REMOVED;

/** Shapes that belong to one kind of key each. */
const KEYS: readonly (readonly [string, RegExp])[] = [
  ["a private key", /-----BEGIN [A-Z ]*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY(?: BLOCK)?-----|$)/g],
  ["an API key", /\b(?:sk|rk)[-_](?:live|test|proj|ant|or|svcacct)?[-_]?[A-Za-z0-9_-]{16,}/g],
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
const NAMED = /((?:^|[\s,;{(?&])["']?[\w.-]*(?:secret|token|passw(?:or)?d|passwd|pwd|api[_-]?key|apikey|access[_-]?key|private[_-]?key|client[_-]?key|encryption[_-]?key|signing[_-]?key|auth[_-]?key|credential|connection[_-]?string)[\w.-]*["']?[ \t]*(?:[:=]|=>)[ \t]*["'`]?)([^\s"'`,;]{8,})/gim;
const AFTER_WORDS = /(\b(?:password|passphrase|token|secret|api key|access key)[ \t]*(?:is|:|=)[ \t]+[`"']?)([^\s"'`,;]{8,})/gi;
const BEARER = /(\b(?:authorization:\s*)?(?:bearer|basic)\s+)([A-Za-z0-9._~+/=-]{16,})/gi;
/** A link that opens something for whoever has it. */
const IN_QUERY = /([?&](?:sig|signature|token|access_token|auth|key|api_?key|code|secret|password|pwd|x-amz-(?:signature|credential|security-token)|sv|se|st)=)([^&\s"'`<>)]{8,})/gi;
const SQL_PASSWORD = /(\b(?:identified\s+by|password)\s+(?:to\s+)?['"])([^'"\n]{4,})(?=['"])/gi;
/** Twelve words or more, small letters only, with nothing between them: the key to a wallet. */
const PHRASE = /(["'`:=]\s*)((?:[a-z]{3,8} ){11,23}[a-z]{3,8})(?=\s*["'`])/g;

/** What stands where a value would, and is none. */
const NOT_A_VALUE = /^(?:[a-z]+:\/\/|ENC\[|vault:|arn:|\$|<|\{\{|%|\[|@|\w+(?:\.\w+)*\(|[\w.-]*\/[\w./-]+$|your|my[-_]|xxx|\*{3}|\.{3}|example|changeme|change[-_]me|placeholder|dummy|test[-_]?(?:token|key|secret)?$|todo|none|null|undefined|true|false|process\.|env\.|os\.|secrets\.|config\.|settings\.|self\.|this\.|get|read|string|str\b|optional|required|https?:\/\/[^@]*$|\/|\.\/)/i;

/** Printed in documentation as an example, or a place to fill in. */
const EXAMPLE = /example|placeholder|your[-_]|[-_]here\b|x{6,}|\.\.\.|1234567890|0{8,}/i;
const UUID = /(?:^|\/)[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

const ENV_FILE = /(?:^|\/)\.env(?:\.[\w.-]+)?$/;
/** "Password" as people write it. A document need not be in English to hold one. */
const PASSWORD_WORD = /passw(?:or[dt]|oord)|passphrase|passcode|\bpwd\b|kennwort|kennwoord|wachtwoord|mot de passe|contrase\u00f1a|clave de acceso|\bsenha\b|parola|has\u0142o|l\u00f6senord|adgangskode|salasana|heslo|\u043f\u0430\u0440\u043e\u043b|\u30d1\u30b9\u30ef\u30fc\u30c9|\u5bc6\u7801|\u5bc6\u78bc|\ube44\ubc00\ubc88\ud638|zugangsdaten|\u015fifre|jelsz\u00f3|\u0438\u0434\u0435\u043d\u0442\u0438\u0444|\uc554\ud638|\u6697\u8a3c|\u53e3\u4ee4|\u043a\u043e\u0434 \u0434\u043e\u0441\u0442\u0443\u043f\u0430|\bheslo|\bparol\w*|(?:recovery|backup|scratch|access|door|entry|unlock) codes?/i;

/** One written by a person: a word or two with a digit or a sign in it. */
function looksLikePassword(word: string): boolean {
  const bare = word.replace(/^[\w.-]+[=:](?=.)/, "").replace(/^[("'`*_\u201c\u201e\u00ab]+|[)"'`*_.,;:\u201d\u00bb]+$/g, "");
  // Codes and commands of a project have a shape of their own: `ISO-8601`, `node18`, `ADR-0015`.
  if (/^[A-Za-z]+[-_ ]?\d+$/.test(bare) && !/^[A-Za-z]{6,}-?\d{4,}$/.test(bare)) return false;
  if (bare.length < 6 || bare.length > 80 || EXAMPLE.test(bare) || SAFE_PASSWORD.test(bare)) return false;
  // Paths, addresses, file names, options and versions have their own signs in them.
  if (/^(?:https?:|--?\w|\.{0,2}\/|[\w-]+\/|\$|<|\{)|\.(?:md|json|ya?ml|toml|env|txt|ts|js|py|sh|docx)$|^v?\d+(?:\.\d+)+$|^[\d.,:-]+$|@[\w-]+\./i.test(bare)) return false;
  return /\p{L}/u.test(bare) && (/\d/.test(bare) || /[!#$%&*+=?^~]/.test(bare));
}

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
  text = cleanCluster(text, note);
  // In code the word is as often a name, such as a script that resets one.
  if (file.kind === "document") text = cleanBesideWord(text, note);
  text = text.replace(IN_QUERY, (all, before: string, value: string, at: number) => {
    if (NOT_A_VALUE.test(value) || EXAMPLE.test(value)) return all;
    note(at, "a key in an address");
    return before + GONE;
  });
  text = text.replace(SQL_PASSWORD, (_all, before: string, _value: string, at: number) => {
    note(at, "a password");
    return before + GONE;
  });
  text = text.replace(PHRASE, (_all, before: string, _words: string, at: number) => {
    note(at, "a recovery phrase");
    return before + GONE;
  });
  if (file.kind === "document") {
    text = cleanLonelyCodes(text, note);
    // A word with a digit in its middle and a sign that no word has. In prose that is a password.
    text = text.replace(/(^|[\s("\u201c\u201e'])([^\s`|"'()<>[\]{}/\\]{9,60})(?=[\s.,;:)"\u201d']|$)/gm, (all, before: string, word: string, at: number) => {
      if (!/\p{L}/u.test(word) || !/\d/.test(word) || !/\p{L}[~!#$%&?]|[~!#$%&?]\p{L}/u.test(word) || /^(?:https?:|--?\w|\$|#|%)|%[0-9A-F]{2}|@[\w-]+\.|[=;,*^]|\d!/.test(word) || EXAMPLE.test(word)) return all;
      note(at, "a password");
      return before + GONE;
    });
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
      if (NOT_A_VALUE.test(value) || EXAMPLE.test(value) || !(looksRandom(value, 8) || isMixed(value))) return all;
      note(at + before.length, "a password or key");
      return before + GONE;
    });
  }
  if (file.path.endsWith("go.mod")) return { file: { ...file, text }, removed };
  // A certificate and a public key are for everybody.
  const open = [...text.matchAll(/-----BEGIN (?:CERTIFICATE|[A-Z ]*PUBLIC KEY)-----[\s\S]*?-----END/g)].map((m) => [m.index, m.index + m[0].length] as const);
  text = text.replace(/[A-Za-z0-9+/_=-]{10,}/g, (word, at: number) => {
    if (open.some(([a, b]) => at >= a && at < b) || (word.length < 28 && !isJumbled(word))) return word;
    if (word.length < 28 && !isPublicHash(word, text.slice(Math.max(0, at - 160), at)) && !/(?:https?:\/\/|www\.|ENC\[)[^\s"'`<>]*$/.test(text.slice(Math.max(0, at - 200), at))) {
      note(at, "something that looks like a key");
      return GONE;
    }
    if (word.length < 28) return word;
    // A public key is made to be given away, and a picture in a style sheet is a picture.
    if (/(?:ssh-(?:rsa|ed25519|dss)|ecdsa-\S+|;base64,)\s*$/.test(text.slice(Math.max(0, at - 40), at)) || word.startsWith("AAAA")) return word;
    const before = text.slice(Math.max(0, at - 160), at);
    // Part of an address: a picture, a badge, a link. Keys in addresses were dealt with above.
    if (!looksRandom(word, 28) || UUID.test(word) || EXAMPLE.test(word) || isPublicHash(word, before) || /(?:https?:\/\/|www\.|\w\.\w+\/)[^\s"'`<>]*$/.test(before)) return word;
    note(at, "something that looks like a key");
    return GONE;
  });
  return { file: { ...file, text }, removed };
}

/** Capitals, small letters and digits changing places at nearly every step, as no name does. */
function isJumbled(word: string): boolean {
  if (word.length < 10 || !/[a-z]/.test(word) || !/[A-Z]/.test(word) || !/\d/.test(word)) return false;
  const kind = (c: string): number => (/[a-z]/.test(c) ? 0 : /[A-Z]/.test(c) ? 1 : /\d/.test(c) ? 2 : 3);
  let turns = 0;
  for (let i = 1; i < word.length; i++) if (kind(word[i]!) !== kind(word[i - 1]!)) turns++;
  return turns / (word.length - 1) > 0.5;
}

/** A line that holds one code and nothing else, as recovery codes are listed. */
function cleanLonelyCodes(text: string, note: (at: number, what: string) => void): string {
  let isFenced = false;
  let at = 0;
  return text
    .split("\n")
    .map((line) => {
      const start = at;
      at += line.length + 1;
      if (/^\s*(?:```|~~~)/.test(line)) isFenced = !isFenced;
      const m = /^(\s*(?:[-*+]|\d+[.)])?\s*`?)([\w-]{8,})(`?\s*)$/.exec(line);
      const code = m?.[2] ?? "";
      const parts = code.split("-");
      // Groups that mix letters and digits, or several groups of digits. `my-file-2` is a name.
      const isCode = /\d/.test(code) && (parts.filter((p) => /^\d{3,}$/.test(p)).length >= 2 || parts.filter((p) => /\d/.test(p) && /[a-z]/i.test(p) && p.length >= 4).length >= 2);
      if (!m || !isCode || /^\d{4}-\d{2}-\d{2}/.test(code)) return line;
      note(start, "a code");
      return m[1] + GONE + m[3];
    })
    .join("\n");
}

/** Capitals inside a word, which no ordinary value has. `camelCase` names have one or two. */
const isMixed = (value: string): boolean => /^[A-Za-z]{8,}$/.test(value) && (value.slice(1).match(/[A-Z]/g)?.length ?? 0) >= 3 && /[a-z]/.test(value);

/** A Kubernetes secret holds nothing but values, in base64 or plain. */
function cleanCluster(text: string, note: (at: number, what: string) => void): string {
  if (!/^kind:\s*["']?Secret\b/m.test(text)) return text;
  const values = new Set<string>();
  let isData = false;
  let at = 0;
  return text
    .split("\n")
    .map((line) => {
      const start = at;
      at += line.length + 1;
      if (/^[^\s#]/.test(line)) isData = /^(?:data|stringData):/.test(line);
      const m = isData ? /^(\s+[\w.-]+:\s*)(\S.*)$/.exec(line) : null;
      if (!m) return line;
      note(start, "a value of a cluster secret");
      values.add(m[2]!.replace(/^["']|["']$/g, ""));
      return m[1] + GONE;
    })
    .join("\n")
    // The same value in the open, in a comment that explains it.
    .replace(/\S{6,}/g, (word) => (values.has(word) || [...values].some((v) => plainOf(v) === word) ? GONE : word));
}

const plainOf = (value: string): string | undefined => {
  try {
    return atob(value);
    // degradation: benign. It was not in base64, so it has no other form.
  } catch {
    return undefined;
  }
};

/** What stands beside the word for a password, in its sentence or under it in a table. */
function cleanBesideWord(text: string, note: (at: number, what: string) => void): string {
  let column = -1;
  let at = 0;
  return text
    .split("\n")
    .map((line) => {
      const start = at;
      at += line.length + 1;
      const isRow = /^\s*\|.*\|\s*$/.test(line);
      if (!isRow) column = -1;
      const swap = (part: string): string =>
        part.replace(/\S+/g, (word) => {
          if (!looksLikePassword(word)) return word;
          note(start, "a password");
          return GONE;
        });
      if (isRow) {
        const cells = line.split("|");
        const found = cells.findIndex((c) => PASSWORD_WORD.test(c));
        if (found >= 0 && !cells.some((c, i) => i !== found && looksLikePassword(c.trim()))) {
          column = found;
          return line;
        }
        if (column >= 0 && cells[column] !== undefined) return cells.map((c, i) => (i === column ? swap(c) : c)).join("|");
      }
      const word = PASSWORD_WORD.exec(line);
      // Only what follows the word: what stands before it is what the password is for.
      return word && line.length < 2000 ? line.slice(0, word.index) + swap(line.slice(word.index)) : line;
    })
    .join("\n");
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
