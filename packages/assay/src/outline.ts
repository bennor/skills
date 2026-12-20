/**
 * Compact structural summary of a page.
 *
 * This is the only thing a language model ever reads. Raw HTML for a single
 * marketing page routinely runs past 100k tokens, almost all of it markup the
 * model does not need; an outline of the same page is a few hundred. Model
 * spend therefore scales with the number of content *types*, not the number of
 * pages.
 */

import * as cheerio from "cheerio";
import type { CheerioAPI } from "cheerio";
import type { Element } from "domhandler";
import { CHROME_SELECTORS, cssSelector, mainSelector } from "./selector.ts";
import type { PageSnapshot } from "./types.ts";

export interface FieldCandidate {
  selector: string;
  kind: "text" | "attr" | "html";
  attr?: string;
  tag: string;
  sample: string;
  /** How many elements this selector matches on the page. >1 suggests a list. */
  occurrences: number;
}

export interface PageOutline {
  url: string;
  title: string | null;
  meta: Record<string, string>;
  jsonLd: unknown[];
  main: string;
  headings: { level: number; text: string; selector: string }[];
  candidates: FieldCandidate[];
  richTextCandidates: { selector: string; paragraphs: number; sample: string }[];
  images: { selector: string; src: string; alt: string | null }[];
  times: { selector: string; datetime: string; text: string }[];
  lists: { selector: string; items: number; sample: string[] }[];
  wordCount: number;
}

export interface OutlineOptions {
  maxCandidates?: number;
  maxSampleChars?: number;
  maxImages?: number;
  maxLists?: number;
}

const TEXT_BEARING = [
  "h1", "h2", "h3", "h4", "h5", "h6",
  "p", "li", "td", "th", "dd", "dt",
  "time", "blockquote", "figcaption", "address", "label",
  "span", "strong", "em", "b", "i", "a",
].join(", ");

const META_KEYS = [
  "description",
  "author",
  "keywords",
  "news_keywords",
  "article:published_time",
  "article:modified_time",
  "article:author",
  "article:section",
  "article:tag",
  "og:title",
  "og:description",
  "og:type",
  "og:image",
  "og:site_name",
  "twitter:title",
  "twitter:description",
  "twitter:image",
];

function squash(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function truncate(value: string, limit: number): string {
  const clean = squash(value);
  return clean.length <= limit ? clean : `${clean.slice(0, limit - 1)}…`;
}

/** Text from an element's own text nodes, ignoring descendants. */
function ownText(element: Element): string {
  let text = "";
  for (const child of element.children) {
    if (child.type === "text") text += child.data;
  }
  return squash(text);
}

function collectMeta($: CheerioAPI): Record<string, string> {
  const meta: Record<string, string> = {};

  for (const key of META_KEYS) {
    const value =
      $(`meta[property="${key}"]`).attr("content") ??
      $(`meta[name="${key}"]`).attr("content");
    if (value) meta[key] = truncate(value, 300);
  }

  const canonical = $('link[rel="canonical"]').attr("href");
  if (canonical) meta["canonical"] = canonical;

  const lang = $("html").attr("lang");
  if (lang) meta["lang"] = lang;

  return meta;
}

function collectJsonLd($: CheerioAPI, maxChars = 4000): unknown[] {
  const blocks: unknown[] = [];
  let budget = maxChars;

  $('script[type="application/ld+json"]').each((_, element) => {
    if (budget <= 0) return false;
    const raw = $(element).text().trim();
    if (!raw) return;
    try {
      const parsed: unknown = JSON.parse(raw);
      const size = JSON.stringify(parsed).length;
      // JSON-LD is the single richest signal for a content model, so it gets a
      // generous budget — but a breadcrumb list of 400 items still gets cut.
      if (size > budget) {
        blocks.push({
          truncated: true,
          preview: truncate(JSON.stringify(parsed), Math.max(budget, 200)),
        });
        budget = 0;
      } else {
        blocks.push(parsed);
        budget -= size;
      }
    } catch {
      // Ignore malformed blocks.
    }
    return;
  });

  return blocks;
}

/**
 * Containers holding several paragraphs, which are the likely home of body
 * copy and therefore the candidates for a rich text field.
 */
function collectRichText(
  $: CheerioAPI,
  root: string,
  maxSampleChars: number,
): PageOutline["richTextCandidates"] {
  const scored: { selector: string; paragraphs: number; sample: string }[] = [];

  $(`${root} :has(p)`).each((_, node) => {
    const element = node as Element;
    const wrapper = $(element);
    // Direct paragraph children only, so we score the tightest wrapper rather
    // than every ancestor up to <body>.
    const paragraphs = wrapper.children("p").length;
    if (paragraphs < 2) return;
    scored.push({
      selector: cssSelector($, element),
      paragraphs,
      sample: truncate(wrapper.text(), maxSampleChars),
    });
  });

  return scored.sort((a, b) => b.paragraphs - a.paragraphs).slice(0, 3);
}

export function outlinePage(
  snapshot: PageSnapshot,
  options: OutlineOptions = {},
): PageOutline {
  const {
    maxCandidates = 60,
    maxSampleChars = 160,
    maxImages = 12,
    maxLists = 8,
  } = options;

  const $ = cheerio.load(snapshot.html);

  // Read document-level metadata before stripping chrome, since <head> content
  // and JSON-LD often live inside elements the chrome filter removes.
  const title = squash($("title").first().text()) || null;
  const meta = collectMeta($);
  const jsonLd = collectJsonLd($);
  const main = mainSelector($);

  const bodyText = squash($("body").text());
  const wordCount = bodyText ? bodyText.split(/\s+/).length : 0;

  $(CHROME_SELECTORS).remove();

  const headings: PageOutline["headings"] = [];
  $(`${main} h1, ${main} h2, ${main} h3`).each((_, node) => {
    const element = node as Element;
    const text = squash($(element).text());
    if (!text) return;
    headings.push({
      level: Number(element.tagName.slice(1)),
      text: truncate(text, maxSampleChars),
      selector: cssSelector($, element),
    });
  });

  const candidates: FieldCandidate[] = [];
  const seen = new Set<string>();

  $(`${main} ${TEXT_BEARING.split(", ").join(`, ${main} `)}`).each((_, node) => {
    if (candidates.length >= maxCandidates) return false;

    const element = node as Element;
    const text = ownText(element);
    // Skip wrappers with no text of their own, and prose too long to be a
    // scalar field — that belongs in richTextCandidates instead.
    if (!text || text.length > 400) return;

    const selector = cssSelector($, element);
    if (seen.has(selector)) return;
    seen.add(selector);

    candidates.push({
      selector,
      kind: "text",
      tag: element.tagName.toLowerCase(),
      sample: truncate(text, maxSampleChars),
      occurrences: $(selector).length,
    });
    return;
  });

  const images: PageOutline["images"] = [];
  $(`${main} img[src]`).each((_, node) => {
    if (images.length >= maxImages) return false;
    const element = node as Element;
    const src = $(element).attr("src");
    if (!src) return;
    images.push({
      selector: cssSelector($, element),
      src,
      alt: $(element).attr("alt") ?? null,
    });
    return;
  });

  const times: PageOutline["times"] = [];
  $(`${main} time[datetime]`).each((_, node) => {
    const element = node as Element;
    times.push({
      selector: cssSelector($, element),
      datetime: $(element).attr("datetime") ?? "",
      text: truncate($(element).text(), 60),
    });
  });

  const lists: PageOutline["lists"] = [];
  $(`${main} ul, ${main} ol`).each((_, node) => {
    if (lists.length >= maxLists) return false;
    const element = node as Element;
    const items = $(element).children("li");
    if (items.length < 2) return;
    lists.push({
      selector: cssSelector($, element),
      items: items.length,
      sample: items
        .slice(0, 3)
        .map((_index, item) => truncate($(item).text(), 80))
        .get(),
    });
    return;
  });

  return {
    url: snapshot.url,
    title,
    meta,
    jsonLd,
    main,
    headings: headings.slice(0, 30),
    candidates,
    richTextCandidates: collectRichText($, main, 400),
    images,
    times,
    lists,
    wordCount,
  };
}
