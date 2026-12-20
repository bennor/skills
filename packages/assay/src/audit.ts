/**
 * Post-extraction audit: did we actually get everything?
 *
 * Fill rates tell you a recipe matched. They do not tell you whether the page
 * held content no field ever looked at, and they say nothing at all about
 * whether the image you captured is the full-size original or a thumbnail the
 * old CMS happened to render. Both are the kind of thing you only notice after
 * the import, which is the worst time to notice it.
 *
 * So this does two passes:
 *
 *   Content — reconstruct each source page's content text, compare it against
 *   everything the entries for that page captured, and report what fell on the
 *   floor. Word-shingle overlap rather than exact matching, because rich text
 *   round-trips lose punctuation and whitespace.
 *
 *   Assets — for every referenced image, work out whether a larger original
 *   exists. Page `srcset` first because it is the site telling us directly,
 *   then a set of URL rewrites for the rendition schemes legacy CMSs use.
 *   Every candidate is verified with a HEAD before it is believed.
 */

import * as cheerio from "cheerio";
import type { CheerioAPI } from "cheerio";
import { filenameFor } from "./assets.ts";
import { CHROME_SELECTORS, mainSelector } from "./selector.ts";
import { richTextToPlain, type RichTextDocument } from "./richtext.ts";
import type { Fetcher, ResourceHead } from "./http.ts";
import type { AssetManifest, Entry } from "./types.ts";

/* ------------------------------------------------------------------ *
 * Asset rendition rules
 * ------------------------------------------------------------------ */

export interface RenditionRule {
  /** Stable name, reported so a human can see which rule fired. */
  id: string;
  /** The CMS or service this pattern belongs to, for the report. */
  platform: string;
  /** Return the candidate original, or undefined when the rule does not apply. */
  apply: (url: URL) => string | undefined;
}

/** Query parameters that only ever describe a rendering, never the asset. */
const RESIZE_PARAMS = new Set([
  "w", "h", "width", "height", "maxwidth", "maxheight", "max-w", "max-h",
  "q", "quality", "fit", "crop", "rect", "resize", "size", "scale",
  "fm", "format", "dpr", "auto", "sw", "sh", "cropmode", "anchor",
  "mode", "compress", "lossless", "sharpen", "bg", "blur", "itok", "hash",
]);

function stripResizeQuery(url: URL): string | undefined {
  const kept = new URLSearchParams();
  let dropped = false;
  for (const [key, value] of url.searchParams) {
    if (RESIZE_PARAMS.has(key.toLowerCase())) dropped = true;
    else kept.append(key, value);
  }
  if (!dropped) return undefined;
  const next = new URL(url.href);
  next.search = kept.toString();
  return next.href;
}

/**
 * Ordered rules. Every match is probed, so overlap between rules is fine —
 * the largest verified candidate wins.
 */
export const RENDITION_RULES: RenditionRule[] = [
  {
    id: "wordpress-size-suffix",
    platform: "WordPress",
    // photo-1024x442.webp -> photo.webp
    apply: (url) => {
      const next = url.pathname.replace(
        /^(.*?)-\d{2,5}x\d{2,5}(\.[A-Za-z0-9]{2,5})$/,
        "$1$2",
      );
      if (next === url.pathname) return undefined;
      const out = new URL(url.href);
      out.pathname = next;
      return out.href;
    },
  },
  {
    id: "wordpress-scaled",
    platform: "WordPress",
    // WordPress downscales anything over the big-image threshold to `-scaled`
    // and keeps the untouched upload beside it.
    apply: (url) => {
      const next = url.pathname.replace(
        /^(.*?)-scaled(\.[A-Za-z0-9]{2,5})$/,
        "$1$2",
      );
      if (next === url.pathname) return undefined;
      const out = new URL(url.href);
      out.pathname = next;
      return out.href;
    },
  },
  {
    id: "drupal-image-style",
    platform: "Drupal",
    // /sites/default/files/styles/large/public/2024/photo.jpg?itok=...
    apply: (url) => {
      const next = url.pathname.replace(
        /\/styles\/[^/]+\/public\//,
        "/",
      );
      if (next === url.pathname) return undefined;
      const out = new URL(url.href);
      out.pathname = next;
      out.search = "";
      return out.href;
    },
  },
  {
    id: "aem-rendition",
    platform: "Adobe Experience Manager",
    // /content/dam/x/photo.jpg/_jcr_content/renditions/cq5dam.web.1280.1280.jpeg
    apply: (url) => {
      const match = url.pathname.match(
        /^(.*?\.[A-Za-z0-9]{2,5})\/(?:jcr:content|_jcr_content)\/renditions\/.+$/,
      );
      if (!match) return undefined;
      const out = new URL(url.href);
      out.pathname = match[1]!;
      out.search = "";
      return out.href;
    },
  },
  {
    id: "shopify-size-suffix",
    platform: "Shopify",
    // shirt_800x600_crop_center@2x.jpg -> shirt.jpg
    apply: (url) => {
      const next = url.pathname.replace(
        /^(.*?)_(?:\d{2,5}x\d{0,5}|x\d{2,5})(?:_crop_[a-z]+)?(?:@\dx)?(\.[A-Za-z0-9]{2,5})$/,
        "$1$2",
      );
      if (next === url.pathname) return undefined;
      const out = new URL(url.href);
      out.pathname = next;
      return out.href;
    },
  },
  {
    id: "cloudinary-transform",
    platform: "Cloudinary",
    // /image/upload/w_800,h_600,c_fill/v1699/photo.jpg
    apply: (url) => {
      const next = url.pathname.replace(
        /(\/image\/upload\/)(?:[a-z]{1,3}_[^/]+\/)+/,
        "$1",
      );
      if (next === url.pathname) return undefined;
      const out = new URL(url.href);
      out.pathname = next;
      return out.href;
    },
  },
  {
    id: "wix-transform",
    platform: "Wix",
    // /media/abc~mv2.jpg/v1/fill/w_800,h_600,q_90/abc~mv2.jpg
    apply: (url) => {
      const match = url.pathname.match(
        /^(.*?\.[A-Za-z0-9]{2,5})\/v1\/(?:fill|fit|crop)\/.+$/,
      );
      if (!match) return undefined;
      const out = new URL(url.href);
      out.pathname = match[1]!;
      out.search = "";
      return out.href;
    },
  },
  {
    id: "storyblok-transform",
    platform: "Storyblok",
    // /f/123/1200x800/abc/photo.jpg/m/400x0/filters:quality(80)
    apply: (url) => {
      const next = url.pathname.replace(/\/m\/.*$/, "");
      if (next === url.pathname) return undefined;
      const out = new URL(url.href);
      out.pathname = next;
      return out.href;
    },
  },
  {
    id: "squarespace-format",
    platform: "Squarespace",
    // ?format=1500w -> ?format=original
    apply: (url) => {
      const format = url.searchParams.get("format");
      if (!format || !/^\d+w$/.test(format)) return undefined;
      const out = new URL(url.href);
      out.searchParams.set("format", "original");
      return out.href;
    },
  },
  {
    id: "nextjs-image-optimizer",
    platform: "Next.js",
    // /_next/image?url=%2Fmedia%2Fphoto.jpg&w=640&q=75
    apply: (url) => {
      if (!url.pathname.endsWith("/_next/image")) return undefined;
      const inner = url.searchParams.get("url");
      if (!inner) return undefined;
      try {
        return new URL(inner, url.origin).href;
      } catch {
        return undefined;
      }
    },
  },
  {
    id: "resize-query",
    platform: "generic (imgix, Contentful, Sitecore, Kentico)",
    apply: stripResizeQuery,
  },
];

/** Every distinct candidate original for a URL, in rule order. */
export function renditionCandidates(
  src: string,
): { url: string; rule: string; platform: string }[] {
  let parsed: URL;
  try {
    parsed = new URL(src);
  } catch {
    return [];
  }

  const seen = new Set([src]);
  const out: { url: string; rule: string; platform: string }[] = [];

  for (const rule of RENDITION_RULES) {
    let candidate: string | undefined;
    try {
      candidate = rule.apply(new URL(parsed.href));
    } catch {
      continue;
    }
    if (!candidate || seen.has(candidate)) continue;
    seen.add(candidate);
    out.push({ url: candidate, rule: rule.id, platform: rule.platform });

    // Rules compose: a Drupal style path can also carry a resize query, and a
    // WordPress `-scaled` name can also carry a size suffix.
    for (const second of RENDITION_RULES) {
      if (second.id === rule.id) continue;
      let chained: string | undefined;
      try {
        chained = second.apply(new URL(candidate));
      } catch {
        continue;
      }
      if (!chained || seen.has(chained)) continue;
      seen.add(chained);
      out.push({
        url: chained,
        rule: `${rule.id}+${second.id}`,
        platform: rule.platform,
      });
    }
  }

  return out;
}

/**
 * Widest candidate a page's own `srcset` offers for an image. This beats every
 * URL rewrite when it is available: it is the site stating what it has.
 */
export function widestFromSrcset(
  $: CheerioAPI,
  src: string,
  baseUrl: string,
): string | undefined {
  const absolute = (value: string): string | undefined => {
    try {
      return new URL(value, baseUrl).href;
    } catch {
      return undefined;
    }
  };

  let best: { url: string; width: number } | undefined;

  const consider = (srcset: string) => {
    for (const part of srcset.split(",")) {
      const [rawUrl, descriptor] = part.trim().split(/\s+/);
      if (!rawUrl) continue;
      const url = absolute(rawUrl);
      if (!url) continue;
      const width = descriptor?.endsWith("w")
        ? Number(descriptor.slice(0, -1))
        : 0;
      if (!best || width > best.width) best = { url, width };
    }
  };

  $("img[srcset], source[srcset]").each((_, element) => {
    const $element = $(element);
    const srcset = $element.attr("srcset") ?? "";
    const own = absolute($element.attr("src") ?? "");
    // Only trust a srcset that belongs to this image.
    if (own !== src && !srcset.includes(src) && !srcset.includes(pathOf(src))) {
      return;
    }
    consider(srcset);
  });

  return best && best.url !== src ? best.url : undefined;
}

function pathOf(url: string): string {
  try {
    return new URL(url).pathname;
  } catch {
    return url;
  }
}

/* ------------------------------------------------------------------ *
 * Content coverage
 * ------------------------------------------------------------------ */

const SHINGLE = 6;

function normalise(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[\u2018\u2019\u201c\u201d]/g, "'")
    .replace(/[^a-z0-9'\s]+/g, " ")
    .split(/\s+/)
    .filter(Boolean);
}

function shingles(words: string[]): Set<string> {
  const out = new Set<string>();
  for (let i = 0; i + SHINGLE <= words.length; i += 1) {
    out.add(words.slice(i, i + SHINGLE).join(" "));
  }
  return out;
}

/**
 * Did the entries capture this run?
 *
 * Runs shorter than a shingle — ingredient lines, table cells, short headings —
 * get a substring test against the captured text. Shingling them would compare
 * a whole-run key against a set of six-word windows, which never matches, and
 * short runs are exactly what a page is full of.
 */
function runIsCaptured(
  words: string[],
  captured: { shingles: Set<string>; text: string },
): boolean {
  if (words.length === 0) return true;
  if (words.length < SHINGLE) {
    return captured.text.includes(` ${words.join(" ")} `);
  }
  const runShingles = [...shingles(words)];
  const hits = runShingles.filter((s) => captured.shingles.has(s)).length;
  return hits / runShingles.length >= 0.5;
}

/** Every string an entry captured, rich text flattened to plain. */
export function capturedText(value: unknown, into: string[] = []): string[] {
  if (typeof value === "string") {
    into.push(value);
    return into;
  }
  if (Array.isArray(value)) {
    for (const item of value) capturedText(item, into);
    return into;
  }
  if (value === null || typeof value !== "object") return into;

  const record = value as Record<string, unknown>;
  if (record.type === "richText" && Array.isArray(record.blocks)) {
    into.push(richTextToPlain(value as RichTextDocument));
    return into;
  }
  for (const nested of Object.values(record)) capturedText(nested, into);
  return into;
}

export interface CapturedIndex {
  shingles: Set<string>;
  text: string;
}

/** Build the searchable form of everything a set of entries captured. */
export function indexCaptured(captured: string[]): CapturedIndex {
  const words = normalise(captured.join(" \n "));
  return {
    shingles: shingles(words),
    // Padded so `includes` cannot match across a word boundary.
    text: ` ${words.join(" ")} `,
  };
}

/**
 * Compare a page's text runs against what its own entries captured, and against
 * the whole bundle. Pure, so the matching rules can be tested without a fetch.
 *
 * The two numbers answer different questions. `coverage` asks whether this
 * page's entries are complete. `bundleCoverage` asks whether the migration
 * dropped anything at all, which is what you actually care about: an index page
 * repeating an article's excerpt scores badly on the first and perfectly on the
 * second, and only the second is a problem worth fixing.
 */
export function coverageOf(
  runs: string[],
  captured: string[],
  bundle?: CapturedIndex,
): {
  coverage: number;
  bundleCoverage: number;
  missed: string[];
  elsewhere: number;
} {
  const own = indexCaptured(captured);
  const everything = bundle ?? own;

  let matchedWords = 0;
  let bundleMatchedWords = 0;
  let totalWords = 0;
  let elsewhere = 0;
  const missed: string[] = [];

  for (const run of runs) {
    const words = normalise(run);
    if (words.length === 0) continue;
    totalWords += words.length;

    if (runIsCaptured(words, own)) {
      matchedWords += words.length;
      bundleMatchedWords += words.length;
      continue;
    }
    if (runIsCaptured(words, everything)) {
      bundleMatchedWords += words.length;
      elsewhere += 1;
      continue;
    }
    missed.push(run);
  }

  missed.sort((a, b) => b.length - a.length);

  return {
    coverage: totalWords > 0 ? matchedWords / totalWords : 1,
    bundleCoverage: totalWords > 0 ? bundleMatchedWords / totalWords : 1,
    missed,
    elsewhere,
  };
}

/** Block-level text runs from a page's content root, chrome removed. */
export function sourceRuns($: CheerioAPI): string[] {
  const root = $(mainSelector($)).first();
  if (root.length === 0) return [];

  const clone = cheerio.load(`<div id="assay-audit">${root.html() ?? ""}</div>`);
  clone(CHROME_SELECTORS).remove();
  // Repeated post rails and pagination belong to the template, not the entry.
  clone(
    "[class*=pagination], [class*=breadcrumb], [class*=cookie], [class*=skip-link]",
  ).remove();

  const runs: string[] = [];
  clone("#assay-audit")
    .find("p, li, td, th, h1, h2, h3, h4, h5, h6, blockquote, figcaption, dd, dt")
    .each((_, element) => {
      const $element = clone(element);
      // Leaf-ish only: a <li> wrapping <p>s would otherwise double-count.
      if ($element.children("p, li, div, table").length > 0) return;
      const text = $element.text().replace(/\s+/g, " ").trim();
      if (text.length >= 12) runs.push(text);
    });

  return runs;
}

/* ------------------------------------------------------------------ *
 * Report shapes
 * ------------------------------------------------------------------ */

export interface PageCoverage {
  sourceUrl: string;
  entryIds: string[];
  /** Share of the page's text captured by this page's own entries. */
  coverage: number;
  /** Share captured by any entry in the bundle. This is the one that matters. */
  bundleCoverage: number;
  runs: number;
  /** Text no entry anywhere captured, longest first. */
  missed: string[];
  /**
   * Text this page's entries skipped but another entry holds — index pages
   * listing excerpts of the posts they link to. Nothing is lost, so it is
   * counted separately rather than reported as a gap.
   */
  elsewhere: number;
}

export interface AssetFinding {
  id: string;
  currentUrl: string;
  currentBytes: number | null;
  /** Set when a larger original was found and verified. */
  originalUrl?: string;
  originalBytes?: number;
  /** `srcset`, or the rendition rule that produced the candidate. */
  via?: string;
  /** Set when the current URL does not resolve to an image. */
  broken?: string;
}

export interface AuditReport {
  site: string;
  auditedAt: string;
  content: {
    pages: PageCoverage[];
    meanCoverage: number;
    /** Pages below the coverage threshold. */
    lowCoverage: number;
  };
  assets: {
    checked: number;
    upgradable: number;
    broken: number;
    findings: AssetFinding[];
  };
}

export interface AuditOptions {
  /** Flag a page below this share of its text being captured. Default 0.9. */
  coverageThreshold?: number;
  /** Longest uncaptured runs to report per page. Default 5. */
  missedPerPage?: number;
  onProgress?: (message: string) => void;
}

/* ------------------------------------------------------------------ *
 * The audit
 * ------------------------------------------------------------------ */

export async function auditContent(
  entries: Entry[],
  fetcher: Fetcher,
  options: AuditOptions = {},
): Promise<AuditReport["content"]> {
  const threshold = options.coverageThreshold ?? 0.9;
  const perPage = options.missedPerPage ?? 5;

  const byUrl = new Map<string, Entry[]>();
  for (const entry of entries) {
    const bucket = byUrl.get(entry.sourceUrl) ?? [];
    bucket.push(entry);
    byUrl.set(entry.sourceUrl, bucket);
  }

  // One index over every entry, so text an index page merely repeats can be
  // told apart from text nothing captured.
  const bundle = indexCaptured(
    entries.flatMap((entry) => capturedText(entry.fields)),
  );

  const pages: PageCoverage[] = [];
  let done = 0;

  for (const [sourceUrl, group] of byUrl) {
    options.onProgress?.(`  ${++done}/${byUrl.size}`);

    let html: string;
    try {
      html = (await fetcher.get(sourceUrl)).html;
    } catch {
      continue;
    }

    const runs = sourceRuns(cheerio.load(html));
    if (runs.length === 0) continue;

    const result = coverageOf(
      runs,
      group.flatMap((entry) => capturedText(entry.fields)),
      bundle,
    );

    pages.push({
      sourceUrl,
      entryIds: group.map((entry) => entry.id),
      coverage: result.coverage,
      bundleCoverage: result.bundleCoverage,
      runs: runs.length,
      missed: result.missed.slice(0, perPage),
      elsewhere: result.elsewhere,
    });
  }

  pages.sort((a, b) => a.bundleCoverage - b.bundleCoverage);

  return {
    pages,
    meanCoverage:
      pages.length > 0
        ? pages.reduce((sum, page) => sum + page.bundleCoverage, 0) / pages.length
        : 1,
    lowCoverage: pages.filter((page) => page.bundleCoverage < threshold).length,
  };
}

export async function auditAssets(
  manifest: AssetManifest,
  entries: Entry[],
  fetcher: Fetcher,
  options: AuditOptions = {},
): Promise<AuditReport["assets"]> {
  // Which page each asset came off, so we can read that page's srcset.
  const entryUrl = new Map(entries.map((entry) => [entry.id, entry.sourceUrl]));
  const pageCache = new Map<string, CheerioAPI | null>();

  const loadPage = async (url: string): Promise<CheerioAPI | null> => {
    if (pageCache.has(url)) return pageCache.get(url)!;
    let $: CheerioAPI | null = null;
    try {
      $ = cheerio.load((await fetcher.get(url)).html);
    } catch {
      $ = null;
    }
    pageCache.set(url, $);
    return $;
  };

  // Collect every URL worth probing before touching the network, so the whole
  // lot goes through one throttled batch.
  const plans: {
    asset: (typeof manifest.assets)[number];
    candidates: { url: string; via: string }[];
  }[] = [];

  for (const asset of manifest.assets) {
    const candidates: { url: string; via: string }[] = [];

    for (const ref of asset.referencedBy) {
      const pageUrl = entryUrl.get(ref);
      if (!pageUrl) continue;
      const $ = await loadPage(pageUrl);
      if (!$) continue;
      const widest = widestFromSrcset($, asset.sourceUrl, pageUrl);
      if (widest && !candidates.some((c) => c.url === widest)) {
        candidates.push({ url: widest, via: "srcset" });
      }
    }

    for (const candidate of renditionCandidates(asset.sourceUrl)) {
      if (candidates.some((c) => c.url === candidate.url)) continue;
      candidates.push({ url: candidate.url, via: candidate.rule });
    }

    plans.push({ asset, candidates });
  }

  const toProbe = new Set<string>();
  for (const plan of plans) {
    toProbe.add(plan.asset.sourceUrl);
    for (const candidate of plan.candidates) toProbe.add(candidate.url);
  }

  options.onProgress?.(`probing ${toProbe.size} URL(s)`);
  const heads = await fetcher.headAll([...toProbe], (done, total) => {
    if (done % 25 === 0 || done === total) options.onProgress?.(`  ${done}/${total}`);
  });

  const isImage = (head: ResourceHead): boolean =>
    head.status >= 200 &&
    head.status < 300 &&
    (head.contentType === null || head.contentType.startsWith("image/"));

  const findings: AssetFinding[] = [];
  let upgradable = 0;
  let broken = 0;

  for (const plan of plans) {
    const current = heads.get(plan.asset.sourceUrl);
    const finding: AssetFinding = {
      id: plan.asset.id,
      currentUrl: plan.asset.sourceUrl,
      currentBytes: current?.contentLength ?? null,
    };

    if (!current || !isImage(current)) {
      finding.broken = current
        ? `HTTP ${current.status}${current.contentType ? ` (${current.contentType})` : ""}`
        : "no response";
      broken += 1;
      findings.push(finding);
      continue;
    }

    let best: { url: string; bytes: number; via: string } | undefined;
    for (const candidate of plan.candidates) {
      const head = heads.get(candidate.url);
      if (!head || !isImage(head) || head.contentLength === null) continue;
      const bytes = head.contentLength;
      // Only believe a candidate that is meaningfully bigger. Equal size means
      // the CDN handed back the same file under a different name.
      if (current.contentLength !== null && bytes <= current.contentLength) continue;
      if (!best || bytes > best.bytes) {
        best = { url: candidate.url, bytes, via: candidate.via };
      }
    }

    if (best) {
      finding.originalUrl = best.url;
      finding.originalBytes = best.bytes;
      finding.via = best.via;
      upgradable += 1;
    }

    findings.push(finding);
  }

  findings.sort((a, b) => {
    const gain = (f: AssetFinding) =>
      f.originalBytes && f.currentBytes ? f.originalBytes - f.currentBytes : 0;
    return gain(b) - gain(a);
  });

  return { checked: plans.length, upgradable, broken, findings };
}

/**
 * Rewrite the manifest so importers fetch the originals. The rendition URL is
 * kept for provenance, and asset ids are left alone: they key the entries.
 */
export function applyAssetFindings(
  manifest: AssetManifest,
  findings: AssetFinding[],
): number {
  const byId = new Map(findings.map((finding) => [finding.id, finding]));
  let applied = 0;

  for (const asset of manifest.assets) {
    const finding = byId.get(asset.id);
    if (!finding?.originalUrl) continue;
    (asset as { renditionUrl?: string }).renditionUrl = asset.sourceUrl;
    asset.sourceUrl = finding.originalUrl;
    asset.filename = filenameFor(finding.originalUrl);
    (asset as { bytes?: number }).bytes = finding.originalBytes;
    applied += 1;
  }

  return applied;
}

export function renderAudit(report: AuditReport, threshold = 0.9): string {
  const pct = (value: number) => `${(value * 100).toFixed(1)}%`;
  const kb = (bytes: number | null | undefined) =>
    bytes === null || bytes === undefined ? "—" : `${Math.round(bytes / 1024)} KB`;

  const lines: string[] = [
    `# Extraction audit`,
    ``,
    `**Site:** ${report.site}  `,
    `**Audited:** ${report.auditedAt}`,
    ``,
    `## Content coverage`,
    ``,
    `Share of each page's body text that reached the bundle. **Bundle** counts`,
    `text captured by any entry, **own** only by that page's entries — an index`,
    `page repeating an article's excerpt scores low on the second and fine on the`,
    `first, and only the first is a problem.`,
    ``,
    `**Mean bundle coverage:** ${pct(report.content.meanCoverage)} across ${report.content.pages.length} page(s)  `,
    `**Below ${pct(threshold)}:** ${report.content.lowCoverage} page(s)`,
    ``,
  ];

  const low = report.content.pages.filter(
    (page) => page.bundleCoverage < threshold,
  );
  if (low.length === 0) {
    lines.push(`Every page is at or above the threshold. Nothing was dropped.`, ``);
  } else {
    lines.push(
      `| Page | Bundle | Own | Runs | Entries |`,
      `| --- | --- | --- | --- | --- |`,
    );
    for (const page of low) {
      lines.push(
        `| ${page.sourceUrl} | ${pct(page.bundleCoverage)} | ${pct(page.coverage)} | ${page.runs} | ${page.entryIds.join(", ")} |`,
      );
    }
    lines.push(``, `### Text no entry captured`, ``);
    for (const page of low) {
      lines.push(`**${page.sourceUrl}**`, ``);
      for (const run of page.missed) {
        lines.push(`- ${run.length > 200 ? `${run.slice(0, 200)}…` : run}`);
      }
      lines.push(``);
    }
  }

  const repeated = report.content.pages.filter((page) => page.elsewhere > 0);
  if (repeated.length > 0) {
    lines.push(
      `### Repeated elsewhere`,
      ``,
      `These pages skip text that another entry already holds. Expected on index`,
      `and listing pages; worth a look anywhere else.`,
      ``,
      `| Page | Runs repeated | Own coverage |`,
      `| --- | --- | --- |`,
    );
    for (const page of repeated) {
      lines.push(
        `| ${page.sourceUrl} | ${page.elsewhere} of ${page.runs} | ${pct(page.coverage)} |`,
      );
    }
    lines.push(``);
  }

  lines.push(
    `## Assets`,
    ``,
    `**Checked:** ${report.assets.checked}  `,
    `**Larger original available:** ${report.assets.upgradable}  `,
    `**Broken:** ${report.assets.broken}`,
    ``,
  );

  const broken = report.assets.findings.filter((finding) => finding.broken);
  if (broken.length > 0) {
    lines.push(`### Broken`, ``, `| Asset | URL | Problem |`, `| --- | --- | --- |`);
    for (const finding of broken) {
      lines.push(`| \`${finding.id}\` | ${finding.currentUrl} | ${finding.broken} |`);
    }
    lines.push(``);
  }

  const upgradable = report.assets.findings.filter((finding) => finding.originalUrl);
  if (upgradable.length > 0) {
    lines.push(
      `### Larger original available`,
      ``,
      `| Asset | On page | Original | Via |`,
      `| --- | --- | --- | --- |`,
    );
    for (const finding of upgradable) {
      lines.push(
        `| \`${finding.id}\` | ${kb(finding.currentBytes)} | ${kb(finding.originalBytes)} — ${finding.originalUrl} | ${finding.via} |`,
      );
    }
    lines.push(``);
  }

  if (broken.length === 0 && upgradable.length === 0) {
    lines.push(`Every asset resolves, and none has a larger original.`, ``);
  }

  return lines.join("\n");
}
