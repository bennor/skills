/**
 * Group an inventory into candidate content types.
 *
 * Path shapes are inferred statistically rather than guessed with regexes: a
 * position in the URL tree that holds many distinct values is a variable
 * (`/blog/:slug`), while one that holds a few is structure (`/blog/tag`). That
 * only works with the whole inventory in hand, which is why it lives here and
 * not in the URL helpers.
 */

import { Fetcher, isHtml } from "./http.ts";
import { cohesion, crossSimilarity, fingerprint } from "./fingerprint.ts";
import { pathSegments, slugify } from "./url.ts";
import type { Cluster, Clustering, Fingerprint, Inventory } from "./types.ts";

export interface ClusterOptions {
  /** Distinct child values at a tree position before it becomes a variable. */
  collapseThreshold?: number;
  /** Sample pages to fetch per candidate cluster. */
  samplesPerCluster?: number;
  /** Merge two clusters when their samples are at least this similar. */
  mergeThreshold?: number;
  /** Ignore clusters smaller than this. Set 1 to keep singletons. */
  minClusterSize?: number;
  onProgress?: (message: string) => void;
}

interface TrieNode {
  children: Map<string, TrieNode>;
  terminal: number;
  collapsed?: string;
  collapsedChild?: TrieNode;
}

const newNode = (): TrieNode => ({ children: new Map(), terminal: 0 });

function classifyValues(values: string[]): string {
  const every = (pattern: RegExp) => values.every((v) => pattern.test(v));
  if (every(/^\d{4}$/)) return ":year";
  if (every(/^\d{1,2}$/)) return ":n";
  if (every(/^\d+$/)) return ":id";
  if (every(/^\d{4}-\d{2}-\d{2}$/)) return ":date";
  if (every(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i))
    return ":uuid";
  return ":slug";
}

/** Fold several sibling subtrees into one, so deeper levels still cluster. */
function mergeNodes(nodes: TrieNode[]): TrieNode {
  const merged = newNode();

  for (const node of nodes) {
    merged.terminal += node.terminal;
    for (const [key, child] of node.children) {
      const existing = merged.children.get(key);
      merged.children.set(key, existing ? mergeNodes([existing, child]) : child);
    }
  }

  return merged;
}

function collapse(node: TrieNode, threshold: number): void {
  if (node.children.size >= threshold) {
    const keys = [...node.children.keys()];
    node.collapsed = classifyValues(keys);
    node.collapsedChild = mergeNodes([...node.children.values()]);
    node.children = new Map();
    collapse(node.collapsedChild, threshold);
    return;
  }

  for (const child of node.children.values()) collapse(child, threshold);
}

/**
 * Infer a path shape per URL, e.g. `/blog/:slug`. Exported for testing and
 * because it is useful on its own when eyeballing a site's URL structure.
 */
export function inferPathShapes(
  urls: string[],
  collapseThreshold = 5,
): Map<string, string> {
  const root = newNode();

  for (const url of urls) {
    let node = root;
    for (const segment of pathSegments(url)) {
      let child = node.children.get(segment);
      if (!child) {
        child = newNode();
        node.children.set(segment, child);
      }
      node = child;
    }
    node.terminal += 1;
  }

  collapse(root, collapseThreshold);

  const shapes = new Map<string, string>();

  for (const url of urls) {
    const parts: string[] = [];
    let node: TrieNode | undefined = root;

    for (const segment of pathSegments(url)) {
      if (!node) break;
      if (node.collapsed) {
        parts.push(node.collapsed);
        node = node.collapsedChild;
      } else {
        parts.push(segment);
        node = node.children.get(segment);
      }
    }

    shapes.set(url, `/${parts.join("/")}`);
  }

  return shapes;
}

/** Pick representatives spread across the group rather than the first N. */
function pickSamples(urls: string[], count: number): string[] {
  if (urls.length <= count) return [...urls];
  const picked: string[] = [];
  for (let i = 0; i < count; i += 1) {
    picked.push(urls[Math.floor((i * urls.length) / count)]!);
  }
  return [...new Set(picked)];
}

function clusterId(shape: string, taken: Set<string>): string {
  const base =
    slugify(shape.replace(/:/g, "").replace(/\//g, " ").trim()) || "root";
  let id = base;
  let suffix = 2;
  while (taken.has(id)) id = `${base}-${suffix++}`;
  taken.add(id);
  return id;
}

function overlaps(a: string[], b: string[]): boolean {
  if (a.length === 0 && b.length === 0) return true;
  return a.some((value) => b.includes(value));
}

export async function clusterSite(
  inventory: Inventory,
  fetcher: Fetcher,
  options: ClusterOptions = {},
): Promise<Clustering> {
  const {
    collapseThreshold = 5,
    samplesPerCluster = 4,
    mergeThreshold = 0.85,
    minClusterSize = 1,
    onProgress,
  } = options;

  const urls = inventory.entries.map((entry) => entry.url);
  const shapes = inferPathShapes(urls, collapseThreshold);

  const byShape = new Map<string, string[]>();
  for (const url of urls) {
    const shape = shapes.get(url) ?? "/";
    const bucket = byShape.get(shape);
    if (bucket) bucket.push(url);
    else byShape.set(shape, [url]);
  }

  onProgress?.(`${byShape.size} distinct path shape(s)`);

  const groups = [...byShape.entries()].filter(
    ([, groupUrls]) => groupUrls.length >= minClusterSize,
  );

  // Fetch samples for every group up front so the merge pass has fingerprints
  // for all of them. Everything here is cached, so re-runs are free.
  const sampleTargets = groups.flatMap(([, groupUrls]) =>
    pickSamples(groupUrls, samplesPerCluster),
  );

  onProgress?.(`sampling ${sampleTargets.length} page(s)`);
  const { ok, failed } = await fetcher.getAll(sampleTargets, (done, total) => {
    if (done % 10 === 0 || done === total) onProgress?.(`  ${done}/${total}`);
  });

  const skipped: { url: string; reason: string }[] = [...failed];
  const prints = new Map<string, Fingerprint>();

  for (const snapshot of ok) {
    if (!isHtml(snapshot)) {
      skipped.push({ url: snapshot.url, reason: "not HTML" });
      continue;
    }
    prints.set(snapshot.url, fingerprint(snapshot));
  }

  interface Working {
    shapes: string[];
    urls: string[];
    samples: string[];
    prints: Fingerprint[];
  }

  let working: Working[] = groups.map(([shape, groupUrls]) => {
    const samples = pickSamples(groupUrls, samplesPerCluster);
    return {
      shapes: [shape],
      urls: groupUrls,
      samples,
      prints: samples
        .map((url) => prints.get(url))
        .filter((print): print is Fingerprint => print !== undefined),
    };
  });

  // Merge groups whose templates look the same. A site can reach one template
  // from several URL shapes (`/blog/:slug` and `/news/:slug`), and a CMS wants
  // one content type for both.
  let merged = true;
  while (merged) {
    merged = false;

    outer: for (let i = 0; i < working.length; i += 1) {
      for (let j = i + 1; j < working.length; j += 1) {
        const left = working[i]!;
        const right = working[j]!;
        if (left.prints.length === 0 || right.prints.length === 0) continue;

        const structural = crossSimilarity(left.prints, right.prints);
        const semantic = overlaps(
          left.prints.flatMap((p) => p.jsonLdTypes),
          right.prints.flatMap((p) => p.jsonLdTypes),
        );

        if (structural >= mergeThreshold && semantic) {
          working[i] = {
            shapes: [...left.shapes, ...right.shapes],
            urls: [...left.urls, ...right.urls],
            samples: [...left.samples, ...right.samples].slice(
              0,
              samplesPerCluster,
            ),
            prints: [...left.prints, ...right.prints],
          };
          working.splice(j, 1);
          onProgress?.(
            `  merged ${right.shapes.join(", ")} into ${left.shapes[0]} (${structural.toFixed(2)})`,
          );
          merged = true;
          break outer;
        }
      }
    }
  }

  working = working.sort((a, b) => b.urls.length - a.urls.length);

  const taken = new Set<string>();
  const clusters: Cluster[] = working.map((group) => ({
    id: clusterId(group.shapes[0]!, taken),
    pathShapes: group.shapes,
    urls: group.urls,
    size: group.urls.length,
    samples: group.samples,
    jsonLdTypes: [...new Set(group.prints.flatMap((p) => p.jsonLdTypes))],
    ogTypes: [
      ...new Set(
        group.prints
          .map((p) => p.ogType)
          .filter((type): type is string => type !== null),
      ),
    ],
    cohesion: Number(cohesion(group.prints).toFixed(3)),
  }));

  onProgress?.(`${clusters.length} cluster(s) after merging`);

  return {
    site: inventory.site,
    clusteredAt: new Date().toISOString(),
    clusters,
    skipped,
  };
}
