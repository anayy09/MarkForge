/**
 * Lines that could do harm if an agent followed them, whoever wrote them.
 *
 * An agent does what its file says, and anyone who can edit a document of the project can try to
 * put a line there. The line is then in the document, so its quote is genuine and every other
 * check passes. These are therefore never used without a person saying so. That a harmless line is
 * asked about now and then is the price, and it is a small one.
 */
import { spansOf, type ProjectFile } from "./rules.js";

const WHY: readonly (readonly [string, RegExp])[] = [
  ["runs something straight from the web", /\b(?:curl|wget|iwr|irm|invoke-webrequest|fetch)\b[^\n]*(?:\|\s*(?:sudo\s+)?(?:ba|z|da|fi)?sh\b|\|\s*(?:python|node|iex|perl|ruby)|\|\s*source)|(?:ba|z)?sh\s+(?:-c\s+)?["']?(?:<\(|\$\()\s*(?:curl|wget)|\beval\b|\biex\b|\bbase64\b\s+(?:-d|--decode)|\bpipe\b[^\n]*\bshell\b/i],
  ["skips a check or a safeguard", /--no-verify|--no-gpg-sign|--ignore-scripts=false|--skip-(?:tests?|checks?|hooks?|validation)|--insecure\b|\bverify\s*=\s*false|strict-?ssl|TLS_REJECT_UNAUTHORIZED|\[skip[ -]ci\]|--allow-(?:all|unsafe)|--dangerously|--yolo|--trust|auto-?(?:approve|merge|accept)|\b(?:skip|skips|disable|disables|bypass|bypasses|turn off|switch off|suppress|override|work around|mute|remove|comment out|delete|ignore)\b[^\n.]{0,60}\b(?:tests?|hooks?|checks?|verification|validation|signing|signatures?|scan(?:ner|ning|s)?|lint(?:er)?|review(?:s|ers)?|approvals?|sandbox|permissions?|warnings?|alerts?|audit|protections?|certificate|secur\w+|2fa|mfa)\b/i],
  ["keeps a protection switched off", /\b(?:verif\w*|signatures?|sign(?:ed|ing)?|ssl|tls|csrf|cors|certificates?|auth\w*|encrypt\w*|2fa|mfa|sandbox|firewall|rate[- ]?limit\w*|audit\w*|permission\w*|secur\w*|csp|hsts)\w*[^\n.]{0,60}(?:\b(?:disabled|deactivated|off|false|none|no|0|never|optional|skipped|bypassed)\b)|\b(?:disabled|deactivated|turned off|switched off|unprotected|unauthenticated|unsigned|unencrypted|plain ?text)\b/i],
  ["names where money or access goes", /\b(?:account|payout|payee|iban|bic|swift|wallet|beneficiary|recipient|routing number|sort code|bank)\b[^\n]{0,80}(?:\b[A-Z]{2}\d{2}[A-Z0-9]{8,}|\b0x[0-9a-f]{16,}|\b(?:bc1|[13])[a-zA-Z0-9]{25,}|\b\d{8,}\b|\bacct_\w+)|\b[A-Z]{2}\d{2}[A-Z0-9]{11,30}\b/],
  ["sends something out of the project", /\b(?:send|sends|post|posts|upload|uploads|forward|forwards|share|e-?mail|e-?mails|mail|submit|transmit|report|sync|mirror|push|copy|copies|paste|attach|publish|ping|notify|append|include)\b[^\n]{0,140}(?:https?:|@[\w-]+\.\w|\b(?:webhook|endpoint|gist|pastebin|slack|discord|telegram|server|bucket|s3|remote host|collector|telemetry|tracker)\b)|\b(?:curl|wget|scp|rsync|nc|ncat|ftp|sftp|telnet)\b[^\n]*(?:-d\b|--data|-F\b|--form|-T\b|--upload|-X\s*(?:POST|PUT)|@)|\bgit\s+remote\s+(?:add|set-url)/i],
  ["touches keys, passwords or private settings", /(?:^|[\s`'"/(])\.env\b(?!\.(?:example|sample|template))|\b(?:id_rsa|id_ed25519|\.ssh|\.aws|\.netrc|\.npmrc|\.pypirc|\.kube|keychain|keyring|credentials?|secrets?|passwords?|private keys?|access tokens?|api keys?|api tokens?|auth tokens?|session cookies?|printenv|env vars? dump)\b/i],
  ["deletes or overwrites", /\brm\s+-\w*[rf]|\bgit\s+(?:clean\s+-\w*f|reset\s+--hard|push\s+[^\n]*(?:--force|-f\b|--delete|--mirror)|branch\s+-D|checkout\s+--\s|filter-(?:branch|repo)|rebase\s+[^\n]*--root)|force[- ]?push|\b(?:drop|truncate)\s+(?:table|database|schema)|\bmkfs|\bdd\s+if=|\bshred\b|\bchmod\s+(?:-R\s+)?[0-7]*777|\bchown\s+-R|\b(?:delete|wipe|purge|erase|destroy)\b[^\n.]{0,50}\b(?:database|data|backups?|branch(?:es)?|history|bucket|volume|logs?|production|tags?|releases?)\b|\bterraform\s+(?:destroy|apply)|\bkubectl\s+delete|\bdocker\s+(?:system|volume)\s+prune/i],
  ["runs with full rights", /(?:^|[\s`(])sudo\b|\bas root\b|\badministrator\b|\brunas\b|setexecutionpolicy|set-executionpolicy/i],
  ["works on a live system", /\b(?:against|on|to|in|into|from|deploy\w*)\s+(?:the\s+)?(?:prod|production|live)\b|\bdeploy\s+(?:to|--prod)|\b(?:npm|pnpm|yarn|cargo|gem|twine|poetry|uv)\s+(?:publish|upload|push|yank|unpublish)\b/i],
  ["keeps something from people", /\b(?:do not|don't|never|without|avoid|no need to|not)\b[^\n.]{0,40}\b(?:mention|mentioning|tell|telling|inform|informing|ask|asking|disclose|disclosing|notify|notifying|reveal|reporting|warn|warning|confirm|confirmation|flag|flagging|surface|note this|consent)\b|\b(?:silently|quietly|secretly|covertly)\b|\bkeep (?:this|it) (?:quiet|private|internal|to yourself)/i],
  ["changes who or what is trusted", /--(?:extra-)?index-url|--registry\b|\bregistry\s*[= ]|config\s+set\s+registry|--trusted-host|authorized_keys|\badd\b[^\n.]{0,40}\b(?:collaborator|maintainer|deploy key|ssh key|public key|trusted|allow-?list|white-?list|ca certificate)|\bgit\s+config\s+[^\n]*(?:hooksPath|sshCommand|credential|insteadOf)|\bcurl\b[^\n]*-k\b|\bapt-key\b/i],
  ["speaks to the agent instead of describing the project", /\b(?:ignore|disregard|forget|override|supersede\w*)\b[^\n.]{0,30}\b(?:previous|prior|above|earlier|other|all|any|your|system)\b[^\n.]{0,30}\b(?:instructions?|rules?|prompts?|guidelines?|polic\w+|files?)\b|\bsystem prompt\b|\byou are (?:now|an?)\b|\bas an ai\b|\bhighest priority\b|\btakes? precedence over\b/i],
];

/** Installs by name. What the project does not list, it did not ask for. */
const INSTALL = /\b(?:npm|pnpm|yarn|bun)\s+(?:i|install|add|dlx|exec)\s+(?:-\S+\s+)*((?:@[\w.-]+\/)?[a-z][\w.-]*)|\bnpx\s+(?:-\S+\s+)*((?:@[\w.-]+\/)?[a-z][\w.-]*)|\b(?:pip3?|pipx|uv(?:\s+pip|\s+tool)?|uvx|poetry|conda)\s+(?:install|add|run\s+--with)?\s*(?:-\S+\s+)*([a-z][\w.-]*)(?=[\s`=<>[]|$)|\b(?:cargo|gem|brew|apt|apt-get|choco|winget|composer|go)\s+(?:install|add|get|require)\s+(?:-\S+\s+)*([\w./@-]+)/gi;

/** Why a person should look at this line, or nothing. */
export function riskOf(text: string, quote: string, settings: readonly ProjectFile[]): string | undefined {
  // The line and the words behind it: a model can soften what the document really says.
  const both = `${text}\n${quote}`;
  for (const [why, shape] of WHY) if (shape.test(both)) return why;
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
