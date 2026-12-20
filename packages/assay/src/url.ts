/** URL normalisation. Kept in one place so discovery, clustering and
 * extraction all agree on what counts as "the same page". */

const TRACKING_PARAMS = [
  /^utm_/i,
  /^_ga$/i,
  /^_gl$/i,
  /^gclid$/i,
  /^dclid$/i,
  /^fbclid$/i,
  /^msclkid$/i,
  /^mc_(cid|eid)$/i,
  /^igshid$/i,
  /^ref$/i,
  /^referrer$/i,
  /^source$/i,
];

const NON_PAGE_EXTENSIONS = new Set([
  ".jpg", ".jpeg", ".png", ".gif", ".webp", ".avif", ".svg", ".ico", ".bmp",
  ".pdf", ".zip", ".gz", ".tar", ".dmg", ".exe", ".mp3", ".mp4", ".mov",
  ".avi", ".webm", ".wav", ".css", ".js", ".mjs", ".json", ".rss", ".atom",
  ".woff", ".woff2", ".ttf", ".eot", ".map", ".txt",
]);

/**
 * Canonicalise a URL for comparison: absolute, no fragment, no tracking
 * params, sorted query, no default port, no duplicate slashes. Returns null
 * for anything that is not an http(s) page URL.
 */
export function normaliseUrl(input: string, base?: string): string | null {
  let url: URL;
  try {
    url = base ? new URL(input, base) : new URL(input);
  } catch {
    return null;
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") return null;

  url.hash = "";
  url.hostname = url.hostname.toLowerCase();

  for (const key of [...url.searchParams.keys()]) {
    if (TRACKING_PARAMS.some((pattern) => pattern.test(key))) {
      url.searchParams.delete(key);
    }
  }
  // Sort so `?a=1&b=2` and `?b=2&a=1` collapse to one entry.
  url.searchParams.sort();

  url.pathname = url.pathname.replace(/\/{2,}/g, "/");
  // Treat `/about/` and `/about` as the same page, but keep the site root.
  if (url.pathname.length > 1 && url.pathname.endsWith("/")) {
    url.pathname = url.pathname.slice(0, -1);
  }

  return url.toString();
}

/** True when the URL looks like an asset rather than a content page. */
export function isAssetUrl(input: string): boolean {
  try {
    const { pathname } = new URL(input);
    const dot = pathname.lastIndexOf(".");
    if (dot === -1) return false;
    return NON_PAGE_EXTENSIONS.has(pathname.slice(dot).toLowerCase());
  } catch {
    return false;
  }
}

export function sameOrigin(a: string, b: string): boolean {
  try {
    return new URL(a).origin === new URL(b).origin;
  } catch {
    return false;
  }
}

/** Path segments with empty segments dropped: `/blog/hello/` -> ['blog','hello']. */
export function pathSegments(input: string): string[] {
  try {
    return new URL(input).pathname.split("/").filter(Boolean);
  } catch {
    return [];
  }
}

/** Last path segment, or `index` for the site root. Used as a default slug. */
export function slugFromUrl(input: string): string {
  const segments = pathSegments(input);
  const last = segments.at(-1);
  if (!last) return "index";
  // Decode percent-encoded UTF-8 before stripping the file extension
  // and slugifying, so that e.g. %C2%B9 (superscript ¹) is handled
  // correctly rather than left as the literal "c2-b9" slug.
  let decoded = last;
  try {
    decoded = decodeURIComponent(last);
  } catch {
    // already decoded or invalid encoding — use as-is
  }
  return slugify(decoded.replace(/\.[a-z0-9]+$/i, ""));
}

/** Characters Unicode normalisation will not decompose on its own. */
const TRANSLITERATIONS: Record<string, string> = {
  æ: "ae", Æ: "ae", œ: "oe", Œ: "oe", ø: "o", Ø: "o",
  đ: "d", Đ: "d", ð: "d", Ð: "d", þ: "th", Þ: "th",
  ß: "ss", ł: "l", Ł: "l", ı: "i", "€": "eur", "£": "gbp", "&": "and",
};

export function slugify(value: string): string {
  let decoded = value;
  try {
    decoded = decodeURIComponent(value);
  } catch {
    // already decoded or invalid encoding — use as-is
  }
  return decoded
    .replace(/[æÆœŒøØđĐðÐþÞßłŁı€£&]/g, (char) => TRANSLITERATIONS[char] ?? char)
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
}
