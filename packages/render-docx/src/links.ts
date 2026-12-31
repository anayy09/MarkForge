/** Which addresses a Word file may hold, and how they have to be spelled. */

const ALLOWED_SCHEMES = new Set(["http", "https", "mailto", "tel", "ftp"]);

/** The address to write, or why there is none. */
export function linkTarget(url: string): { target: string } | { blocked: string } {
  // Browsers ignore these inside an address, so `java\nscript:` has to be seen for what it is.
  // eslint-disable-next-line no-control-regex
  const clean = url.trim().replace(/[\u0000-\u001f\u007f]/g, "");
  if (clean === "") return { blocked: "it has no address" };
  const scheme = /^([A-Za-z][A-Za-z0-9+.-]*):/.exec(clean)?.[1]?.toLowerCase();
  if (scheme !== undefined && !ALLOWED_SCHEMES.has(scheme)) return { blocked: `addresses starting with "${scheme}:" are not safe to open from a document` };
  // Word reads `//host` as a network share and would sign in to it.
  if (/^\/\//.test(clean)) return { target: escapeUrl(`https:${clean}`) };
  if (/^[\\/]{2}/.test(clean)) return { blocked: "it points at a network share" };
  return { target: escapeUrl(clean) };
}

/** Characters no address may hold. Word calls the whole file corrupt over some of them. */
const escapeUrl = (url: string): string =>
  url
    .replace(/%(?![0-9A-Fa-f]{2})/g, "%25")
    .replace(/[\s"<>\\^`{|}]/g, (c) => encodeURIComponent(c));
