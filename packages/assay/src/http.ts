/**
 * Polite, cached HTTP for crawling. Every network read in assay goes through
 * here so that repeat runs are cheap: iterating on extraction recipes should
 * not re-hammer the source site.
 */

import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { PageSnapshot } from "./types.ts";

export interface FetcherOptions {
  /** Directory for the on-disk response cache. */
  cacheDir?: string;
  /** Maximum simultaneous requests. */
  concurrency?: number;
  /** Minimum milliseconds between the start of consecutive requests. */
  delayMs?: number;
  /** Attempts per URL, including the first. */
  retries?: number;
  /** Give up on a single request after this long. */
  timeoutMs?: number;
  /** Refuse bodies larger than this, to avoid swallowing a huge asset. */
  maxBytes?: number;
  userAgent?: string;
  /** Set false to bypass the cache for this run. */
  cache?: boolean;
}

const DEFAULTS = {
  cacheDir: ".assay-cache",
  concurrency: 4,
  delayMs: 200,
  retries: 3,
  timeoutMs: 20_000,
  maxBytes: 5_000_000,
  userAgent:
    "assay/0.1 (+https://github.com/bennor/skills) content-model extraction",
  cache: true,
} satisfies Required<FetcherOptions>;

export class FetchError extends Error {
  readonly url: string;
  readonly status: number | undefined;

  constructor(message: string, url: string, status?: number) {
    super(message);
    this.name = "FetchError";
    this.url = url;
    this.status = status;
  }
}

/** Minimal counting semaphore. */
class Semaphore {
  private active = 0;
  private queue: (() => void)[] = [];
  private readonly limit: number;

  constructor(limit: number) {
    this.limit = limit;
  }

  async acquire(): Promise<() => void> {
    if (this.active >= this.limit) {
      await new Promise<void>((resolve) => this.queue.push(resolve));
    }
    this.active += 1;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.active -= 1;
      this.queue.shift()?.();
    };
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function cachePath(cacheDir: string, url: string, method = "GET"): string {
  // GET stays keyed on the bare URL so existing caches keep working.
  const key = method === "GET" ? url : `${method} ${url}`;
  const hash = createHash("sha256").update(key).digest("hex");
  // Shard by first two chars so directories stay a sane size on big crawls.
  return join(cacheDir, hash.slice(0, 2), `${hash}.json`);
}

/** What a HEAD tells us about a resource we do not want to download. */
export interface ResourceHead {
  url: string;
  status: number;
  contentType: string | null;
  contentLength: number | null;
  fromCache: boolean;
}

export class Fetcher {
  private readonly opts: Required<FetcherOptions>;
  private readonly semaphore: Semaphore;
  private lastStart = 0;

  readonly stats = { network: 0, cache: 0, failed: 0 };

  constructor(options: FetcherOptions = {}) {
    this.opts = { ...DEFAULTS, ...options };
    this.semaphore = new Semaphore(this.opts.concurrency);
  }

  /** Fetch a URL as text, returning a snapshot. Cached on success. */
  async get(url: string): Promise<PageSnapshot> {
    if (this.opts.cache) {
      const hit = await this.readCache(url);
      if (hit) {
        this.stats.cache += 1;
        return hit;
      }
    }

    const release = await this.semaphore.acquire();
    try {
      const snapshot = await this.withRetries(url);
      this.stats.network += 1;
      if (this.opts.cache) await this.writeCache(snapshot);
      return snapshot;
    } catch (error) {
      this.stats.failed += 1;
      throw error;
    } finally {
      release();
    }
  }

  /**
   * HEAD a URL for its status, type and size. Used to probe assets — notably
   * candidate full-size originals — without pulling the bytes down. Falls back
   * to a ranged GET for servers that reject HEAD, which is common enough on
   * CDN-fronted media that ignoring it would produce false negatives.
   */
  async head(url: string): Promise<ResourceHead> {
    if (this.opts.cache) {
      const hit = await this.readHeadCache(url);
      if (hit) {
        this.stats.cache += 1;
        return hit;
      }
    }

    const release = await this.semaphore.acquire();
    try {
      await this.throttle();
      let result = await this.probe(url, "HEAD");
      if (result.status === 405 || result.status === 501) {
        await this.throttle();
        result = await this.probe(url, "GET");
      }
      this.stats.network += 1;
      // Key on the URL asked for, not the post-redirect one, or a redirected
      // asset would miss the cache on every run.
      if (this.opts.cache) await this.writeHeadCache(url, result);
      return result;
    } catch (error) {
      this.stats.failed += 1;
      throw error;
    } finally {
      release();
    }
  }

  /** HEAD many URLs. Failures come back as a status of 0 rather than throwing. */
  async headAll(
    urls: string[],
    onProgress?: (done: number, total: number) => void,
  ): Promise<Map<string, ResourceHead>> {
    const results = new Map<string, ResourceHead>();
    let done = 0;

    await Promise.all(
      urls.map(async (url) => {
        try {
          results.set(url, await this.head(url));
        } catch {
          results.set(url, {
            url,
            status: 0,
            contentType: null,
            contentLength: null,
            fromCache: false,
          });
        } finally {
          onProgress?.(++done, urls.length);
        }
      }),
    );

    return results;
  }

  private async probe(url: string, method: "HEAD" | "GET"): Promise<ResourceHead> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.opts.timeoutMs);

    try {
      const response = await fetch(url, {
        method,
        redirect: "follow",
        signal: controller.signal,
        headers: {
          "user-agent": this.opts.userAgent,
          accept: "*/*",
          // Ask for one byte: enough to read the headers without the payload.
          ...(method === "GET" ? { range: "bytes=0-0" } : {}),
        },
      });

      // A 206 reports the slice length, so prefer the total from Content-Range.
      const range = response.headers.get("content-range");
      const total = range ? Number(range.split("/").at(-1)) : Number.NaN;
      const declared = Number(response.headers.get("content-length") ?? "");

      response.body?.cancel().catch(() => {});

      return {
        url: response.url || url,
        status: response.status,
        contentType: response.headers.get("content-type"),
        contentLength: Number.isFinite(total)
          ? total
          : Number.isFinite(declared)
            ? declared
            : null,
        fromCache: false,
      };
    } finally {
      clearTimeout(timer);
    }
  }

  private async readHeadCache(url: string): Promise<ResourceHead | null> {
    try {
      const raw = await readFile(
        cachePath(this.opts.cacheDir, url, "HEAD"),
        "utf8",
      );
      return { ...(JSON.parse(raw) as ResourceHead), fromCache: true };
    } catch {
      return null;
    }
  }

  private async writeHeadCache(
    requestedUrl: string,
    head: ResourceHead,
  ): Promise<void> {
    const path = cachePath(this.opts.cacheDir, requestedUrl, "HEAD");
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, JSON.stringify(head), "utf8");
  }

  /** Fetch many URLs, resolving per-URL outcomes rather than failing fast. */
  async getAll(
    urls: string[],
    onProgress?: (done: number, total: number) => void,
  ): Promise<{ ok: PageSnapshot[]; failed: { url: string; reason: string }[] }> {
    const ok: PageSnapshot[] = [];
    const failed: { url: string; reason: string }[] = [];
    let done = 0;

    await Promise.all(
      urls.map(async (url) => {
        try {
          ok.push(await this.get(url));
        } catch (error) {
          failed.push({
            url,
            reason: error instanceof Error ? error.message : String(error),
          });
        } finally {
          onProgress?.(++done, urls.length);
        }
      }),
    );

    return { ok, failed };
  }

  private async withRetries(url: string): Promise<PageSnapshot> {
    let lastError: unknown;

    for (let attempt = 1; attempt <= this.opts.retries; attempt += 1) {
      await this.throttle();
      try {
        return await this.once(url);
      } catch (error) {
        lastError = error;
        const status = error instanceof FetchError ? error.status : undefined;
        const retryable =
          status === undefined || status === 429 || status >= 500;
        if (!retryable || attempt === this.opts.retries) break;
        // Exponential backoff with a little jitter.
        await sleep(2 ** attempt * 250 + Math.random() * 250);
      }
    }

    throw lastError instanceof Error
      ? lastError
      : new FetchError(String(lastError), url);
  }

  private async throttle(): Promise<void> {
    const wait = this.lastStart + this.opts.delayMs - Date.now();
    if (wait > 0) await sleep(wait);
    this.lastStart = Date.now();
  }

  private async once(url: string): Promise<PageSnapshot> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.opts.timeoutMs);

    try {
      const response = await fetch(url, {
        redirect: "follow",
        signal: controller.signal,
        headers: {
          "user-agent": this.opts.userAgent,
          accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        },
      });

      if (!response.ok) {
        throw new FetchError(
          `HTTP ${response.status} for ${url}`,
          url,
          response.status,
        );
      }

      const declared = Number(response.headers.get("content-length") ?? "0");
      if (declared > this.opts.maxBytes) {
        throw new FetchError(
          `Body of ${declared} bytes exceeds maxBytes for ${url}`,
          url,
        );
      }

      const html = await response.text();
      if (html.length > this.opts.maxBytes) {
        throw new FetchError(`Body exceeds maxBytes for ${url}`, url);
      }

      return {
        // Prefer the post-redirect URL so clustering sees canonical paths.
        url: response.url || url,
        status: response.status,
        contentType: response.headers.get("content-type"),
        html,
        fetchedAt: new Date().toISOString(),
        fromCache: false,
      };
    } finally {
      clearTimeout(timer);
    }
  }

  private async readCache(url: string): Promise<PageSnapshot | null> {
    try {
      const raw = await readFile(cachePath(this.opts.cacheDir, url), "utf8");
      return { ...(JSON.parse(raw) as PageSnapshot), fromCache: true };
    } catch {
      return null;
    }
  }

  private async writeCache(snapshot: PageSnapshot): Promise<void> {
    const path = cachePath(this.opts.cacheDir, snapshot.url);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, JSON.stringify(snapshot), "utf8");
  }
}

export function isHtml(snapshot: PageSnapshot): boolean {
  const type = snapshot.contentType ?? "";
  return type.includes("html") || type.includes("xml") || type === "";
}
