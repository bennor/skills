/**
 * The content model: content types and their fields. This is the artefact a
 * human reviews and signs off, so it is kept small, readable and free of
 * anything target-CMS specific.
 */

import { z } from "zod";

export const FIELD_TYPES = [
  "text",
  "richText",
  "markdown",
  "number",
  "boolean",
  "date",
  "datetime",
  "url",
  "email",
  "slug",
  "image",
  "file",
  "reference",
  "enum",
  "json",
] as const;

export type FieldType = (typeof FIELD_TYPES)[number];

const IDENTIFIER = /^[a-z][a-z0-9_]*$/;

export const fieldSchema = z.object({
  id: z.string().regex(IDENTIFIER, "field id must be snake_case"),
  name: z.string().min(1),
  type: z.enum(FIELD_TYPES),
  required: z.boolean().default(false),
  /** True when the field holds many values. */
  list: z.boolean().default(false),
  /** Target content type id, for `reference` fields. */
  of: z.string().optional(),
  /** Allowed values, for `enum` fields. */
  options: z.array(z.string()).optional(),
  description: z.string().optional(),
});

export const contentTypeSchema = z.object({
  id: z.string().regex(IDENTIFIER, "content type id must be snake_case"),
  name: z.string().min(1),
  description: z.string().optional(),
  /** Cluster this type was derived from, for provenance. */
  cluster: z.string(),
  /** Path shape the type covers, e.g. `/blog/:slug`. */
  urlPattern: z.string().optional(),
  fields: z.array(fieldSchema).min(1),
});

export const contentModelSchema = z.object({
  site: z.string(),
  generatedAt: z.string(),
  types: z.array(contentTypeSchema).min(1),
});

export type Field = z.infer<typeof fieldSchema>;
export type ContentType = z.infer<typeof contentTypeSchema>;
export type ContentModel = z.infer<typeof contentModelSchema>;

export interface ModelIssue {
  severity: "error" | "warning";
  where: string;
  message: string;
}

/**
 * Structural checks a schema cannot express. Errors mean the model cannot be
 * used for extraction; warnings are worth a human look but do not block.
 */
export function lintModel(model: ContentModel): ModelIssue[] {
  const issues: ModelIssue[] = [];
  const typeIds = new Set<string>();

  for (const type of model.types) {
    if (typeIds.has(type.id)) {
      issues.push({
        severity: "error",
        where: type.id,
        message: `Duplicate content type id "${type.id}".`,
      });
    }
    typeIds.add(type.id);
  }

  for (const type of model.types) {
    const fieldIds = new Set<string>();

    for (const field of type.fields) {
      const where = `${type.id}.${field.id}`;

      if (fieldIds.has(field.id)) {
        issues.push({
          severity: "error",
          where,
          message: `Duplicate field id "${field.id}".`,
        });
      }
      fieldIds.add(field.id);

      if (field.type === "reference") {
        if (!field.of) {
          issues.push({
            severity: "error",
            where,
            message: "Reference field needs `of` naming the target content type.",
          });
        } else if (!typeIds.has(field.of)) {
          issues.push({
            severity: "error",
            where,
            message: `Reference target "${field.of}" is not a content type in this model.`,
          });
        }
      }

      if (field.type === "enum" && (field.options?.length ?? 0) === 0) {
        issues.push({
          severity: "error",
          where,
          message: "Enum field needs at least one entry in `options`.",
        });
      }

      if (field.of && field.type !== "reference") {
        issues.push({
          severity: "warning",
          where,
          message: "`of` is only meaningful on reference fields.",
        });
      }
    }

    // Every type needs something stable to key entries on when importing.
    const hasIdentifier = type.fields.some(
      (field) => field.type === "slug" || field.id === "slug" || field.id === "title",
    );
    if (!hasIdentifier) {
      issues.push({
        severity: "warning",
        where: type.id,
        message:
          "No slug or title field. Importers usually need one to key entries on.",
      });
    }

    const richTextCount = type.fields.filter(
      (field) => field.type === "richText" || field.type === "markdown",
    ).length;
    if (richTextCount > 2) {
      issues.push({
        severity: "warning",
        where: type.id,
        message: `${richTextCount} rich text fields. Consider whether some are really one body field.`,
      });
    }
  }

  return issues;
}

/** Parse and lint in one step. Throws on schema or lint errors. */
export function parseModel(input: unknown): ContentModel {
  const model = contentModelSchema.parse(input);
  const errors = lintModel(model).filter((issue) => issue.severity === "error");

  if (errors.length > 0) {
    const detail = errors.map((e) => `  ${e.where}: ${e.message}`).join("\n");
    throw new Error(`Content model has ${errors.length} error(s):\n${detail}`);
  }

  return model;
}
