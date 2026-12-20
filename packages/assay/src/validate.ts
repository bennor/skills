/**
 * Validate extracted entries against the content model.
 *
 * The most useful output here is the per-field fill rate. A field that is
 * present on 4% of pages is usually a modelling mistake — either it belongs to
 * a different type, or the selector only matches one template variant. That is
 * the signal worth taking back to a human before anything reaches a CMS.
 */

import type { ContentModel } from "./model.ts";
import type { Entry } from "./types.ts";

export interface FieldCoverage {
  field: string;
  type: string;
  required: boolean;
  filled: number;
  total: number;
  fillRate: number;
}

export interface TypeCoverage {
  type: string;
  entries: number;
  fields: FieldCoverage[];
}

export interface ValidationIssue {
  severity: "error" | "warning";
  where: string;
  message: string;
}

export interface ValidationReport {
  site: string;
  validatedAt: string;
  entryCount: number;
  coverage: TypeCoverage[];
  issues: ValidationIssue[];
  /** Warnings raised during extraction, grouped by message. */
  extractionWarnings: { message: string; count: number; examples: string[] }[];
}

export interface ValidateOptions {
  /** Fill rate below which an optional field is flagged. */
  sparseThreshold?: number;
}

function isEmpty(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  if (typeof value === "string") return value.trim() === "";
  if (Array.isArray(value)) return value.length === 0;
  return false;
}

export function validate(
  model: ContentModel,
  entries: Entry[],
  options: ValidateOptions = {},
): ValidationReport {
  const { sparseThreshold = 0.1 } = options;

  const issues: ValidationIssue[] = [];
  const coverage: TypeCoverage[] = [];
  const byType = new Map<string, Entry[]>();

  for (const entry of entries) {
    const bucket = byType.get(entry.type);
    if (bucket) bucket.push(entry);
    else byType.set(entry.type, [entry]);
  }

  // Slugs are what importers key on, so collisions matter more than they look.
  const slugsByType = new Map<string, Map<string, string[]>>();

  for (const type of model.types) {
    const typeEntries = byType.get(type.id) ?? [];

    if (typeEntries.length === 0) {
      issues.push({
        severity: "warning",
        where: type.id,
        message: "No entries extracted for this content type.",
      });
    }

    const slugs = new Map<string, string[]>();
    for (const entry of typeEntries) {
      const existing = slugs.get(entry.slug);
      if (existing) existing.push(entry.sourceUrl);
      else slugs.set(entry.slug, [entry.sourceUrl]);
    }
    slugsByType.set(type.id, slugs);

    for (const [slug, urls] of slugs) {
      if (urls.length > 1) {
        issues.push({
          severity: "error",
          where: `${type.id}/${slug}`,
          message: `Slug used by ${urls.length} pages: ${urls.slice(0, 3).join(", ")}`,
        });
      }
    }

    const fields: FieldCoverage[] = type.fields.map((field) => {
      const filled = typeEntries.filter(
        (entry) => !isEmpty(entry.fields[field.id]),
      ).length;
      const total = typeEntries.length;
      const fillRate = total === 0 ? 0 : filled / total;

      if (field.required && filled < total) {
        issues.push({
          severity: "error",
          where: `${type.id}.${field.id}`,
          message: `Required field missing on ${total - filled} of ${total} entries.`,
        });
      } else if (
        !field.required &&
        total > 0 &&
        fillRate > 0 &&
        fillRate < sparseThreshold
      ) {
        issues.push({
          severity: "warning",
          where: `${type.id}.${field.id}`,
          message: `Only ${(fillRate * 100).toFixed(1)}% filled. Wrong type, or a selector that matches one template variant?`,
        });
      } else if (total > 0 && filled === 0) {
        issues.push({
          severity: "warning",
          where: `${type.id}.${field.id}`,
          message: "Never filled. The selector probably does not match.",
        });
      }

      return {
        field: field.id,
        type: field.type,
        required: field.required,
        filled,
        total,
        fillRate: Number(fillRate.toFixed(3)),
      };
    });

    coverage.push({ type: type.id, entries: typeEntries.length, fields });
  }

  // Reference fields hold raw handles from the page; check they point at
  // something that was actually extracted.
  for (const type of model.types) {
    const references = type.fields.filter(
      (field) => field.type === "reference" && field.of,
    );
    if (references.length === 0) continue;

    for (const field of references) {
      const targets = slugsByType.get(field.of!);
      if (!targets) continue;

      const dangling = new Set<string>();
      for (const entry of byType.get(type.id) ?? []) {
        const value = entry.fields[field.id];
        if (isEmpty(value)) continue;
        const handles = Array.isArray(value) ? value : [value];
        for (const handle of handles) {
          if (typeof handle !== "string") continue;
          // Handles are matched loosely: a page rarely links a reference by the
          // exact slug an importer will use.
          const slug = handle.toLowerCase().replace(/[^a-z0-9]+/g, "-");
          if (!targets.has(slug) && !targets.has(handle)) dangling.add(handle);
        }
      }

      if (dangling.size > 0) {
        issues.push({
          severity: "warning",
          where: `${type.id}.${field.id}`,
          message: `${dangling.size} reference handle(s) match no ${field.of} entry: ${[...dangling].slice(0, 3).join(", ")}`,
        });
      }
    }
  }

  const grouped = new Map<string, string[]>();
  for (const entry of entries) {
    for (const warning of entry.warnings) {
      // Group by the message shape, not the specific value, so a thousand
      // identical failures read as one line.
      const key = warning.replace(/"[^"]*"/g, '"…"');
      const bucket = grouped.get(key);
      if (bucket) bucket.push(entry.sourceUrl);
      else grouped.set(key, [entry.sourceUrl]);
    }
  }

  return {
    site: model.site,
    validatedAt: new Date().toISOString(),
    entryCount: entries.length,
    coverage,
    issues,
    extractionWarnings: [...grouped.entries()]
      .map(([message, urls]) => ({
        message,
        count: urls.length,
        examples: urls.slice(0, 3),
      }))
      .sort((a, b) => b.count - a.count),
  };
}
