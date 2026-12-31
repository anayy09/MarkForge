import type { Assist } from "@markforge/core";

/**
 * The PDF reader, handed to `@markforge/core` by every command that reads documents.
 *
 * Core cannot import it: the reader needs Node, and core also runs in a browser. It is loaded on
 * first use because it is large and most conversions never need it. Unlike the rest of `Assist`
 * it is not something the user opts into, so it is always present.
 */
export const nodePdfReader: NonNullable<Assist["readPdf"]> = async (bytes, options) =>
  (await import("@markforge/adapters-pdf")).readPdf(bytes, options);
