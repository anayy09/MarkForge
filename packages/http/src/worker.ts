/** Runs conversions in a separate process. Started by `index.ts`, which holds the limits. */
import { convert, type ConvertOptions, type Format } from "@markforge/core";
import { answerJobs } from "@markforge/core/node";
import { createNodePdfRenderer } from "@markforge/typst-node";

export interface Job {
  bytes: Uint8Array;
  from: Format;
  to: Format;
  path?: string;
  images?: NonNullable<NonNullable<ConvertOptions["markdown"]>["images"]>;
}

const renderPdf = createNodePdfRenderer();

// No `assist` and no image reader: this surface reaches neither a model, nor a file, nor the web.
answerJobs<Job>(async ({ bytes, from, to, path, images }) => {
  const { bytes: output, diagnostics, assets } = await convert(bytes, {
    from,
    to,
    pdf: { render: renderPdf },
    ...(path !== undefined ? { path } : {}),
    ...(images !== undefined ? { markdown: { images } } : {}),
  });
  return { bytes: output, diagnostics, assets };
});
