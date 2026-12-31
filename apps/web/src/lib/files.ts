/** A file with the path it should be labelled by, which is not always `file.name`. */
export interface Picked {
  file: File;
  path: string;
}

/**
 * Everything under a drop, folders included.
 *
 * `dataTransfer.files` flattens a dropped folder to a single zero-byte entry named after the
 * directory. The entry API is the way to read a directory out of a drop; it is non-standard and
 * every browser implements it.
 */
export async function pick(transfer: DataTransfer): Promise<Picked[]> {
  // Taken synchronously. The item list is emptied when the drop handler returns, so an entry
  // not claimed before the first await is gone by the time it would be asked for.
  const entries = Array.from(transfer.items)
    .filter((item) => item.kind === "file")
    .map((item) => item.webkitGetAsEntry())
    .filter((entry): entry is FileSystemEntry => entry !== null);

  if (entries.length === 0) {
    return Array.from(transfer.files).map((file) => ({ file, path: file.name }));
  }

  const picked: Picked[] = [];
  await Promise.all(entries.map((entry) => walk(entry, "", picked)));
  // Directory order is whatever the disk returned; the list a person sees should be stable.
  return picked.sort((a, b) => a.path.localeCompare(b.path));
}

async function walk(entry: FileSystemEntry, prefix: string, out: Picked[]): Promise<void> {
  const path = prefix ? `${prefix}/${entry.name}` : entry.name;

  if (entry.isFile) {
    const file = await new Promise<File | null>((resolve) => {
      (entry as FileSystemFileEntry).file(resolve, () => resolve(null));
    });
    // A file the OS declines to hand over is skipped rather than failing the drop: one
    // unreadable file in a folder of forty is not a reason to refuse the other thirty-nine.
    if (file) out.push({ file, path });
    return;
  }

  // Tens of thousands of files that nobody means when they drop a project.
  if (/^(?:node_modules|\.git|\.venv|__pycache__)$/.test(entry.name)) return;

  const reader = (entry as FileSystemDirectoryEntry).createReader();
  for (;;) {
    // `readEntries` returns at most a hundred per call and signals the end with an empty
    // batch, so a single call would silently truncate any folder larger than that.
    const batch = await new Promise<FileSystemEntry[]>((resolve) => {
      reader.readEntries(resolve, () => resolve([]));
    });
    if (batch.length === 0) return;
    await Promise.all(batch.map((child) => walk(child, path, out)));
  }
}

/** The picker's own answer to the same question. `webkitRelativePath` is set for a folder. */
export function fromInput(files: FileList | null): Picked[] {
  return Array.from(files ?? []).map((file) => ({
    file,
    path: file.webkitRelativePath || file.name,
  }));
}
