/** Shared types used across the assay pipeline. */

export type DiscoverySource = "seed" | "sitemap" | "crawl";

export interface InventoryEntry {
  url: string;
  source: DiscoverySource;
  /** Normalised path shape, e.g. `/blog/:slug`. Filled in during clustering. */
  pathShape?: string;
  lastmod?: string;
  depth?: number;
}

export interface Inventory {
  site: string;
  discoveredAt: string;
  /** Sitemap URLs that were read, for provenance. */
  sitemaps: string[];
  /** robots.txt Disallow prefixes that were honoured. */
  disallowed: string[];
  entries: InventoryEntry[];
}

export interface PageSnapshot {
  url: string;
  status: number;
  contentType: string | null;
  html: string;
  fetchedAt: string;
  /** True when served from the on-disk cache rather than the network. */
  fromCache: boolean;
}

/** Structural fingerprint of a single page, used to group like with like. */
export interface Fingerprint {
  url: string;
  pathShape: string;
  /** Most frequent `tag.class` tokens in the body, for Jaccard comparison. */
  tokens: string[];
  /** `@type` values found in JSON-LD blocks. */
  jsonLdTypes: string[];
  /** `og:type`, when present. */
  ogType: string | null;
  signals: {
    hasArticle: boolean;
    hasTime: boolean;
    hasBreadcrumb: boolean;
    hasPagination: boolean;
    imageCount: number;
    wordCount: number;
  };
}

export interface Cluster {
  id: string;
  /** Path shapes folded into this cluster. */
  pathShapes: string[];
  urls: string[];
  size: number;
  /** URLs chosen as representatives for model inference. */
  samples: string[];
  jsonLdTypes: string[];
  ogTypes: string[];
  /** Mean pairwise token similarity across samples, 0..1. */
  cohesion: number;
  /** Set once a content type has been authored for this cluster. */
  typeId?: string;
}

export interface Clustering {
  site: string;
  clusteredAt: string;
  clusters: Cluster[];
  /** URLs that could not be sampled (fetch failure, non-HTML, etc). */
  skipped: { url: string; reason: string }[];
}

export interface Entry {
  type: string;
  id: string;
  slug: string;
  sourceUrl: string;
  fields: Record<string, unknown>;
  warnings: string[];
}

export interface AssetRef {
  id: string;
  sourceUrl: string;
  filename: string;
  alt?: string;
  mimeType?: string;
  referencedBy: string[];
}

export interface AssetManifest {
  site: string;
  assets: AssetRef[];
}
