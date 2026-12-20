/**
 * Extraction recipes and the engine that replays them.
 *
 * A recipe is a declarative description of where each field lives on a page:
 * selectors, meta tags, JSON-LD paths, URL captures, plus a transform chain.
 * A model authors one recipe per content type from a handful of sample
 * outlines; this engine then runs it across every page in the cluster with no
 * model involvement at all. That split is the whole point — inference is
 * expensive and per-type, extraction is cheap and per-page.
 */

import * as cheerio from "cheerio";
import type { CheerioAPI } from "cheerio";
import { z } from "zod";
import {
  htmlToRichText,
  richTextToMarkdown,
  richTextToPlain,
  type RichTextDocument,
} from "./richtext.ts";
import { slugFromUrl, slugify } from "./url.ts";
import type { ContentType, Field } from "./model.ts";
import type { Entry, PageSnapshot } from "./types.ts";

export const sourceSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("selector"),
    selector: z.string().min(1),
    /** Read an attribute instead of the text content. */
    attr: z.string().optional(),
    /** Read inner HTML, for rich text fields. */
    html: z.boolean().default(false),
    /** Collect every match rather than the first. */
    all: z.boolean().default(false),
    /** Child selectors stripped before reading. Share buttons, tip jars,
     * "related posts" rails — the stuff that lives inside the content
     * element but is not the content. */
    exclude: z.array(z.string()).default([]),
  }),
  z.object({
    kind: z.literal("meta"),
    /** Matches `meta[property=]` or `meta[name=]`. */
    name: z.string().min(1),
  }),
  z.object({
    kind: z.literal("jsonld"),
    /** Dot path, e.g. `author.name`. Arrays are mapped over. */
    path: z.string().min(1),
    /** Restrict to JSON-LD objects with this `@type`. */
    type: z.string().optional(),
  }),
  z.object({
    kind: z.literal("url"),
    /** Path pattern with named captures, e.g. `/blog/:year/:slug`. */
    pattern: z.string().optional(),
    /** Capture name to return. Omit to return the whole URL. */
    group: z.string().optional(),
  }),
  z.object({ kind: z.literal("literal"), value: z.unknown() }),
]);

export const transformSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("trim") }),
  z.object({ kind: z.literal("lower") }),
  z.object({ kind: z.literal("upper") }),
  z.object({ kind: z.literal("number") }),
  z.object({ kind: z.literal("boolean") }),
  z.object({ kind: z.literal("date") }),
  z.object({ kind: z.literal("slugify") }),
  z.object({ kind: z.literal("absoluteUrl") }),
  z.object({ kind: z.literal("richText") }),
  z.object({ kind: z.literal("markdown") }),
  z.object({ kind: z.literal("plainText") }),
  z.object({ kind: z.literal("split"), separator: z.string().default(",") }),
  z.object({
    kind: z.literal("regex"),
    pattern: z.string(),
    group: z.number().int().nonnegative().default(1),
  }),
  z.object({
    kind: z.literal("replace"),
    pattern: z.string(),
    with: z.string().default(""),
  }),
  z.object({ kind: z.literal("first") }),
  z.object({ kind: z.literal("unique") }),
  z.object({ kind: z.literal("compact") }),
  z.object({ kind: z.literal("limit"), count: z.number().int().positive() }),
]);

export const fieldRecipeSchema = z.object({
  /** Tried in order; the first source yielding a value wins. */
  from: z.array(sourceSchema).min(1),
  transform: z.array(transformSchema).default([]),
  /** Used when every source comes back empty. */
  fallback: z.unknown().optional(),
});

export const recipeSchema = z.object({
  typeId: z.string(),
  cluster: z.string().optional(),
  match: z
    .object({
      urlRegex: z.string().optional(),
      pathPattern: z.string().optional(),
    })
    .optional(),
  /** Keyed by field id from the content type. */
  fields: z.record(z.string(), fieldRecipeSchema),
});

export type Source = z.infer<typeof sourceSchema>;
export type Transform = z.infer<typeof transformSchema>;
export type FieldRecipe = z.infer<typeof fieldRecipeSchema>;
export type Recipe = z.infer<typeof recipeSchema>;

interface Context {
  $: CheerioAPI;
  url: string;
  jsonLd: unknown[];
}

const squash = (value: string) => value.replace(/\s+/g, " ").trim();

function isEmpty(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  if (typeof value === "string") return value.trim() === "";
  if (Array.isArray(value)) return value.length === 0 || value.every(isEmpty);
  return false;
}

/** Flatten JSON-LD blocks, unwrapping `@graph` containers. */
function collectJsonLd($: CheerioAPI): unknown[] {
  const objects: unknown[] = [];

  $('script[type="application/ld+json"]').each((_, element) => {
    const raw = $(element).text().trim();
    if (!raw) return;
    try {
      const parsed: unknown = JSON.parse(raw);
      const queue = Array.isArray(parsed) ? [...parsed] : [parsed];
      while (queue.length > 0) {
        const item = queue.shift();
        if (item === null || typeof item !== "object") continue;
        const graph = (item as Record<string, unknown>)["@graph"];
        if (Array.isArray(graph)) queue.push(...graph);
        objects.push(item);
      }
    } catch {
      // Malformed JSON-LD is ignored rather than fatal.
    }
  });

  return objects;
}

function matchesType(object: unknown, type: string): boolean {
  if (object === null || typeof object !== "object") return false;
  const value = (object as Record<string, unknown>)["@type"];
  if (typeof value === "string") return value === type;
  if (Array.isArray(value)) return value.includes(type);
  return false;
}

export function dotPath(value: unknown, path: string): unknown {
  let current: unknown = value;

  for (const key of path.split(".")) {
    if (current === null || current === undefined) return undefined;

    if (Array.isArray(current)) {
      const index = Number(key);
      if (Number.isInteger(index) && key.trim() !== "") {
        current = current[index];
        continue;
      }
      // Non-numeric key against an array: map over it and flatten.
      current = current
        .map((item) => dotPath(item, key))
        .filter((item) => item !== undefined)
        .flat();
      continue;
    }

    if (typeof current !== "object") return undefined;
    current = (current as Record<string, unknown>)[key];
  }

  return current;
}

/** `/blog/:year/:slug` to a regex with named capture groups. */
export function patternToRegex(pattern: string): RegExp {
  const source = pattern
    .split("/")
    .map((segment) =>
      segment.startsWith(":")
        ? `(?<${segment.slice(1)}>[^/]+)`
        : segment.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
    )
    .join("/");
  return new RegExp(`^${source}/?$`);
}

function resolveSource(source: Source, ctx: Context): unknown {
  switch (source.kind) {
    case "selector": {
      const nodes = ctx.$(source.selector);
      if (nodes.length === 0) return undefined;

      const read = (index: number): string | undefined => {
        let node = nodes.eq(index);
        if (source.attr) return node.attr(source.attr);
        if (source.exclude.length > 0) {
          // Clone first: the same document is reused for every field on this
          // page, so stripping in place would corrupt later extractions.
          node = node.clone();
          node.find(source.exclude.join(", ")).remove();
        }
        if (source.html) return node.html() ?? undefined;
        return squash(node.text());
      };

      if (!source.all) return read(0);
      return nodes
        .map((index) => read(index))
        .get()
        .filter((value): value is string => value !== undefined && value !== "");
    }

    case "meta": {
      return (
        ctx.$(`meta[property="${source.name}"]`).attr("content") ??
        ctx.$(`meta[name="${source.name}"]`).attr("content")
      );
    }

    case "jsonld": {
      const pool = source.type
        ? ctx.jsonLd.filter((object) => matchesType(object, source.type!))
        : ctx.jsonLd;

      for (const object of pool) {
        const value = dotPath(object, source.path);
        if (!isEmpty(value)) return value;
      }
      return undefined;
    }

    case "url": {
      if (!source.pattern) return ctx.url;
      let pathname: string;
      try {
        pathname = new URL(ctx.url).pathname;
      } catch {
        return undefined;
      }
      const match = patternToRegex(source.pattern).exec(pathname);
      if (!match) return undefined;
      if (!source.group) return ctx.url;
      return match.groups?.[source.group];
    }

    case "literal":
      return source.value;
  }
}

const ELEMENTWISE = new Set<Transform["kind"]>([
  "trim", "lower", "upper", "number", "boolean", "date", "slugify",
  "absoluteUrl", "richText", "markdown", "plainText", "regex", "replace",
]);

function applyOne(value: unknown, transform: Transform, ctx: Context): unknown {
  switch (transform.kind) {
    case "trim":
      return typeof value === "string" ? value.trim() : value;
    case "lower":
      return typeof value === "string" ? value.toLowerCase() : value;
    case "upper":
      return typeof value === "string" ? value.toUpperCase() : value;
    case "number": {
      if (typeof value === "number") return value;
      if (typeof value !== "string") return undefined;
      // Tolerate currency symbols, thousands separators and stray units.
      const cleaned = value.replace(/[^\d.,\-]/g, "").replace(/,(?=\d{3}\b)/g, "");
      const parsed = Number(cleaned.replace(/,/g, "."));
      return Number.isFinite(parsed) ? parsed : undefined;
    }
    case "boolean": {
      if (typeof value === "boolean") return value;
      if (typeof value !== "string") return undefined;
      const normalised = value.trim().toLowerCase();
      if (["true", "yes", "y", "1", "on"].includes(normalised)) return true;
      if (["false", "no", "n", "0", "off"].includes(normalised)) return false;
      return undefined;
    }
    case "date": {
      if (typeof value !== "string" && typeof value !== "number") return undefined;
      const date = new Date(value);
      return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
    }
    case "slugify":
      return typeof value === "string" ? slugify(value) : value;
    case "absoluteUrl": {
      if (typeof value !== "string") return value;
      try {
        return new URL(value, ctx.url).toString();
      } catch {
        return value;
      }
    }
    case "richText":
      return typeof value === "string" ? htmlToRichText(value, ctx.url) : value;
    case "markdown": {
      if (typeof value !== "string") return value;
      return richTextToMarkdown(htmlToRichText(value, ctx.url));
    }
    case "plainText": {
      if (typeof value !== "string") return value;
      return richTextToPlain(htmlToRichText(value, ctx.url));
    }
    case "regex": {
      if (typeof value !== "string") return value;
      const match = new RegExp(transform.pattern).exec(value);
      return match ? (match[transform.group] ?? undefined) : undefined;
    }
    case "replace":
      return typeof value === "string"
        ? value.replace(new RegExp(transform.pattern, "g"), transform.with)
        : value;
    default:
      return value;
  }
}

function applyTransforms(
  input: unknown,
  transforms: Transform[],
  ctx: Context,
): unknown {
  let value = input;

  for (const transform of transforms) {
    if (ELEMENTWISE.has(transform.kind)) {
      value = Array.isArray(value)
        ? value.map((item) => applyOne(item, transform, ctx)).filter((item) => item !== undefined)
        : applyOne(value, transform, ctx);
      continue;
    }

    switch (transform.kind) {
      case "split": {
        const split = (item: unknown) =>
          typeof item === "string"
            ? item.split(transform.separator).map((part) => part.trim())
            : [item];
        value = Array.isArray(value) ? value.flatMap(split) : split(value);
        break;
      }
      case "first":
        value = Array.isArray(value) ? value[0] : value;
        break;
      case "unique":
        value = Array.isArray(value) ? [...new Set(value)] : value;
        break;
      case "compact":
        value = Array.isArray(value) ? value.filter((item) => !isEmpty(item)) : value;
        break;
      case "limit":
        value = Array.isArray(value) ? value.slice(0, transform.count) : value;
        break;
    }
  }

  return value;
}

function coerceScalar(
  value: unknown,
  field: Field,
  ctx: Context,
  warnings: string[],
): unknown {
  switch (field.type) {
    case "text":
      return typeof value === "string" ? squash(value) : String(value);

    case "slug":
      return typeof value === "string" ? slugify(value) : slugify(String(value));

    case "richText": {
      if (value !== null && typeof value === "object" && "type" in value) {
        return value as RichTextDocument;
      }
      if (typeof value === "string") return htmlToRichText(value, ctx.url);
      warnings.push(`${field.id}: cannot read as rich text`);
      return undefined;
    }

    case "markdown":
      if (typeof value === "string") return value;
      if (value !== null && typeof value === "object" && "blocks" in value) {
        return richTextToMarkdown(value as RichTextDocument);
      }
      return undefined;

    case "number": {
      const parsed = typeof value === "number" ? value : Number(value);
      if (!Number.isFinite(parsed)) {
        warnings.push(`${field.id}: "${String(value)}" is not a number`);
        return undefined;
      }
      return parsed;
    }

    case "boolean":
      return typeof value === "boolean" ? value : undefined;

    case "date":
    case "datetime": {
      const date = new Date(value as string);
      if (Number.isNaN(date.getTime())) {
        warnings.push(`${field.id}: "${String(value)}" is not a date`);
        return undefined;
      }
      return field.type === "date"
        ? date.toISOString().slice(0, 10)
        : date.toISOString();
    }

    case "url":
    case "email": {
      if (typeof value !== "string") return undefined;
      if (field.type === "email") return value.trim();
      try {
        return new URL(value, ctx.url).toString();
      } catch {
        return value.trim();
      }
    }

    case "image":
    case "file": {
      if (typeof value === "string") {
        try {
          return { src: new URL(value, ctx.url).toString() };
        } catch {
          return { src: value };
        }
      }
      if (value !== null && typeof value === "object" && "src" in value) return value;
      return undefined;
    }

    case "reference":
      // Left as the raw handle the page gave us (slug, name or URL). Resolving
      // handles to entry ids happens once every type has been extracted.
      return typeof value === "string" ? value.trim() : value;

    case "enum": {
      const text = typeof value === "string" ? value.trim() : String(value);
      if (field.options && !field.options.includes(text)) {
        warnings.push(
          `${field.id}: "${text}" is not one of ${field.options.join(", ")}`,
        );
        return undefined;
      }
      return text;
    }

    case "json":
      return value;
  }
}

function coerce(
  value: unknown,
  field: Field,
  ctx: Context,
  warnings: string[],
): unknown {
  if (isEmpty(value)) return undefined;

  if (field.list) {
    const items = Array.isArray(value) ? value : [value];
    const coerced = items
      .map((item) => coerceScalar(item, field, ctx, warnings))
      .filter((item) => item !== undefined && item !== "");
    return coerced.length > 0 ? coerced : undefined;
  }

  const single = Array.isArray(value) ? value[0] : value;
  return isEmpty(single) ? undefined : coerceScalar(single, field, ctx, warnings);
}

export function matchesRecipe(recipe: Recipe, url: string): boolean {
  if (!recipe.match) return true;

  if (recipe.match.urlRegex && !new RegExp(recipe.match.urlRegex).test(url)) {
    return false;
  }

  if (recipe.match.pathPattern) {
    try {
      const { pathname } = new URL(url);
      if (!patternToRegex(recipe.match.pathPattern).test(pathname)) return false;
    } catch {
      return false;
    }
  }

  return true;
}

/** Run a recipe over one page. Pure and deterministic: no network, no model. */
export function applyRecipe(
  recipe: Recipe,
  type: ContentType,
  snapshot: PageSnapshot,
): Entry {
  const $ = cheerio.load(snapshot.html);
  const ctx: Context = { $, url: snapshot.url, jsonLd: collectJsonLd($) };

  const fields: Record<string, unknown> = {};
  const warnings: string[] = [];

  for (const field of type.fields) {
    const fieldRecipe = recipe.fields[field.id];

    if (!fieldRecipe) {
      if (field.required) {
        warnings.push(`${field.id}: required but the recipe has no rule for it`);
      }
      continue;
    }

    let raw: unknown;
    for (const source of fieldRecipe.from) {
      raw = resolveSource(source, ctx);
      if (!isEmpty(raw)) break;
    }

    if (isEmpty(raw) && fieldRecipe.fallback !== undefined) {
      raw = fieldRecipe.fallback;
    }

    const transformed = applyTransforms(raw, fieldRecipe.transform, ctx);
    const value = coerce(transformed, field, ctx, warnings);

    if (value === undefined) {
      if (field.required) warnings.push(`${field.id}: required but empty`);
      continue;
    }

    fields[field.id] = value;
  }

  const slugField = type.fields.find((field) => field.type === "slug");
  const fromFields = slugField ? fields[slugField.id] : undefined;
  const slug =
    typeof fromFields === "string" && fromFields !== ""
      ? fromFields
      : slugFromUrl(snapshot.url);

  return {
    type: type.id,
    id: `${type.id}/${slug}`,
    slug,
    sourceUrl: snapshot.url,
    fields,
    warnings,
  };
}
