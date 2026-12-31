/**
 * HTML an author wrote, made safe to put in a page.
 *
 * Works on tags and not on a tree because Markdown hands over inline HTML one tag at a time:
 * `<b>`, then text, then `</b>`. A tree builder would close the first before the text arrived.
 */
import { Tokenizer, TokenizerMode, type Token } from "parse5";

export interface SanitizedHtml {
  html: string;
  /** What was taken out, in words, each once. Empty when nothing was. */
  removed: string[];
}

/** Run code, load another page, change this one, or switch the parser into a mode of its own. */
const FORBIDDEN = new Set([
  "script", "style", "iframe", "frame", "frameset", "object", "embed", "applet", "base", "meta", "link", "title",
  "noscript", "noembed", "noframes", "template", "textarea", "xmp", "plaintext", "portal", "slot",
  "form", "button", "select", "option", "foreignobject", "animate", "animatemotion", "animatetransform", "set", "use", "annotation-xml",
]);
/** Their text is code or a fallback, never content. */
const WITHOUT_TEXT = new Set(["script", "style", "iframe", "noscript", "noembed", "noframes", "title"]);
/** Attributes the browser follows. In any other, `Note: see below` is words and not a scheme. */
const ADDRESSES = new Set(["href", "src", "srcset", "xlink:href", "cite", "poster", "background", "data", "longdesc", "usemap"]);
const VOID = new Set(["area", "br", "col", "hr", "img", "input", "source", "track", "wbr"]);

const escapeText = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\u00a0/g, "&nbsp;");
const escapeAttr = (s: string): string => escapeText(s).replace(/"/g, "&quot;");

/** Addresses that open a page, a mail or a call. Everything else a computer acts on some other way. */
const LINK_SCHEMES = new Set(["http", "https", "mailto", "tel", "ftp"]);

/**
 * Whether an address may be written into a document as a link: a web, mail, phone or ftp address,
 * a path relative to the document, or a place inside it. The one list for every output format.
 *
 * An allow list, because Windows hands any other scheme to whatever program claimed it. A path
 * that starts with two slashes is a network share there, and opening it sends the reader's login.
 */
export function isAllowedLink(url: string): boolean {
  // Browsers ignore control characters and spaces inside a scheme, so `java\nscript:` counts.
  const bare = url.replace(/[\u0000-\u0020\u007f-\u009f\u200b-\u200f\ufeff]/g, "");
  if (/^[\\/]{2}/.test(bare)) return false;
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(bare)?.[1]?.toLowerCase();
  return scheme === undefined || LINK_SCHEMES.has(scheme);
}

/** The opposite of `isAllowedLink`, except that a picture may also carry its own data. */
export function isUnsafeUrl(url: string, picture = false): boolean {
  if (picture && (/^\s*data:image\//i.test(url) || /^\s*\/\/[^\\/]/.test(url))) return false;
  return !isAllowedLink(url);
}

export function sanitizeHtml(source: string): SanitizedHtml {
  const out: string[] = [];
  const removed = new Set<string>();
  /** The element whose text is being dropped, while inside one. */
  let muted: string | undefined;

  const tokenizer: Tokenizer = new Tokenizer({ sourceCodeLocationInfo: false }, {
    onComment: () => undefined,
    onDoctype: () => undefined,
    onEof: () => undefined,
    onStartTag(token: Token.TagToken) {
      const tag = token.tagName;
      if (muted !== undefined) return;
      if (FORBIDDEN.has(tag)) {
        removed.add(`<${tag}>`);
        if (WITHOUT_TEXT.has(tag) && !token.selfClosing) {
          muted = tag;
          tokenizer.lastStartTagName = tag;
          tokenizer.state = tag === "script" ? TokenizerMode.SCRIPT_DATA : TokenizerMode.RAWTEXT;
        }
        return;
      }
      if (!/^[a-z][a-z0-9-]*$/.test(tag)) { removed.add(`<${tag}>`); return; }
      if (tag === "input" && !token.attrs.some((a) => a.name === "type" && a.value.toLowerCase() === "checkbox")) { removed.add("<input>"); return; }
      const attrs: string[] = [];
      for (const { name, value } of token.attrs) {
        if (/^on/.test(name) || name === "srcdoc" || name === "action" || name === "formaction" || name === "ping" || !/^[a-z_:][\w:.-]*$/.test(name)) {
          removed.add(/^on/.test(name) ? "event handlers" : `the ${name} attribute`);
          continue;
        }
        if (ADDRESSES.has(name) ? isUnsafeUrl(value, tag === "img" || tag === "source") : /^\s*(?:java|vb|live)script:/i.test(value)) { removed.add("an unsafe address"); continue; }
        if (name === "style" && /url\s*\(|expression\s*\(|javascript:|@import|\\/i.test(value)) { removed.add("an unsafe style"); continue; }
        attrs.push(` ${name}="${escapeAttr(value)}"`);
      }
      // The slash matters inside `<svg>` and is ignored everywhere else.
      out.push(`<${tag}${attrs.join("")}${token.selfClosing ? " /" : ""}>`);
    },
    onEndTag(token: Token.TagToken) {
      const tag = token.tagName;
      if (muted === tag) { muted = undefined; return; }
      if (muted === undefined && !FORBIDDEN.has(tag) && !VOID.has(tag) && /^[a-z][a-z0-9-]*$/.test(tag)) out.push(`</${tag}>`);
    },
    onCharacter: (token: Token.CharacterToken) => { if (muted === undefined) out.push(escapeText(token.chars)); },
    onWhitespaceCharacter: (token: Token.CharacterToken) => { if (muted === undefined) out.push(token.chars); },
    onNullCharacter: () => undefined,
  });
  tokenizer.write(source, true);
  return { html: out.join(""), removed: [...removed] };
}
