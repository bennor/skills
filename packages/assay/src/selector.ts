/**
 * CSS selector generation. Recipes are built from selectors the model writes
 * once per content type and the replay engine then runs over every page, so a
 * selector needs to be stable across pages of the same template — not just
 * unique on the page it was derived from.
 */

import type { AnyNode, Element } from "domhandler";
import type { CheerioAPI } from "cheerio";

/** Classes that look machine-generated and so will not be stable across pages. */
function isStableClass(value: string): boolean {
  if (value.length === 0 || value.length > 30) return false;
  // CSS-in-JS hashes: css-1a2b3c, sc-AbCdEf, jsx-1234567890.
  if (/^(css|sc|jsx|emotion|styled)[-_]/i.test(value)) return false;
  // Tailwind-ish utilities and arbitrary values.
  if (/[:[\]/.%!]/.test(value)) return false;
  // Trailing hash fragments: header_2f8a9b, title--x7f2.
  if (/[-_]{1,2}[0-9a-f]{5,}$/i.test(value)) return false;
  // Bare numbers or number-suffixed utilities: mt-4, p-2, col-6.
  if (/^[a-z]{1,3}-?\d+$/i.test(value)) return false;
  return /^[a-zA-Z][\w-]*$/.test(value);
}

function stableClasses(element: Element, limit = 2): string[] {
  const raw = element.attribs?.["class"];
  if (!raw) return [];
  return raw.split(/\s+/).filter(isStableClass).slice(0, limit);
}

function isStableId(value: string): boolean {
  if (!value || value.length > 40) return false;
  // React/Next generated ids and anything with a long hex tail.
  if (/^(radix|headlessui|react|:r)/i.test(value)) return false;
  if (/[0-9a-f]{8,}/i.test(value)) return false;
  return /^[a-zA-Z][\w-]*$/.test(value);
}

function tagOf(node: AnyNode): string | null {
  return node.type === "tag" ? (node as Element).tagName.toLowerCase() : null;
}

/** Index of an element among its same-tag siblings, 1-based, for :nth-of-type. */
function nthOfType($: CheerioAPI, element: Element): number | null {
  const parent = element.parent;
  if (!parent || !("children" in parent)) return null;
  const tag = element.tagName.toLowerCase();
  const siblings = (parent.children as AnyNode[]).filter(
    (child) => tagOf(child) === tag,
  );
  if (siblings.length <= 1) return null;
  const index = siblings.indexOf(element);
  return index === -1 ? null : index + 1;
}

/**
 * Build a selector for `element`, walking up until the selector matches only
 * that element. Prefers semantic hooks (id, stable class, landmark tag) and
 * falls back to positional `:nth-of-type` only when it must.
 */
export function cssSelector(
  $: CheerioAPI,
  element: Element,
  options: { root?: string; maxDepth?: number } = {},
): string {
  const { maxDepth = 5 } = options;
  const parts: string[] = [];
  let current: Element | null = element;
  let depth = 0;

  while (current && depth < maxDepth) {
    const tag = current.tagName.toLowerCase();
    if (tag === "html" || tag === "body") break;

    const id = current.attribs?.["id"];
    if (id && isStableId(id)) {
      // An id is unique by definition, so stop climbing.
      parts.unshift(`#${id}`);
      break;
    }

    const classes = stableClasses(current);
    let part = tag + classes.map((name) => `.${name}`).join("");

    // Only pay for :nth-of-type when the selector is otherwise ambiguous.
    if (classes.length === 0) {
      const nth = nthOfType($, current);
      if (nth !== null) part += `:nth-of-type(${nth})`;
    }

    parts.unshift(part);

    const candidate = parts.join(" > ");
    if ($(candidate).length === 1) break;

    const parent: AnyNode | null = current.parent;
    current = parent !== null && parent.type === "tag" ? (parent as Element) : null;
    depth += 1;
  }

  const selector = parts.join(" > ");
  return selector || element.tagName.toLowerCase();
}

/**
 * Guess the element holding the page's primary content, so outlines and
 * recipes ignore chrome. Returns a selector, not an element, so it can be
 * recorded in a recipe.
 */
export function mainSelector($: CheerioAPI): string {
  const candidates = [
    "main",
    "[role=main]",
    "article",
    "#main",
    "#content",
    "#main-content",
    ".main-content",
    ".content",
    ".post",
    ".entry-content",
  ];

  for (const candidate of candidates) {
    const found = $(candidate).first();
    if (found.length === 0) continue;
    // Guard against a `main` that wraps the whole document or is empty.
    const text = found.text().trim();
    if (text.length > 200) return candidate;
  }

  return "body";
}

/** Elements that are chrome rather than content, removed before extraction. */
export const CHROME_SELECTORS = [
  "script",
  "style",
  "noscript",
  "template",
  "svg",
  "iframe[aria-hidden=true]",
  "nav",
  // `header` is deliberately absent. Inside a body fragment it is a section
  // header far more often than site chrome — page builders wrap section titles
  // in one — and removing it silently deletes headings. The site header is
  // caught by `[role=banner]` instead. `footer` and `aside` stay: those really
  // are chrome wherever they appear.
  "footer",
  "aside",
  "[role=navigation]",
  "[role=banner]",
  "[role=contentinfo]",
  "[aria-hidden=true]",
  ".sr-only",
  ".visually-hidden",
  ".cookie-banner",
  ".skip-link",
].join(", ");
