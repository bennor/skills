/**
 * Build a URL inventory for a site. Prefers robots.txt + sitemaps, because a
 * sitemap is the site telling you what it thinks its pages are. Falls back to
 * a same-origin breadth-first crawl when there is no usable sitemap.
 */

import * as cheerio from "cheerio";
import { Fetcher, isHtml } from "./http.ts";
import { isAssetUrl, normaliseUrl, sameOrigin } from "./url.ts";
import type { Inventory, InventoryEntry } from "./types.ts";

export interface DiscoverOptions {
  /** Hard ceiling on inventory size. */
  maxPages?: number;
  /** Crawl depth when falling back from sitemaps. */
  maxDepth?: number;
  /** Skip sitemap discovery and crawl instead. */
  crawlOnly?: boolean;
  /** Ignore robots.txt Disallow rules. Off by default, deliberately. */
  ignoreRobots?: boolean;
  onProgress?: (message: string) => void;
}

interface Robots {
  sitemaps: string[];
  disallowed: string[];
}

/** Parse the `*` user-agent group of a robots.txt. */
export function parseRobots(text: string): Robots {
  const sitemaps: string[] = [];
  const disallowed: string[] = [];
  let appliesToUs = false;

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, "").trim();
    if (!line) continue;

    const separator = line.indexOf(":");
    if (separator === -1) continue;

    const field = line.slice(0, separator).trim().toLowerCase();
    const value = line.slice(separator + 1).trim();
    if (!value) continue;

    // Sitemap directives are global, not scoped to a user-agent group.
    if (field === "sitemap") {
      sitemaps.push(value);
    } else if (field === "user-agent") {
      appliesToUs = value === "*";
    } else if (field === "disallow" && appliesToUs) {
      disallowed.push(value);
    }
  }

  return { sitemaps, disallowed };
}

function isDisallowed(url: string, disallowed: string[]): boolean {
  if (disallowed.length === 0) return false;
  let path: string;
  try {
    const parsed = new URL(url);
    path = parsed.pathname + parsed.search;
  } catch {
    return false;
  }
  // Prefix match, which is what robots.txt specifies. `Disallow: /` blocks all.
  return disallowed.some((prefix) => prefix !== "" && path.startsWith(prefix));
}

/** Read a sitemap or sitemap index, following nested indexes. */
async function readSitemap(
  fetcher: Fetcher,
  sitemapUrl: string,
  seen: Set<string>,
  onProgress?: (message: string) => void,
): Promise<{ entries: InventoryEntry[]; read: string[] }> {
  if (seen.has(sitemapUrl)) return { entries: [], read: [] };
  seen.add(sitemapUrl);

  let html: string;
  try {
    const snapshot = await fetcher.get(sitemapUrl);
    html = snapshot.html;
  } catch {
    onProgress?.(`  sitemap unreadable: ${sitemapUrl}`);
    return { entries: [], read: [] };
  }

  const $ = cheerio.load(html, { xmlMode: true });
  const entries: InventoryEntry[] = [];
  const read = [sitemapUrl];

  // A sitemap index points at more sitemaps; recurse into each.
  const nested = $("sitemapindex > sitemap > loc")
    .map((_, element) => $(element).text().trim())
    .get();

  if (nested.length > 0) {
    onProgress?.(`  sitemap index with ${nested.length} children: ${sitemapUrl}`);
    for (const child of nested) {
      const normalised = normaliseUrl(child, sitemapUrl);
      if (!normalised) continue;
      const result = await readSitemap(fetcher, normalised, seen, onProgress);
      entries.push(...result.entries);
      read.push(...result.read);
    }
    return { entries, read };
  }

  $("urlset > url").each((_, element) => {
    const node = $(element);
    const loc = node.find("loc").first().text().trim();
    const normalised = normaliseUrl(loc, sitemapUrl);
    if (!normalised || isAssetUrl(normalised)) return;
    const lastmod = node.find("lastmod").first().text().trim();
    entries.push({
      url: normalised,
      source: "sitemap",
      ...(lastmod ? { lastmod } : {}),
    });
  });

  onProgress?.(`  ${entries.length} URLs from ${sitemapUrl}`);
  return { entries, read };
}

/** Same-origin breadth-first crawl, used when sitemaps are absent or empty. */
async function crawl(
  fetcher: Fetcher,
  seed: string,
  options: { maxPages: number; maxDepth: number; disallowed: string[] },
  onProgress?: (message: string) => void,
): Promise<InventoryEntry[]> {
  const found = new Map<string, InventoryEntry>([
    [seed, { url: seed, source: "seed", depth: 0 }],
  ]);
  let frontier = [seed];

  for (let depth = 0; depth < options.maxDepth; depth += 1) {
    if (frontier.length === 0 || found.size >= options.maxPages) break;

    const budget = options.maxPages - found.size;
    const batch = frontier.slice(0, budget);
    onProgress?.(`  depth ${depth}: fetching ${batch.length} page(s)`);

    const { ok } = await fetcher.getAll(batch);
    const next: string[] = [];

    for (const snapshot of ok) {
      if (!isHtml(snapshot)) continue;
      const $ = cheerio.load(snapshot.html);

      $("a[href]").each((_, element) => {
        if (found.size >= options.maxPages) return false;

        const href = $(element).attr("href");
        if (!href) return;

        const candidate = normaliseUrl(href, snapshot.url);
        if (
          !candidate ||
          found.has(candidate) ||
          isAssetUrl(candidate) ||
          !sameOrigin(candidate, seed) ||
          isDisallowed(candidate, options.disallowed)
        ) {
          return;
        }

        found.set(candidate, {
          url: candidate,
          source: "crawl",
          depth: depth + 1,
        });
        next.push(candidate);
        return;
      });
    }

    frontier = next;
  }

  return [...found.values()];
}

export async function discover(
  siteUrl: string,
  fetcher: Fetcher,
  options: DiscoverOptions = {},
): Promise<Inventory> {
  const {
    maxPages = 5000,
    maxDepth = 4,
    crawlOnly = false,
    ignoreRobots = false,
    onProgress,
  } = options;

  const site = normaliseUrl(siteUrl);
  if (!site) throw new Error(`Not a usable site URL: ${siteUrl}`);

  const origin = new URL(site).origin;
  let robots: Robots = { sitemaps: [], disallowed: [] };

  try {
    const snapshot = await fetcher.get(`${origin}/robots.txt`);
    robots = parseRobots(snapshot.html);
    onProgress?.(
      `robots.txt: ${robots.sitemaps.length} sitemap(s), ${robots.disallowed.length} disallow rule(s)`,
    );
  } catch {
    onProgress?.("robots.txt: not found");
  }

  const disallowed = ignoreRobots ? [] : robots.disallowed;
  let entries: InventoryEntry[] = [];
  const sitemapsRead: string[] = [];

  if (!crawlOnly) {
    // Try the conventional location too; plenty of sites have a sitemap
    // without advertising it in robots.txt.
    const candidates = [
      ...new Set([...robots.sitemaps, `${origin}/sitemap.xml`]),
    ];
    const seen = new Set<string>();

    for (const candidate of candidates) {
      const normalised = normaliseUrl(candidate, origin);
      if (!normalised) continue;
      const result = await readSitemap(fetcher, normalised, seen, onProgress);
      entries.push(...result.entries);
      sitemapsRead.push(...result.read);
    }
  }

  if (entries.length === 0) {
    onProgress?.("no sitemap URLs; falling back to crawl");
    entries = await crawl(
      fetcher,
      site,
      { maxPages, maxDepth, disallowed },
      onProgress,
    );
  }

  // Deduplicate, drop off-origin and disallowed URLs, then apply the ceiling.
  const unique = new Map<string, InventoryEntry>();
  for (const entry of entries) {
    if (!sameOrigin(entry.url, site)) continue;
    if (isDisallowed(entry.url, disallowed)) continue;
    if (!unique.has(entry.url)) unique.set(entry.url, entry);
  }

  const final = [...unique.values()].slice(0, maxPages);
  onProgress?.(`inventory: ${final.length} URL(s)`);

  return {
    site,
    discoveredAt: new Date().toISOString(),
    sitemaps: sitemapsRead,
    disallowed,
    entries: final,
  };
}
