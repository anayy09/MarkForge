/**
 * The HTTP surface, including the two claims SPEC §8 makes about it that are not about
 * conversion at all: stateless, and no document retention.
 *
 * Conversion correctness is not re-tested here — `@markforge/core` owns that, and a copy
 * of those assertions against a socket would only ever fail at the same time. What this
 * file tests is the surface: that the route table is the whole route table, that a body
 * cap is enforced during the read rather than trusted from a header, and that nothing on
 * this path can reach a model.
 */
import { describe, expect, it, afterAll, beforeAll } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { connect } from "node:net";
import type { Server } from "node:http";
import { createServer, ROUTES, DEFAULT_MAX_BODY_BYTES, type ServerOptions } from "../src/index.js";

const REPO = fileURLToPath(new URL("../../../", import.meta.url));
const fixture = (p: string) => new Uint8Array(readFileSync(REPO + p));

let server: Server;
let base: string;

beforeAll(async () => {
  server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  base = `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 0}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe("the route table", () => {
  it("has exactly two routes, and neither addresses stored content", () => {
    expect(ROUTES).toHaveLength(2);
    // The property that matters is not the count. A retention bug needs somewhere to put
    // the document and a way to get it back; this asserts there is no second half. Any
    // route with a path parameter would be one.
    for (const route of ROUTES) {
      expect(route.path).not.toMatch(/[:*]/);
    }
    expect(ROUTES.filter((r) => r.method === "GET").map((r) => r.path)).toEqual(["/health"]);
  });

  it("refuses an unknown route by naming the whole table", async () => {
    const res = await fetch(`${base}/documents/abc123`);
    expect(res.status).toBe(404);
    const body = (await res.json()) as { error: string };
    expect(body.error).toContain("POST /convert");
    expect(body.error).toContain("GET /health");
  });
});

describe("GET /health", () => {
  it("states the retention posture in the payload, not only in the docs", async () => {
    const res = await fetch(`${base}/health`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.stateless).toBe(true);
    expect(body.documentRetention).toBe("none");
    expect(body.outputFormats).toEqual(["md", "docx", "html", "pdf"]);
  });
});

describe("POST /convert", () => {
  it("converts markdown to html and returns the bytes with no wrapper", async () => {
    const res = await fetch(`${base}/convert?from=md&to=html`, {
      method: "POST",
      body: fixture("fixtures/md/clean-report.md"),
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/html");
    expect(res.headers.get("cache-control")).toBe("no-store");
    const text = await res.text();
    expect(text).toContain("<h1");
  });

  it("returns bytes identical to the same conversion through @markforge/core", async () => {
    // The parity claim in miniature, at the package boundary. The four-surface version is
    // scripts/check-surface-parity.mjs; this one fails faster and points at this file.
    const { convert } = await import("@markforge/core");
    const bytes = fixture("fixtures/md/clean-report.md");
    const direct = await convert(bytes, { from: "md", to: "html" });
    const res = await fetch(`${base}/convert?from=md&to=html`, { method: "POST", body: bytes });
    const served = new Uint8Array(await res.arrayBuffer());
    expect(Buffer.from(served).equals(Buffer.from(direct.bytes))).toBe(true);
  });

  it("infers the input format from a supplied filename", async () => {
    const res = await fetch(`${base}/convert?filename=report.md&to=html`, {
      method: "POST",
      body: fixture("fixtures/md/clean-report.md"),
    });
    expect(res.status).toBe(200);
  });

  it("reports diagnostics in headers so the body stays exactly the output bytes", async () => {
    const res = await fetch(`${base}/convert?from=md&to=html`, {
      method: "POST",
      body: fixture("fixtures/md/clean-report.md"),
    });
    expect(res.headers.get("x-markforge-diagnostics")).toMatch(/^\d+$/);
    expect(res.headers.get("x-markforge-lossy")).toMatch(/^(true|false)$/);
  });

  it("refuses an input-only output format by name", async () => {
    const res = await fetch(`${base}/convert?from=md&to=xlsx`, {
      method: "POST",
      body: fixture("fixtures/md/clean-report.md"),
    });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toContain("input format only");
  });

  it("refuses an empty body rather than converting nothing", async () => {
    const res = await fetch(`${base}/convert?from=md&to=html`, { method: "POST", body: "" });
    expect(res.status).toBe(400);
  });

  it("enforces the body cap during the read, not from the content-length header", async () => {
    // A dedicated server with a tiny cap, and a body sent without a declared length: the
    // header check cannot fire, so only the running total can refuse this. A cap that
    // trusted `content-length` would pass this test's sibling and fail here.
    const small = createServer({ maxBodyBytes: 64 });
    await new Promise<void>((resolve) => small.listen(0, "127.0.0.1", resolve));
    const addr = small.address();
    const url = `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 0}/convert?from=md&to=html`;
    try {
      const stream = new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode("# heading\n\n" + "x".repeat(500)));
          controller.close();
        },
      });
      const res = await fetch(url, { method: "POST", body: stream, duplex: "half" } as RequestInit);
      expect(res.status).toBe(413);
    } finally {
      await new Promise<void>((resolve) => small.close(() => resolve()));
    }
  });

  it("has a default cap, so an unconfigured server is not unbounded", () => {
    expect(DEFAULT_MAX_BODY_BYTES).toBe(32 * 1024 * 1024);
  });
});

/** Runs `use` against a server of its own, so limits can be set low without touching the others. */
async function withServer(options: ServerOptions, use: (base: string, port: number) => Promise<void>): Promise<void> {
  const own = createServer(options);
  await new Promise<void>((resolve) => own.listen(0, "127.0.0.1", resolve));
  const addr = own.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  try {
    await use(`http://127.0.0.1:${port}`, port);
  } finally {
    own.closeAllConnections();
    await new Promise<void>((resolve) => own.close(() => resolve()));
  }
}

/** Sends bytes as they are, for requests no well-behaved client would make. */
const raw = (port: number, text: string): Promise<string> =>
  new Promise((resolve, reject) => {
    const socket = connect(port, "127.0.0.1", () => socket.write(text));
    let out = "";
    socket.on("data", (d) => (out += d.toString("utf8")));
    socket.on("close", () => resolve(out));
    socket.on("error", reject);
  });

describe("requests meant to break the server", () => {
  it.each([
    ["an address that is only slashes", "GET // HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n", "400"],
    ["a Host that is not a host", "GET /health HTTP/1.1\r\nHost: a b[\r\nConnection: close\r\n\r\n", "400"],
  ])("answers %s and keeps running", async (_what, request, status) => {
    await withServer({}, async (own, port) => {
      expect((await raw(port, request)).split("\r\n")[0]).toContain(status);
      expect((await fetch(`${own}/health`)).status).toBe(200);
    });
  });

  it("refuses a name that a web page could point at this machine", async () => {
    const ask = (host: string) => `GET /health HTTP/1.1\r\nHost: ${host}\r\nConnection: close\r\n\r\n`;
    await withServer({ allowedHosts: ["docs.internal"] }, async (_own, port) => {
      const refused = await raw(port, ask("evil.example"));
      expect(refused).toMatch(/^HTTP\/1\.1 403/);
      expect(refused).toContain("--allow-host");
      for (const host of ["localhost:3000", "127.0.0.1", "[::1]:80", "DOCS.internal:3000"]) {
        expect(await raw(port, ask(host)), host).toMatch(/^HTTP\/1\.1 200/);
      }
    });
  });

  it("stops a conversion that takes too long, and carries on", async () => {
    await withServer({ limits: { timeoutMs: 1 } }, async (own) => {
      const res = await fetch(`${own}/convert?from=md&to=html`, { method: "POST", body: "# slow" });
      expect(res.status).toBe(408);
      expect(((await res.json()) as { error: string }).error).toContain("Try a smaller document");
      expect((await fetch(`${own}/health`)).status).toBe(200);
    });
  });

  it("stops a conversion that needs too much memory, and carries on", async () => {
    await withServer({ limits: { maxMemoryMb: 12 } }, async (own) => {
      const res = await fetch(`${own}/convert?from=md&to=html`, { method: "POST", body: "- item\n".repeat(50_000) });
      expect(res.status).toBe(413);
      expect(((await res.json()) as { error: string }).error).toContain("memory");
      expect((await fetch(`${own}/health`)).status).toBe(200);
    });
  });

  it("refuses more work than it can do, and says when to try again", async () => {
    await withServer({ maxConcurrent: 1 }, async (own) => {
      let finish = (): void => {};
      const slow = new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode("# first\n"));
          finish = () => controller.close();
        },
      });
      const first = fetch(`${own}/convert?from=md&to=html`, { method: "POST", body: slow, duplex: "half" } as RequestInit);
      await new Promise((r) => setTimeout(r, 200));
      const second = await fetch(`${own}/convert?from=md&to=html`, { method: "POST", body: "# second" });
      expect(second.status).toBe(503);
      expect(second.headers.get("retry-after")).toBe("2");
      finish();
      expect((await first).status).toBe(200);
      // The place is given back.
      expect((await fetch(`${own}/convert?from=md&to=html`, { method: "POST", body: "# third" })).status).toBe(200);
    });
  });

  it("does not hang or fail when a client leaves mid-upload", async () => {
    await withServer({ maxConcurrent: 1 }, async (own, port) => {
      const socket = connect(port, "127.0.0.1", () =>
        socket.write("POST /convert?from=md&to=html HTTP/1.1\r\nHost: localhost\r\nContent-Length: 100\r\n\r\n# hal"));
      await new Promise((r) => setTimeout(r, 150));
      socket.destroy();
      await new Promise((r) => setTimeout(r, 150));
      expect((await fetch(`${own}/convert?from=md&to=html`, { method: "POST", body: "# next" })).status).toBe(200);
    });
  });
});

describe("what it says when it cannot convert", () => {
  const post = async (query: string, body = "# x") => {
    const res = await fetch(`${base}/convert?${query}`, { method: "POST", body });
    return { status: res.status, error: ((await res.json()) as { error: string }).error };
  };
  it("explains old and unknown files", async () => {
    expect((await post("filename=old.doc&to=md")).error).toContain("Open it in Word and save it as .docx");
    expect((await post("filename=paper.pdf&to=md")).error).toContain("command line tool");
    expect((await post("from=md&to=html&images=all")).error).toContain("files, embed, omit");
  });
  it("says that pictures beside the document were never sent, not that they are missing", async () => {
    const res = await fetch(`${base}/convert?from=md&to=docx&json=1`, { method: "POST", body: "![a](a.png)" });
    const { diagnostics } = (await res.json()) as { diagnostics: { message: string }[] };
    expect(diagnostics.map((d) => d.message).join()).toContain("only the document itself can be read here");
  });
  it("reads a .txt file as Markdown", async () => {
    const res = await fetch(`${base}/convert?filename=notes.txt&to=html`, { method: "POST", body: "# Notes" });
    expect(await res.text()).toContain("Notes</h1>");
  });
});

describe("a page on another origin", () => {
  it("is answered before it posts, when the operator allowed it, and not otherwise", async () => {
    const own = createServer({ allowedOrigins: ["https://ok.example"] });
    await new Promise<void>((r) => own.listen(0, "127.0.0.1", r));
    const at = `http://127.0.0.1:${(own.address() as { port: number }).port}/convert`;
    try {
      const ask = (origin: string) => fetch(at, { method: "OPTIONS", headers: { origin } });
      const allowed = await ask("https://ok.example");
      expect(allowed.status).toBe(204);
      expect(allowed.headers.get("access-control-allow-headers")).toBe("Content-Type");
      const refused = await ask("https://evil.example");
      expect(refused.status).toBe(404);
      expect(refused.headers.get("access-control-allow-origin")).toBeNull();
    } finally {
      await new Promise((r) => own.close(r));
    }
  });
});

describe("the LLM is unreachable from this surface", () => {
  it("declares no dependency on @markforge/llm", () => {
    const pkg = JSON.parse(readFileSync(REPO + "packages/http/package.json", "utf8")) as {
      dependencies: Record<string, string>;
    };
    // SPEC §11's dependency rule is CI-enforced for adapters and renderers. A new surface
    // must not become the loophole, and the cheapest way to prove it is not one is that
    // the edge does not exist — checked here as well as in scripts/check-docs.mjs, because
    // this is the file someone adding an LLM feature to the server would be editing.
    expect(Object.keys(pkg.dependencies)).not.toContain("@markforge/llm");
  });

  it("says so in /health rather than leaving it to be assumed", async () => {
    const body = (await (await fetch(`${base}/health`)).json()) as { llm: string };
    expect(body.llm).toContain("unavailable");
  });
});
