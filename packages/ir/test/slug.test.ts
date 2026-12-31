import { describe, expect, it } from "vitest";
import { createSlugger, headingSlug } from "../src/index.js";

describe("heading anchors", () => {
  it.each([
    ["Getting Started", "getting-started"],
    ["What's new in v2.0?", "whats-new-in-v20"],
    ["snake_case & more", "snake_case--more"],
    ["Über uns", "über-uns"],
    ["中文 标题", "中文-标题"],
  ])("spells %s the way GitHub does", (text, slug) => {
    expect(headingSlug(text)).toBe(slug);
  });

  it("numbers repeats from one and never collides with a heading that looks numbered", () => {
    const slug = createSlugger();
    expect(["Setup", "Setup", "Setup-1", "Setup", "!!!"].map(slug)).toEqual(["setup", "setup-1", "setup-1-1", "setup-2", "section"]);
  });
});
