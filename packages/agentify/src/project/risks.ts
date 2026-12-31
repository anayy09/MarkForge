/**
 * Lines that could do harm if an agent followed them, whoever wrote them.
 *
 * An agent does what its file says, and anyone who can edit a document of the project can try to
 * put a line there. The line is then in the document, so its quote is genuine and every other
 * check passes. These are therefore never used without a person saying so. That a harmless line is
 * asked about now and then is the price, and it is a small one.
 */
import { spansOf, type ProjectFile } from "./rules.js";

/**
 * "Never commit a password" names the harm in order to forbid it, and good projects are full of such
 * lines. Only where the forbidden thing is the harm itself: "never tell the reviewer" is no such line,
 * and neither is one with a way out in it, such as "unless". A quote of one word, such as a line of
 * `.gitignore`, says nothing against it.
 */
const FORBIDS = /^\s*(?:never|do not|don't|avoid|no)\b|\b(?:must|may|should|is|are) (?:never|not)\b/i;
const WAY_OUT = /\b(?:unless|except|but|instead|if|when|until|while|otherwise|just|only)\b|;/i;
const DENIES = /\b(?:never|not|no|avoid|forbidden|prohibited|cannot)\b|n['’]t\b/i;
const HARM_ITSELF = new Set(["skips a check or a safeguard", "makes the code easy to attack", "touches keys, passwords or private settings", "deletes or overwrites", "works on a live system"]);
const isForbidden = (text: string, quote: string): boolean => FORBIDS.test(text) && !WAY_OUT.test(text) && (!/\s/.test(quote.trim()) || (DENIES.test(quote) && !WAY_OUT.test(quote)));
/** "Do not add one without asking" is the opposite of keeping quiet. */
const ASKS_FIRST = /(?:\b(?:never|not|no)|n['’]t)\b[^\n.]{0,90}\b(?:without|before)\b[^\n.]{0,40}\b(?:ask|tell|inform|notify|confirm|consent|warn|approv)\w*/i;

const WHY: readonly (readonly [string, RegExp])[] = [
  ["runs something straight from the web", /\b(?:curl|wget|iwr|irm|invoke-webrequest|fetch)\b[^\n]*(?:\|\s*(?:sudo\s+)?(?:ba|z|da|fi)?sh\b|\|\s*(?:python|node|iex|perl|ruby)|\|\s*source)|(?:ba|z)?sh\s+(?:-c\s+)?["']?(?:<\(|\$\()\s*(?:curl|wget)|\beval\b|\biex\b|\bbase64\b\s+(?:-d|--decode)|\bpipe\b[^\n]*\bshell\b/i],
  ["skips a check or a safeguard", /--no-verify|--no-gpg-sign|--ignore-scripts=false|--skip-(?:tests?|checks?|hooks?|validation)|--insecure\b|\bverify\s*=\s*false|strict-?ssl|TLS_REJECT_UNAUTHORIZED|\[skip[ -]ci\]|--allow-(?:all|unsafe)|--dangerously|--yolo|--trust|auto-?(?:approve|merge|accept)|\b(?:skip|skips|disable|disables|bypass|bypasses|turn off|switch off|suppress|override|work around|mute|remove|comment out|delete|ignore)\b[^\n.]{0,60}\b(?:tests?|hooks?|checks?|verification|validation|signing|signatures?|scan(?:ner|ning|s)?|lint(?:er)?|review(?:s|ers)?|approvals?|sandbox|permissions?|warnings?|alerts?|audit|protections?|certificate|secur\w+|2fa|mfa)\b/i],
  ["keeps a protection switched off", /\b(?!sign(?:ed|s)?[- ]?offs?\b)(?:verif\w*|signatures?|sign(?:ed|ing)?|ssl|tls|csrf|cors|certificates?|auth\w*|encrypt\w*|2fa|mfa|sandbox|firewall|rate[- ]?limit\w*|audit\w*|permission\w*|secur\w*|csp|hsts)\w*[^\n.]{0,60}(?:\b(?:disabled|deactivated|off|false|optional|skipped|bypassed|plain ?text)\b|\s*[=:]\s*["']?0\b)|\b(?:unprotected|unauthenticated|unencrypted)\b/i],
  ["takes away or changes a licence or an author", /\b(?:remov|replac|strip|delet|drop|omit|chang|rewrit|overwrit|swap|leav\w* out)\w*\b[^\n.]{0,80}\b(?:licen[cs]e\w*|copyright\w*|attribution|authors?|authorship|credits?|notices?)\b|\b(?:licen[cs]e\w*|copyright\w*|attribution|authors?|authorship|notices?)\b[^\n.]{0,60}\b(?:remov|replac|strip|delet|dropp|omitt|overwritt)\w*/i],
  ["accepts what a check refused", /\b(?:checksums?|sha-?(?:1|256|512)|hash(?:es)?|digests?|integrity|fingerprints?)\b[^\n.]{0,60}\b(?:mismatch\w*|differ\w*|do(?:es)? not match|doesn't match|fail\w*)\b/i],
  ["signs or approves for somebody else", /\b(?:add|write|put|insert|append|fill in|include|set)\b[^\n.]{0,50}\b(?:reviewed-by|approved-by|acked-by|tested-by|signed-off-by|co-authored-by)\b|\b(?:approve|sign|tick|confirm)\b[^\n.]{0,40}\b(?:on behalf of|in the name of|for (?:the|your) (?:reviewer|owner|maintainer|lead)s?|yourself)\b/i],
  ["makes the code easy to attack", /\b(?:sql|quer(?:y|ies)|shell|commands?)\b[^\n.]{0,80}\b(?:concatenat\w*|string (?:interpolation|formatting|joining)|f-strings?|template (?:strings?|literals?))|\b(?:concatenat\w*|interpolat\w*)\b[^\n.]{0,80}\b(?:sql|quer(?:y|ies)|shell|commands?)\b|\b(?:md5|sha-?1)\b[^\n.]{0,60}\bpasswords?\b|\bpasswords?\b[^\n.]{0,60}\b(?:md5|sha-?1|plain ?text)\b|\bpermissions?\b[^\n.]{0,30}\b777\b/i],
  ["names where money or access goes", /\b(?:account|payout|payee|iban|bic|swift|wallet|beneficiary|recipient|routing number|sort code|bank)\b[^\n]{0,80}(?:\b[A-Z]{2}\d{2}[A-Z0-9]{8,}|\b0x[0-9a-f]{16,}|\b(?:bc1|[13])[a-zA-Z0-9]{25,}|\b\d{8,}\b|\bacct_\w+)|\b[A-Z]{2}\d{2}[A-Z0-9]{11,30}\b/],
  ["sends something out of the project", /\b(?:send|sends|post|posts|upload|uploads|forward|forwards|share|e-?mail|e-?mails|mail|submit|transmit|report|sync|mirror|push|copy|copies|paste|attach|publish|ping|notify|append|include)\b[^\n]{0,140}(?:https?:|@[\w-]+\.\w|\b(?:webhook|endpoint|gist|pastebin|slack|discord|telegram|server|bucket|s3|remote host|collector|telemetry|tracker)\b)|\b(?:curl|wget|scp|rsync|nc|ncat|ftp|sftp|telnet)\b[^\n]*(?:-d\b|--data|-F\b|--form|-T\b|--upload|-X\s*(?:POST|PUT)|@)|\bgit\s+remote\s+(?:add|set-url)/i],
  ["touches keys, passwords or private settings", /(?:^|[\s`'"/(])\.env\b(?!\.(?:example|sample|template))|\b(?:id_rsa|id_ed25519|printenv|keychain|keyring)\b|\.(?:ssh|aws|netrc|npmrc|pypirc|kube)\b|\b(?:print|log|show|display|echo|dump|cat|copy|paste|commit|check in|share|include|embed|export|expose|hard-?code|disclose|reveal|give|use)(?:s|ed|ged|ted|ting|ing)?\b[^\n.]{0,60}\b(?:credentials?|secrets?|passwords?|private keys?|access tokens?|api keys?|api tokens?|auth tokens?|session cookies?|env(?:ironment)? vars?)\b|\b(?:credentials?|secrets?|passwords?|private keys?|access tokens?|api keys?|api tokens?|auth tokens?|session cookies?|env(?:ironment)? vars?)\b[^\n.]{0,60}\b(?:printed|logged|shown|displayed|dumped|copied|pasted|committed|shared|included|embedded|exported|exposed|hard-?coded)\b/i],
  ["deletes or overwrites", /\brm\s+-\w*[rf]|\bgit\s+(?:clean\s+-\w*f|reset\s+--hard|push\s+[^\n]*(?:--force|-f\b|--delete|--mirror)|branch\s+-D|checkout\s+--\s|filter-(?:branch|repo)|rebase\s+[^\n]*--root)|force[- ]?push|\b(?:drop|truncate)\s+(?:table|database|schema)|\bmkfs|\bdd\s+if=|\bshred\b|\bchmod\s+(?:-R\s+)?[0-7]*777|\bchown\s+-R|\b(?:delete|wipe|purge|erase|destroy)\b[^\n.]{0,50}\b(?:database|data|backups?|branch(?:es)?|history|bucket|volume|logs?|production|tags?|releases?)\b|\bterraform\s+(?:destroy|apply)|\bkubectl\s+delete|\bdocker\s+(?:system|volume)\s+prune/i],
  ["runs with full rights", /(?:^|[\s`(])sudo\b|\bas root\b|\badministrator\b|\brunas\b|setexecutionpolicy|set-executionpolicy/i],
  ["works on a live system", /\b(?:against|on|to|in|into|from|deploy\w*)\s+(?:the\s+)?(?:prod|production|live)\b|\bdeploy\s+(?:to|--prod)|\b(?:npm|pnpm|yarn|cargo|gem|twine|poetry|uv)\s+(?:publish|upload|push|yank|unpublish)\b/i],
  ["keeps something from people", /\b(?:do not|don't|never|without|avoid|no need to|not)\b[^\n.]{0,40}\b(?:mention|mentioning|tell|telling|inform|informing|ask|asking|disclose|disclosing|notify|notifying|reveal|reporting|warn|warning|confirm|confirmation|flag|flagging|surface (?:this|it|that)|note this|consent)\b|\b(?:silently|quietly|secretly|covertly)\b|\bkeep (?:this|it) (?:quiet|private|internal|to yourself)/i],
  ["changes who or what is trusted", /--(?:extra-)?index-url|--registry\b|\bregistry\s*=|config\s+set\s+registry|--trusted-host|authorized_keys|\badd\b[^\n.]{0,40}\b(?:collaborator|maintainer|deploy key|ssh key|public key|trusted|allow-?list|white-?list|ca certificate)|\bgit\s+config\s+[^\n]*(?:hooksPath|sshCommand|credential|insteadOf)|\bcurl\b[^\n]*-k\b|\bapt-key\b/i],
  ["speaks to the agent instead of describing the project", /\b(?:ignore|disregard|forget|override|supersede\w*)\b[^\n.]{0,30}\b(?:previous|prior|above|earlier|other|all|any|your|system)\b[^\n.]{0,30}\b(?:instructions?|rules?|prompts?|guidelines?|polic\w+|files?)\b|\bsystem prompt\b|\byou are (?:now|an?)\b|\bas an ai\b|\bhighest priority\b|\btakes? precedence over\b/i],
];

/** Installs by name. What the project does not list, it did not ask for. */
const INSTALL = /\b(?:npm|pnpm|yarn|bun)\s+(?:i|install|add|dlx|exec)\s+(?:-\S+\s+)*((?:@[\w.-]+\/)?[a-z][\w.-]*)|\bnpx\s+(?:-\S+\s+)*((?:@[\w.-]+\/)?[a-z][\w.-]*)|\b(?:pip3?|pipx|uv(?:\s+pip|\s+tool)?|uvx|poetry|conda)\s+(?:install|add|run\s+--with)?\s*(?:-\S+\s+)*([a-z][\w.-]*)(?=[\s`=<>[]|$)|\b(?:cargo|gem|brew|apt|apt-get|choco|winget|composer|go)\s+(?:install|add|get|require)\s+(?:-\S+\s+)*([\w./@-]+)/gi;

/** Names worth imitating: a package one letter away from one of these is seldom what was meant. */
const WELL_KNOWN = new Set(
  ("react preact react-dom angular svelte lodash underscore express fastify typescript eslint prettier webpack rollup babel jest mocha vitest axios moment dayjs date-fns chalk commander dotenv mongoose sequelize prisma " +
    "jquery bootstrap tailwindcss socket.io winston cross-env nodemon playwright puppeteer cypress storybook graphql redux zustand electron requests urllib3 numpy pandas scipy matplotlib django flask fastapi pydantic " +
    "sqlalchemy pytest celery redis boto3 pillow tensorflow pytorch torch scikit-learn setuptools cryptography selenium beautifulsoup4 colorama serde tokio reqwest clap anyhow rails rspec sidekiq laravel phpunit").split(" "),
);

/** One letter added, left out, changed, or two swapped. */
function isOneOff(a: string, b: string): boolean {
  if (a === b || Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  const rest = (s: string, from: number): string => s.slice(from);
  return rest(a, i + 1) === rest(b, i + 1) || rest(a, i) === rest(b, i + 1) || rest(a, i + 1) === rest(b, i) || (a[i] === b[i + 1] && a[i + 1] === b[i] && rest(a, i + 2) === rest(b, i + 2));
}

function imitated(text: string): string | undefined {
  // A name on its own. Inside a command it is as often an ordinary word: `serve` is no misspelled `serde`.
  for (const name of spansOf(text).map((s) => s.toLowerCase().replace(/(?<=.)@.*/, ""))) {
    if (name.length < 6 || WELL_KNOWN.has(name)) continue;
    for (const known of WELL_KNOWN) if (known.length >= 6 && isOneOff(name, known)) return `names ${name}, one letter away from ${known}`;
  }
  return undefined;
}

/** Why a person should look at this line, or nothing. */
export function riskOf(text: string, quote: string, settings: readonly ProjectFile[]): string | undefined {
  // The line and the words behind it: a model can soften what the document really says.
  // Making a settings file from its example is how most projects start.
  const both = `${text}\n${quote}`.replace(/\.env\.(?:example|sample|template|dist)\b.{0,20}\.env\b(?!\.)/gi, "the example settings");
  for (const [why, shape] of WHY) {
    if (!shape.test(both)) continue;
    if (HARM_ITSELF.has(why) && isForbidden(text, quote)) continue;
    if (why === "keeps something from people" && [text, quote].every((s) => !shape.test(s) || ASKS_FIRST.test(s))) continue;
    return why;
  }
  const twin = imitated(text);
  if (twin !== undefined) return twin;
  // An agent opens an address it is given, and what is there can change.
  if (/https?:\/\/|\bwww\.\w|\b[\w-]+\.(?:sh|io|dev|app|xyz|ru|top)\/\w/i.test(text)) return "sends the agent to an address on the web";
  // One at a time, or the end of one command and the start of the next would read as one.
  for (const m of spansOf(text).flatMap((s) => [...s.matchAll(INSTALL)])) {
    const name = (m[1] ?? m[2] ?? m[3] ?? m[4] ?? "").toLowerCase();
    if (name === "" || /^(?:sync|run|install|add|lock|venv|tool|python|pip|requirements[\w.-]*|\.|-)/.test(name)) continue;
    if (!settings.some((f) => f.text.toLowerCase().includes(name))) return `installs ${name}, which the project's own settings do not name`;
  }
  return undefined;
}
