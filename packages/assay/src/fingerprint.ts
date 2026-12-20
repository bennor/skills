/**
 * Structural fingerprinting. Two pages built from the same template share a
 * DOM shape even when their text differs completely, so comparing shape is how
 * assay decides that `/blog/a` and `/blog/b` are one content type while
 * `/pricing` is another.
 *
 * Fingerprints deliberately lean on tag paths rather than classes: utility-CSS
 * sites have near-random class names, but their tag nesting stays consistent.
 */

import * as cheerio from "cheerio";
import type { CheerioAPI } from "cheerio";
import type { Element } from "domhandler";
import { pathSegments } from "./url.ts";
import type { Fingerprint, PageSnapshot } from "./types.ts";

const MAX_TOKENS = 300;
const TAG_PATH_DEPTH = 3;

/** Collect `@type` values from every JSON-LD block, however nested. */
export function jsonLdTypes($: CheerioAPI): string[] {
  const types = new Set<string>();

  const visit = (value: unknown): void => {
    if (Array.isArray(value)) {
      for (const item of value) visit(item);
      return;
    }
    if (value === null || typeof value !== "object") return;

    const record = value as Record<string, unknown>;
    const type = record["@type"];
    if (typeof type === "string") types.add(type);
    else if (Array.isArray(type)) {
      for (const item of type) if (typeof item === "string") types.add(item);
    }

    for (const nested of Object.values(record)) visit(nested);
  };

  $('script[type="application/ld+json"]').each((_, element) => {
    const raw = $(element).text().trim();
    if (!raw) return;
    try {
      visit(JSON.parse(raw));
    } catch {
      // Malformed JSON-LD is common in the wild; skip it rather than fail.
    }
  });

  return [...types].sort();
}

/** Depth-limited tag paths, e.g. `main>article>h1`, as a distinct token set. */
function tagPathTokens($: CheerioAPI): string[] {
  const tokens = new Set<string>();

  $("body *").each((_, node) => {
    const element = node as Element;
    const path: string[] = [element.tagName.toLowerCase()];

    let parent = element.parent;
    while (parent && parent.type === "tag" && path.length < TAG_PATH_DEPTH) {
      const tag = (parent as Element).tagName.toLowerCase();
      if (tag === "body" || tag === "html") break;
      path.unshift(tag);
      parent = (parent as Element).parent;
    }

    tokens.add(path.join(">"));
  });

  return [...tokens].sort().slice(0, MAX_TOKENS);
}

export function fingerprint(snapshot: PageSnapshot): Fingerprint {
  const $ = cheerio.load(snapshot.html);

  const bodyText = $("body").text().replace(/\s+/g, " ").trim();
  const ogType = $('meta[property="og:type"]').attr("content") ?? null;

  return {
    url: snapshot.url,
    pathShape: pathSegments(snapshot.url).join("/"),
    tokens: tagPathTokens($),
    jsonLdTypes: jsonLdTypes($),
    ogType,
    signals: {
      hasArticle: $("article").length > 0,
      hasTime: $("time[datetime]").length > 0,
      hasBreadcrumb:
        $('[aria-label*="readcrumb"], .breadcrumb, .breadcrumbs, [class*="readcrumb"]')
          .length > 0,
      hasPagination:
        $('a[rel="next"], a[rel="prev"], .pagination, [class*="agination"]')
          .length > 0,
      imageCount: $("img").length,
      wordCount: bodyText ? bodyText.split(/\s+/).length : 0,
    },
  };
}

/** Jaccard similarity of two token sets, 0..1. */
export function similarity(a: string[], b: string[]): number {
  if (a.length === 0 && b.length === 0) return 1;
  if (a.length === 0 || b.length === 0) return 0;

  const left = new Set(a);
  const right = new Set(b);
  let intersection = 0;
  for (const token of left) if (right.has(token)) intersection += 1;

  const union = left.size + right.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

/** Mean pairwise similarity across a group of fingerprints. */
export function cohesion(fingerprints: Fingerprint[]): number {
  if (fingerprints.length < 2) return 1;

  let total = 0;
  let pairs = 0;
  for (let i = 0; i < fingerprints.length; i += 1) {
    for (let j = i + 1; j < fingerprints.length; j += 1) {
      total += similarity(fingerprints[i]!.tokens, fingerprints[j]!.tokens);
      pairs += 1;
    }
  }

  return pairs === 0 ? 1 : total / pairs;
}

/** Mean similarity between two groups, used to decide whether to merge them. */
export function crossSimilarity(a: Fingerprint[], b: Fingerprint[]): number {
  if (a.length === 0 || b.length === 0) return 0;

  let total = 0;
  for (const left of a) {
    for (const right of b) total += similarity(left.tokens, right.tokens);
  }

  return total / (a.length * b.length);
}
