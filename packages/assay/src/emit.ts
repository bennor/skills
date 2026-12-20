/**
 * Bundle output. One directory, all plain JSON, no target-CMS coupling — an
 * importer for Contentful, Sanity, Payload or Storyblok reads the same bundle.
 */

import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { ContentModel } from "./model.ts";
import type { Recipe } from "./recipe.ts";
import type { ValidationReport } from "./validate.ts";
import type { AssetManifest, Clustering, Entry, Inventory } from "./types.ts";

export interface Bundle {
  outDir: string;
  model: ContentModel;
  recipes: Recipe[];
  entries: Entry[];
  assets: AssetManifest;
  report: ValidationReport;
  inventory?: Inventory;
  clustering?: Clustering;
}

export async function writeJson(path: string, data: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify(data, null, 2)}\n`, "utf8");
}

function percent(value: number): string {
  return `${(value * 100).toFixed(0)}%`;
}

export function renderReport(
  model: ContentModel,
  report: ValidationReport,
  clustering?: Clustering,
): string {
  const lines: string[] = [
    `# Content model report`,
    ``,
    `**Site:** ${model.site}  `,
    `**Generated:** ${report.validatedAt}  `,
    `**Types:** ${model.types.length}  `,
    `**Entries:** ${report.entryCount}`,
    ``,
    `## Types`,
    ``,
    `| Type | Fields | Entries | Mean fill |`,
    `| --- | --- | --- | --- |`,
  ];

  for (const type of model.types) {
    const coverage = report.coverage.find((item) => item.type === type.id);
    const meanFill =
      coverage && coverage.fields.length > 0
        ? coverage.fields.reduce((sum, field) => sum + field.fillRate, 0) /
          coverage.fields.length
        : 0;
    lines.push(
      `| \`${type.id}\` | ${type.fields.length} | ${coverage?.entries ?? 0} | ${percent(meanFill)} |`,
    );
  }

  for (const type of model.types) {
    const coverage = report.coverage.find((item) => item.type === type.id);
    if (!coverage) continue;

    lines.push(
      ``,
      `### \`${type.id}\` — ${type.name}`,
      ...(type.description ? [``, type.description] : []),
      ``,
      `| Field | Type | Required | Fill |`,
      `| --- | --- | --- | --- |`,
    );

    for (const field of coverage.fields) {
      const definition = type.fields.find((item) => item.id === field.field);
      const typeLabel = definition?.list ? `${field.type}[]` : field.type;
      lines.push(
        `| \`${field.field}\` | ${typeLabel} | ${field.required ? "yes" : "—"} | ${percent(field.fillRate)} (${field.filled}/${field.total}) |`,
      );
    }
  }

  const errors = report.issues.filter((issue) => issue.severity === "error");
  const warnings = report.issues.filter((issue) => issue.severity === "warning");

  if (errors.length > 0) {
    lines.push(``, `## Errors`, ``);
    for (const issue of errors) lines.push(`- \`${issue.where}\` ${issue.message}`);
  }

  if (warnings.length > 0) {
    lines.push(``, `## Warnings`, ``);
    for (const issue of warnings) lines.push(`- \`${issue.where}\` ${issue.message}`);
  }

  if (report.extractionWarnings.length > 0) {
    lines.push(``, `## Extraction warnings`, ``, `| Count | Message |`, `| --- | --- |`);
    for (const warning of report.extractionWarnings.slice(0, 25)) {
      lines.push(`| ${warning.count} | ${warning.message} |`);
    }
  }

  if (clustering) {
    lines.push(
      ``,
      `## Clusters`,
      ``,
      `| Cluster | Size | Cohesion | Path shapes | Mapped to |`,
      `| --- | --- | --- | --- | --- |`,
    );
    for (const cluster of clustering.clusters) {
      const mapped = model.types.find((type) => type.cluster === cluster.id);
      lines.push(
        `| \`${cluster.id}\` | ${cluster.size} | ${cluster.cohesion} | ${cluster.pathShapes.map((shape) => `\`${shape}\``).join(", ")} | ${mapped ? `\`${mapped.id}\`` : "—"} |`,
      );
    }

    const unmapped = clustering.clusters.filter(
      (cluster) => !model.types.some((type) => type.cluster === cluster.id),
    );
    if (unmapped.length > 0) {
      const total = unmapped.reduce((sum, cluster) => sum + cluster.size, 0);
      lines.push(
        ``,
        `${unmapped.length} cluster(s) covering ${total} URL(s) have no content type. Either they are not content, or the model is incomplete.`,
      );
    }
  }

  return `${lines.join("\n")}\n`;
}

export async function writeBundle(bundle: Bundle): Promise<void> {
  const { outDir } = bundle;

  await writeJson(join(outDir, "content-model.json"), bundle.model);
  await writeJson(join(outDir, "assets", "manifest.json"), bundle.assets);
  await writeJson(join(outDir, "validation.json"), bundle.report);

  for (const recipe of bundle.recipes) {
    await writeJson(join(outDir, "recipes", `${recipe.typeId}.json`), recipe);
  }

  // Slugs can collide across a cluster; suffix rather than silently overwrite.
  const used = new Set<string>();
  for (const entry of bundle.entries) {
    let filename = entry.slug || "index";
    let suffix = 2;
    while (used.has(`${entry.type}/${filename}`)) {
      filename = `${entry.slug}-${suffix++}`;
    }
    used.add(`${entry.type}/${filename}`);
    await writeJson(join(outDir, "entries", entry.type, `${filename}.json`), entry);
  }

  if (bundle.inventory) {
    await writeJson(join(outDir, "inventory.json"), bundle.inventory);
  }
  if (bundle.clustering) {
    await writeJson(join(outDir, "clusters.json"), bundle.clustering);
  }

  await mkdir(outDir, { recursive: true });
  await writeFile(
    join(outDir, "report.md"),
    renderReport(bundle.model, bundle.report, bundle.clustering),
    "utf8",
  );

  await writeJson(join(outDir, "assay.json"), {
    tool: "assay",
    version: "0.1.0",
    site: bundle.model.site,
    generatedAt: new Date().toISOString(),
    counts: {
      types: bundle.model.types.length,
      entries: bundle.entries.length,
      assets: bundle.assets.assets.length,
      recipes: bundle.recipes.length,
    },
  });
}
