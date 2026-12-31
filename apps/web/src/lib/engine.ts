"use client";

import type {
  AssetUrls,
  EngineRequest,
  EngineResponses,
  FromWorker,
  Progress,
  ToWorker,
} from "@/lib/engine-protocol";

/**
 * The engine, as the page sees it: requests go in, answers come out, the page never waits.
 *
 * `next.config.ts` reads the addresses out of the manifest `scripts/prepare-assets.mjs` writes.
 * Each name carries a hash of the file's content, so a new release is a new address and a
 * returning visitor cannot be served last month's engine from the browser cache.
 */
export const assets = JSON.parse(process.env.NEXT_PUBLIC_MARKFORGE_ASSETS ?? "{}") as AssetUrls;

/** Longer than any honest conversion seen so far, and short enough to still be waiting for. */
const TIME_LIMIT_MS = 60_000;

export class TimeLimitError extends Error {
  constructor() {
    super(
      "This was taking more than a minute, so it was stopped. Very long documents, or ones with " +
        "very large tables, can do that. Try converting it in smaller parts.",
    );
  }
}

/** The converter itself could not start, as opposed to a document it could not convert. */
export class EngineLoadError extends Error {}

interface RunOptions {
  signal?: AbortSignal;
  onProgress?: (p: Progress) => void;
}

interface Job {
  id: number;
  request: EngineRequest;
  resolve: (value: unknown) => void;
  reject: (reason: unknown) => void;
  onProgress: ((p: Progress) => void) | undefined;
}

class EngineWorker {
  private worker: Worker | undefined;
  private ready = false;
  private queue: Job[] = [];
  private current: Job | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private nextId = 1;

  /** Starts loading the engine, so that the first conversion does not wait for it. */
  warm(): void {
    this.start();
  }

  run<R extends EngineRequest>(
    request: R,
    { signal, onProgress }: RunOptions = {},
  ): Promise<EngineResponses[R["kind"]]> {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) {
        reject(signal.reason);
        return;
      }
      const job: Job = {
        id: this.nextId++,
        request,
        resolve: resolve as (value: unknown) => void,
        reject,
        onProgress,
      };
      signal?.addEventListener("abort", () => this.cancel(job, signal.reason), { once: true });
      this.queue.push(job);
      this.next();
    });
  }

  private cancel(job: Job, reason: unknown): void {
    if (this.current === job) {
      // Synchronous code cannot be interrupted, so the worker goes with the conversion.
      this.stop();
      job.reject(reason);
      this.next();
      return;
    }
    const at = this.queue.indexOf(job);
    if (at < 0) return; // Already answered.
    this.queue.splice(at, 1);
    job.reject(reason);
  }

  private start(): void {
    if (this.worker) return;
    const worker = new Worker(assets.worker);
    this.worker = worker;
    this.ready = false;
    worker.onmessage = (event) => this.receive(event.data as FromWorker);
    worker.onerror = () =>
      this.fail(new EngineLoadError("The converter could not be loaded. Check your connection and try again."));
    worker.postMessage({ init: assets } satisfies ToWorker);
  }

  private stop(): void {
    clearTimeout(this.timer);
    this.worker?.terminate();
    this.worker = undefined;
    this.ready = false;
    this.current = undefined;
  }

  /** The worker is gone. Everything waiting on it hears so, and the next request starts another. */
  private fail(error: Error): void {
    const waiting = [...(this.current ? [this.current] : []), ...this.queue];
    this.queue = [];
    this.stop();
    for (const job of waiting) job.reject(error);
  }

  private next(): void {
    if (this.current || this.queue.length === 0) return;
    this.start();
    if (!this.ready) return;
    const job = this.queue.shift();
    if (!job) return;
    this.current = job;
    this.limit(job);
    this.worker?.postMessage({ id: job.id, request: job.request } satisfies ToWorker);
  }

  private limit(job: Job): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.cancel(job, new TimeLimitError()), TIME_LIMIT_MS);
  }

  private receive(message: FromWorker): void {
    if ("ready" in message) {
      this.ready = true;
      this.next();
      return;
    }
    if ("failed" in message) {
      this.fail(new EngineLoadError(message.failed));
      return;
    }
    const job = this.current;
    if (!job || job.id !== message.id) return;
    if ("progress" in message) {
      // A download that is moving is not a conversion that is stuck.
      this.limit(job);
      job.onProgress?.(message.progress);
      return;
    }
    clearTimeout(this.timer);
    this.current = undefined;
    if ("error" in message) job.reject(new Error(message.error));
    else job.resolve(message.value);
    this.next();
  }
}

export const engine = new EngineWorker();

export const isAbort = (e: unknown): boolean => e instanceof DOMException && e.name === "AbortError";
