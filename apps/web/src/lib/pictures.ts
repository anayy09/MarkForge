/** A picture the user handed over with the document, by its path inside the folder or zip. */
export interface Picture {
  path: string;
  file: Blob;
}

const REMOTE = /^(https?:)?\/\//i;

export const isRemote = (url: string): boolean => REMOTE.test(url.trim());

/**
 * Finds the file an image address means.
 *
 * The address is read relative to the document, the way every Markdown viewer reads it. When
 * nothing is there, the file name alone decides, but only if exactly one picture has it: people
 * drop `notes.md` and `chart.png` side by side although the text says `images/chart.png`, and a
 * guess between two files of the same name would put the wrong picture in the document.
 */
export function findPicture<T extends { path: string }>(
  pictures: readonly T[],
  documentPath: string,
  url: string,
): T | undefined {
  if (isRemote(url) || /^(data|blob|file):/i.test(url)) return undefined;

  const address = decode(url.replace(/[?#].*$/, "")).replace(/\\/g, "/");
  const folder = documentPath.replace(/\\/g, "/").split("/").slice(0, -1);
  const wanted = normalise(address.startsWith("/") ? address : [...folder, address].join("/"));

  const key = (p: string) => normalise(p.replace(/\\/g, "/")).toLowerCase();
  const exact = pictures.find((p) => key(p.path) === wanted.toLowerCase());
  if (exact) return exact;

  const name = wanted.split("/").pop()?.toLowerCase();
  if (!name) return undefined;
  const named = pictures.filter((p) => key(p.path).split("/").pop() === name);
  return named.length === 1 ? named[0] : undefined;
}

function decode(url: string): string {
  try {
    return decodeURIComponent(url);
  } catch {
    // A stray percent sign in a file name is legal on disk and not in an address.
    return url;
  }
}

function normalise(path: string): string {
  const out: string[] = [];
  for (const part of path.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") out.pop();
    else out.push(part);
  }
  return out.join("/");
}

/** Two documents can have names that differ only in a space or a bracket, which a folder in an address cannot hold. */
export function freeFolder(name: string, taken: readonly string[]): string {
  let candidate = name;
  for (let n = 2; taken.includes(candidate.toLowerCase()); n++) candidate = `${name}-${n}`;
  return candidate;
}
