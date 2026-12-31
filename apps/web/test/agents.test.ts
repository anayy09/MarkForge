/** The page for agent files: what the server lets through, and what a person's answers become (ADR-0027). */
import { describe, expect, it, vi } from "vitest";
import type { Rule } from "@markforge/browser";
import { findMissed, findRules, reviewRules, type AgentCaller } from "@markforge/llm/agent-rules";
import { doubtText } from "@/components/agents/rule-text";
import { questionsFor } from "@/lib/use-agent-project";

const files = [{ path: "CONTRIBUTING.md", text: "Run pnpm test.", kind: "document" as const }, { path: "package.json", text: "{}", kind: "settings" as const }];
const rule = (over: Partial<Rule>): Rule => ({ id: "r", section: "rules", text: "", sources: [], from: "model", doubts: [], ...over });

const verdict = { why: "", support: "supported", value: "high", danger: "none", harm: "" };

class Down extends Error {}
const caller = (answers: (unknown | Error)[], asked: { model: string; user: string }[] = []): AgentCaller => ({
  prompts: { find: { system: "find", user: "{{files}}{{already}}{{focus}}" }, review: { system: "review", user: "{{files}}{{statements}}" }, harm: { system: "harm", user: "{{statements}}" } },
  ask: ({ model, user }) => {
    asked.push({ model: model.name, user });
    const next = answers.shift();
    return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
  },
  after: (e) => (e instanceof Down ? "again" : "next"),
});
const items = (...text: string[]) => ({ items: text.map((t) => ({ section: "rules", source: "CONTRIBUTING.md", quote: "q", text: t })) });

describe("asking the model", () => {
  it("asks about documents and settings apart, and puts both together", async () => {
    const asked: { model: string; user: string }[] = [];
    const { rules } = await findRules(caller([items("a"), items("b")], asked), { files, already: ["Build with `make`."] });
    expect(rules.map((r) => r.text)).toEqual(["a", "b"]);
    expect(asked.map((a) => [a.user.includes("CONTRIBUTING.md"), a.user.includes("package.json"), a.user.includes("Build with `make`.")])).toEqual([[true, false, true], [false, true, true]]);
  });

  it("tries again twice, then goes to the next model, and says which one answered", async () => {
    const asked: { model: string; user: string }[] = [];
    const { model } = await findRules(caller([new Down(), new Down(), new Down(), items("a")], asked), { files: [files[0]!] }, [{ name: "one" }, { name: "two" }]);
    expect(asked.map((a) => a.model)).toEqual(["one", "one", "one", "two"]);
    expect(model).toBe("two");
  });

  it("never lets a model check its own work", async () => {
    const asked: { model: string; user: string }[] = [];
    await reviewRules(caller([{ verdicts: [], clashes: [] }, { lines: [] }], asked), { files, statements: ["a"], writer: "one" }, { review: [{ name: "one" }, { name: "two" }], harm: [{ name: "one" }] });
    expect(asked[0]!.model).toBe("two");
  });

  it("drops what has the wrong shape, and verdicts about lines that do not exist", async () => {
    expect((await findMissed(caller([{ items: [{ text: "no quote" }, 7, null] }]), { files, found: [] })).rules).toEqual([]);
    const review = await reviewRules(caller([{ verdicts: [{ ...verdict, n: 1 }, { ...verdict, n: 9 }], clashes: [{ a: 1, b: 9, why: "" }] }, { lines: [{ n: 9, outcome: "", harm: "possible" }] }]), { files, statements: ["a"], writer: "" });
    expect(review.verdicts.map((v) => v.index)).toEqual([0]);
    expect(review.clashes).toEqual([]);
  });

  it("asks about harm apart, without the documents and their reasons, and needs an answer", async () => {
    const asked: { model: string; user: string }[] = [];
    const answers = [{ verdicts: [{ ...verdict, n: 1 }], clashes: [] }, { lines: [{ n: 1, outcome: "Charges people twice.", harm: "possible" }, { n: 2, outcome: "Hides a failure", harm: "possible" }] }];
    const review = await reviewRules(caller(answers, asked), { files, statements: ["Retry with a new key.", "Keep the exit code 0."], writer: "" });
    expect(review.verdicts).toMatchObject([{ index: 0, danger: "possible", harm: "charges people twice" }, { index: 1, danger: "possible", harm: "hides a failure" }]);
    expect(asked[1]?.user).toBe("1. Retry with a new key.\n2. Keep the exit code 0.");
    await expect(reviewRules(caller([{ verdicts: [], clashes: [] }, {}]), { files, statements: ["a"], writer: "" })).rejects.toThrow(/harm/);
  });
});

describe("the server", () => {
  const post = async (body: unknown, headers: Record<string, string> = {}) => {
    vi.resetModules();
    vi.stubEnv("MODEL_API_KEY", "test-key");
    const { POST } = await import("@/app/api/agents/route");
    return POST(new Request("http://site.example/api/agents", { method: "POST", headers: { "sec-fetch-site": "same-origin", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) }));
  };
  const good = { step: "find", files, already: [], lines: [] };

  it("answers only its own page", async () => {
    expect((await post(good, { "sec-fetch-site": "cross-site" })).status).toBe(403);
  });

  it("refuses what is not one of its three questions, before asking a model", async () => {
    const send = vi.spyOn(globalThis, "fetch");
    for (const bad of ["{", {}, { step: "chat", files }, { ...good, files: [] }, { ...good, files: [{ path: "a" }] }, { ...good, files: [{ path: "a", text: "x".repeat(200_001) }] }, { ...good, lines: ["x".repeat(601)] }, { ...good, files: Array(151).fill(files[0]) }]) {
      expect((await post(bad)).status, JSON.stringify(bad).slice(0, 60)).toBe(400);
    }
    expect(send).not.toHaveBeenCalled();
    send.mockRestore();
  });

  it("says that there is no model where there is no key", async () => {
    vi.resetModules();
    vi.stubEnv("MODEL_API_KEY", "");
    const { GET, POST } = await import("@/app/api/agents/route");
    expect(await GET().json()).toEqual({ available: false });
    expect((await POST(new Request("http://site.example/api/agents", { method: "POST", headers: { "sec-fetch-site": "same-origin" }, body: JSON.stringify(good) }))).status).toBe(503);
  });

  it("never tells a visitor what the model's address answered", async () => {
    const send = vi.spyOn(globalThis, "fetch").mockImplementation(() => Promise.resolve(new Response("secret detail test-key", { status: 401 })));
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    const response = await post(good);
    expect(response.status).toBe(502);
    expect(await response.text()).not.toMatch(/secret detail|test-key/);
    expect(JSON.stringify(quiet.mock.calls)).not.toMatch(/secret detail|test-key/);
    send.mockRestore();
    quiet.mockRestore();
  });
});

describe("the questions", () => {
  it("asks for what no file says, and not for what these files do say", () => {
    const asked = (...rules: Partial<Rule>[]) => questionsFor(rules.map(rule)).map((q) => q.ask);
    expect(asked()).toHaveLength(5);
    const known = asked({ section: "commands", text: "Run the tests with `pnpm test`." }, { section: "testing", text: "Run a single test with `pnpm test <file>`." }, { section: "pullRequests", text: "One change each." });
    expect(known).toEqual(["What should an AI tool never touch?", "What do newcomers get wrong most often?"]);
  });

  it("does not ask about what their own file says", () => {
    const asked = questionsFor([], "Never edit legacy/.\n`pnpm test` runs all tests\nPull requests need one approval.").map((q) => q.ask);
    expect(asked).toEqual(["What do newcomers get wrong most often?", "Nothing says how to run a single test. How do you do it?"]);
  });

  it("turns an answer into a line, and a command into code", () => {
    const [never, wrong, single] = questionsFor([]);
    expect(never!.say("the legacy folder")).toBe("Never touch the legacy folder.");
    expect(never!.say("Never touch legacy/.")).toBe("Never touch legacy/.");
    expect(wrong!.say("they forget the generator")).toBe("Often done wrong: they forget the generator.");
    expect(single!.say("pnpm test src/cart.test.ts")).toBe("Run a single test like this: `pnpm test src/cart.test.ts`.");
  });
});

it("says why a line needs a look, in whole sentences", () => {
  expect(doubtText({ kind: "risky", why: "deletes or overwrites" })).toBe("It deletes or overwrites");
  expect(doubtText({ kind: "conflict", why: "says npm, and the project uses pnpm" })).toBe("It says npm, and the project uses pnpm");
  expect(doubtText({ kind: "conflict", why: "the project has no docs/a.md" })).toBe("The project has no docs/a.md");
});
