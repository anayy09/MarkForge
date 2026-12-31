import { expect, it, vi } from "vitest";

const convert = vi.hoisted(() => vi.fn(async () => ({
  bytes: new Uint8Array(), document: {}, diagnostics: [], decisions: [],
  assets: [{ path: "media/a.png", bytes: new Uint8Array([1]), mediaType: "image/png" }],
})));
vi.mock("@markforge/core", async (original) => ({ ...(await original<object>()), convert }));

import { convertInBrowser } from "../src/index.js";

// The engine ignores an option it does not know, so a wrong name here would switch a feature off
// without any error.
it("hands the reader options to the engine by the engine's name, and its files back", async () => {
  const result = await convertInBrowser(new Uint8Array(), {
    from: "md", to: "md", markdownInput: { cleanAssistantText: true },
  });
  expect(convert).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({ markdownInput: { cleanAssistantText: true } }),
  );
  expect(result.assets.map((a) => a.path)).toEqual(["media/a.png"]);
});
