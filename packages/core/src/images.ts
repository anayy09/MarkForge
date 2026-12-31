/**
 * Loading the pictures a document points at.
 *
 * Markdown and HTML name an image by URL and carry no bytes, so a Word or PDF writer had
 * nothing to embed and wrote `[alt text]`. This fills the resource table before rendering.
 *
 * `data:` URLs are decoded everywhere. Anything else goes through a resolver the host
 * supplies, because only the host knows what it may read: the CLI reads files beside the
 * document, the web app reads files the user dropped, a server reads nothing. Nothing here
 * opens a file or a connection.
 */
import {
  DiagnosticBag,
  DiagnosticCode,
  base64,
  contentHashOfBytes,
  fromBase64,
  visit,
  type AnyNode,
  type MarkForgeDocument,
  type Resource,
} from "@markforge/ir";

/** Returns the bytes for an image URL, or `undefined` when the host will not or cannot read it. */
export type ImageResolver = (url: string) => Promise<Uint8Array | undefined>;

export interface ImageOptions {
  resolve?: ImageResolver;
}

/** Attaches bytes, media type and pixel size to every image that names a loadable URL. */
export async function attachImages(
  document: MarkForgeDocument,
  options: ImageOptions = {},
): Promise<DiagnosticBag> {
  const diagnostics = new DiagnosticBag({ kind: "adapter", name: "@markforge/core", version: "0.1.0" });
  const images: AnyNode[] = [];
  visit(document.body as unknown as AnyNode, (n) => {
    if (n.type === "image" && typeof n["url"] === "string" && n["resourceId"] === undefined) images.push(n);
  });
  if (images.length === 0) return diagnostics;

  const byHash = new Map<string, string>();
  for (const [id, r] of Object.entries(document.resources ?? {})) byHash.set(r.contentHash, id);
  const byUrl = new Map<string, string | undefined>();

  for (const image of images) {
    const url = image["url"] as string;
    if (!byUrl.has(url)) byUrl.set(url, await load(url));
    const id = byUrl.get(url);
    if (id !== undefined) image["resourceId"] = id;
  }
  return diagnostics;

  async function load(url: string): Promise<string | undefined> {
    let bytes: Uint8Array | undefined;
    let reason = options.resolve ? "it was not found" : "only the document itself can be read here, not the files beside it";
    let attempted = false;
    if (/^data:/i.test(url)) {
      bytes = decodeDataUrl(url);
      reason = "its data: address could not be decoded";
    } else if (options.resolve) {
      try {
        bytes = await options.resolve(url);
      // degradation: emits MF-IMAGE-0001 below, naming the picture and the reason.
      } catch (e) {
        reason = e instanceof Error ? e.message : String(e);
        attempted = true;
      }
    }
    const label = url.length > 80 ? `${url.slice(0, 77)}...` : url;
    if (bytes === undefined || bytes.length === 0) {
      const remote = /^(https?:)?\/\//i.test(url);
      if (remote && !attempted) {
        diagnostics.lost(DiagnosticCode.IMAGE_REMOTE_SKIPPED, "image", `The picture at ${label} is on the web and was not downloaded, so its description is shown instead.`);
      } else {
        diagnostics.lost(DiagnosticCode.IMAGE_NOT_LOADED, "image", `The picture ${label} could not be added: ${reason}. Its description is shown instead.`);
      }
      return undefined;
    }
    const info = inspectImage(bytes);
    if (!info) {
      diagnostics.lost(DiagnosticCode.IMAGE_FORMAT_UNSUPPORTED, "image", `${label} is not a picture format MarkForge recognises, so its description is shown instead.`);
      return undefined;
    }
    const contentHash = contentHashOfBytes(bytes);
    const known = byHash.get(contentHash);
    if (known !== undefined) return known;
    const table = (document.resources ??= {});
    let n = Object.keys(table).length;
    while (table[`r${n}`] !== undefined) n += 1;
    const resourceId = `r${n}`;
    const resource: Resource = { resourceId, mediaType: info.mediaType, contentHash, byteLength: bytes.length, data: base64(bytes) };
    if (info.widthPx && info.heightPx) {
      resource.widthPx = info.widthPx;
      resource.heightPx = info.heightPx;
    }
    table[resourceId] = resource;
    byHash.set(contentHash, resourceId);
    return resourceId;
  }
}

/**
 * Fills in the natural size of pictures a reader carried over without looking inside. A writer
 * needs it to know whether the size on the page is worth stating.
 */
export function measureImages(document: MarkForgeDocument): void {
  for (const resource of Object.values(document.resources ?? {})) {
    if (resource.widthPx !== undefined || typeof resource.data !== "string" || !resource.mediaType.startsWith("image/")) continue;
    const info = inspectImage(fromBase64(resource.data));
    if (info?.widthPx === undefined || info.heightPx === undefined) continue;
    resource.widthPx = info.widthPx;
    resource.heightPx = info.heightPx;
  }
}

function decodeDataUrl(url: string): Uint8Array | undefined {
  const m = /^data:([^,]*),([\s\S]*)$/i.exec(url);
  if (!m) return undefined;
  try {
    const payload = decodeURIComponent(m[2]!);
    if (/;\s*base64\s*$/i.test(m[1]!)) return fromBase64(payload.replace(/\s+/g, ""));
    return new TextEncoder().encode(payload);
  // degradation: caller-diagnoses: `undefined` becomes MF-IMAGE-0001 at the call site.
  } catch {
    return undefined;
  }
}

export interface ImageInfo {
  mediaType: string;
  /** CSS pixels, at 96 per inch: a 300 dpi scan is its printed size, not its pixel count. */
  widthPx?: number;
  heightPx?: number;
}

/** Reads the format and size from the picture's own header; the file name is not trusted. */
export function inspectImage(b: Uint8Array): ImageInfo | undefined {
  const ascii = (at: number, n: number): string => String.fromCharCode(...b.subarray(at, at + n));
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const sized = (mediaType: string, w: number, h: number, dpiX = 96, dpiY = dpiX): ImageInfo =>
    w > 0 && h > 0
      ? { mediaType, widthPx: Math.max(1, Math.round((w * 96) / dpiX)), heightPx: Math.max(1, Math.round((h * 96) / dpiY)) }
      : { mediaType };

  if (b.length > 24 && b[0] === 0x89 && ascii(1, 3) === "PNG") {
    let dpi = 96;
    for (let at = 8; at + 12 <= b.length; ) {
      const length = view.getUint32(at);
      const type = ascii(at + 4, 4);
      if (type === "pHYs" && at + 17 <= b.length && b[at + 16] === 1) dpi = view.getUint32(at + 8) * 0.0254;
      if (type === "IDAT" || type === "IEND") break;
      at += 12 + length;
    }
    return sized("image/png", view.getUint32(16), view.getUint32(20), plausibleDpi(dpi));
  }
  if (b.length > 4 && b[0] === 0xff && b[1] === 0xd8) {
    let dpi = 96;
    for (let at = 2; at + 9 < b.length; ) {
      if (b[at] !== 0xff) { at += 1; continue; }
      const marker = b[at + 1]!;
      if (marker === 0xff) { at += 1; continue; }
      if (marker === 0xe0 && ascii(at + 4, 4) === "JFIF" && at + 14 < b.length) {
        const unit = b[at + 11];
        const x = view.getUint16(at + 12);
        if (unit === 1) dpi = x;
        if (unit === 2) dpi = x * 2.54;
      }
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        return sized("image/jpeg", view.getUint16(at + 7), view.getUint16(at + 5), plausibleDpi(dpi));
      }
      at += 2 + view.getUint16(at + 2);
    }
    return { mediaType: "image/jpeg" };
  }
  if (b.length > 10 && ascii(0, 4) === "GIF8") return sized("image/gif", view.getUint16(6, true), view.getUint16(8, true));
  if (b.length > 30 && ascii(0, 4) === "RIFF" && ascii(8, 4) === "WEBP") {
    const kind = ascii(12, 4);
    if (kind === "VP8X") return sized("image/webp", 1 + (b[24]! | (b[25]! << 8) | (b[26]! << 16)), 1 + (b[27]! | (b[28]! << 8) | (b[29]! << 16)));
    if (kind === "VP8 ") return sized("image/webp", view.getUint16(26, true) & 0x3fff, view.getUint16(28, true) & 0x3fff);
    if (kind === "VP8L") {
      const bits = view.getUint32(21, true);
      return sized("image/webp", (bits & 0x3fff) + 1, ((bits >> 14) & 0x3fff) + 1);
    }
    return { mediaType: "image/webp" };
  }
  if (b.length > 26 && ascii(0, 2) === "BM") return sized("image/bmp", view.getInt32(18, true), Math.abs(view.getInt32(22, true)));
  if (b.length > 8 && (ascii(0, 4) === "II*\0" || ascii(0, 4) === "MM\0*")) return { mediaType: "image/tiff" };
  if (b.length > 44 && view.getUint32(0, true) === 1 && ascii(40, 4) === " EMF") return { mediaType: "image/x-emf" };
  if (b.length > 4 && view.getUint32(0, true) === 0x9ac6cdd7) return { mediaType: "image/x-wmf" };

  const head = new TextDecoder().decode(b.subarray(0, 4096));
  const svg = /<svg\b[^>]*>/i.exec(head);
  if (svg) {
    const attr = (name: string): number => {
      const m = new RegExp(`\\s${name}\\s*=\\s*["']\\s*([\\d.]+)\\s*(px|pt|in|cm|mm)?\\s*["']`, "i").exec(svg[0]);
      const unit = { px: 1, pt: 4 / 3, in: 96, cm: 96 / 2.54, mm: 96 / 25.4 }[(m?.[2] ?? "px").toLowerCase()] ?? 1;
      return m ? Number(m[1]) * unit : 0;
    };
    const box = /\sviewBox\s*=\s*["']\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(svg[0]);
    return sized("image/svg+xml", attr("width") || Number(box?.[1] ?? 0), attr("height") || Number(box?.[2] ?? 0));
  }
  return undefined;
}

/** Cameras write 1 or 0 for "unknown"; a value outside print range is not a size. */
const plausibleDpi = (dpi: number): number => (Number.isFinite(dpi) && dpi >= 50 && dpi <= 2400 ? dpi : 96);
