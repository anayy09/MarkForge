import { afterEach, describe, expect, it, vi } from "vitest";
import { modelAddress } from "../src/llm-config.js";

describe("where the models are", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("is the flag, then the environment, then the default", () => {
    vi.stubEnv("MODEL_API_BASE_URL", "https://models.example/v1/");
    expect(modelAddress({ llmBaseUrl: "https://flag.example/v1" })).toBe("https://flag.example/v1");
    expect(modelAddress({})).toBe("https://models.example/v1");
    vi.stubEnv("MODEL_API_BASE_URL", "");
    expect(modelAddress({})).toMatch(/^https:\/\/.+\/v1$/);
  });

  it("does not move recorded answers, which are filed under the address they came from", () => {
    const recorded = modelAddress({ llmCacheMode: "readOnly" });
    vi.stubEnv("MODEL_API_BASE_URL", "https://models.example/v1");
    expect(modelAddress({ llmCacheMode: "readOnly" })).toBe(recorded);
  });
});
