#!/usr/bin/env node
/**
 * assay CLI.
 *
 * Each command is a discrete, resumable step that reads and writes files in
 * the output directory. That matters: the model-driven middle of the pipeline
 * (authoring the content model and recipes) happens between `cluster` and
 * `extract`, so the deterministic steps either side have to stand alone.
 */

import { readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";
import {
  applyAssetFindings,
  auditAssets,
  auditContent,
  renderAudit,
  type AuditReport,
} from "./audit.ts";
import { clusterSite } from "./cluster.ts";
import { collectAssets } from "./assets.ts";
import { discover } from "./discover.ts";
import { Fetcher, isHtml } from "./http.ts";
import { parseModel, type ContentModel } from "./model.ts";
import { outlinePage } from "./outline.ts";
import { applyRecipe, matchesRecipe, recipeSchema, type Recipe } from "./recipe.ts";
import { renderReport, writeBundle, writeJson } from "./emit.ts";
import { validate } from "./validate.ts";
import type { AssetManifest, Clustering, Entry, Inventory } from "./types.ts";

const USAGE = `assay — derive a content model from a live site

Usage
  assay discover <url> [options]     Build a URL inventory from sitemaps or a crawl
  assay cluster [options]            Group the inventory into candidate content types
  assay outline [options]            Print compact page outlines (feed these to a model)
  assay extract [options]            Replay recipes over every page and emit entries
  assay validate [options]           Re-check entries and rewrite the report
  assay audit [options]              Check nothing was missed, and find full-size originals
  assay report [options]             Print the current report

Common options
  --out <dir>            Output directory (default: out)
  --cache-dir <dir>      HTTP cache directory (default: .assay-cache)
  --no-cache             Bypass the HTTP cache
  --concurrency <n>      Simultaneous requests (default: 4)
  --delay <ms>           Minimum gap between requests (default: 200)

discover
  --max-pages <n>        Inventory ceiling (default: 5000)
  --max-depth <n>        Crawl depth when there is no sitemap (default: 4)
  --crawl-only           Skip sitemaps and crawl
  --ignore-robots        Ignore robots.txt Disallow rules

cluster
  --samples <n>          Sample pages per cluster (default: 4)
  --merge-threshold <n>  Structural similarity to merge clusters (default: 0.85)
  --collapse-threshold <n>  Distinct values before a URL position is a variable (default: 5)

outline
  --cluster <id>         Outline that cluster's sample pages
  --url <url>            Outline a single URL (repeatable)
  --limit <n>            Cap the number of pages outlined (default: 4)

extract
  --type <id>            Only extract this content type (repeatable)
  --limit <n>            Cap pages per type, for a smoke test

audit
  --coverage <n>         Flag pages capturing less than this share of their text (default: 0.9)
  --missed <n>           Uncaptured text runs to list per flagged page (default: 5)
  --skip-assets          Only audit content coverage
  --skip-content         Only audit assets
  --apply                Rewrite the asset manifest to point at the originals found
`;

function fail(message: string): never {
  process.stderr.write(`assay: ${message}\n`);
  process.exit(1);
}

const log = (message: string) => process.stderr.write(`${message}\n`);

async function readJson<T>(path: string, hint: string): Promise<T> {
  try {
    return JSON.parse(await readFile(path, "utf8")) as T;
  } catch {
    return fail(`could not read ${path}. ${hint}`);
  }
}

async function readEntries(outDir: string): Promise<Entry[]> {
  const root = join(outDir, "entries");
  const entries: Entry[] = [];

  let types: string[];
  try {
    types = (await readdir(root, { withFileTypes: true }))
      .filter((item) => item.isDirectory())
      .map((item) => item.name);
  } catch {
    return [];
  }

  for (const type of types) {
    const files = await readdir(join(root, type));
    for (const file of files) {
      if (!file.endsWith(".json")) continue;
      entries.push(
        JSON.parse(await readFile(join(root, type, file), "utf8")) as Entry,
      );
    }
  }

  return entries;
}

async function readRecipes(outDir: string, model: ContentModel): Promise<Recipe[]> {
  const recipes: Recipe[] = [];

  for (const type of model.types) {
    const path = join(outDir, "recipes", `${type.id}.json`);
    let raw: unknown;
    try {
      raw = JSON.parse(await readFile(path, "utf8"));
    } catch {
      log(`  no recipe for ${type.id} (expected ${path}); skipping`);
      continue;
    }

    const parsed = recipeSchema.safeParse(raw);
    if (!parsed.success) {
      fail(`invalid recipe ${path}:\n${parsed.error.message}`);
    }
    recipes.push(parsed.data);
  }

  return recipes;
}

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    out: { type: "string", default: "out" },
    "cache-dir": { type: "string", default: ".assay-cache" },
    "no-cache": { type: "boolean", default: false },
    concurrency: { type: "string" },
    delay: { type: "string" },
    "max-pages": { type: "string" },
    "max-depth": { type: "string" },
    "crawl-only": { type: "boolean", default: false },
    "ignore-robots": { type: "boolean", default: false },
    samples: { type: "string" },
    "merge-threshold": { type: "string" },
    "collapse-threshold": { type: "string" },
    cluster: { type: "string" },
    url: { type: "string", multiple: true },
    limit: { type: "string" },
    type: { type: "string", multiple: true },
    coverage: { type: "string" },
    missed: { type: "string" },
    "skip-assets": { type: "boolean", default: false },
    "skip-content": { type: "boolean", default: false },
    apply: { type: "boolean", default: false },
    help: { type: "boolean", short: "h", default: false },
  },
});

const command = positionals[0];
const outDir = values.out ?? "out";
const number = (value: string | undefined, fallback: number) =>
  value === undefined ? fallback : Number(value);

if (values.help || !command) {
  process.stdout.write(USAGE);
  process.exit(command ? 0 : 1);
}

const fetcher = new Fetcher({
  cacheDir: values["cache-dir"],
  cache: !values["no-cache"],
  concurrency: number(values.concurrency, 4),
  delayMs: number(values.delay, 200),
});

switch (command) {
  case "discover": {
    const site = positionals[1];
    if (!site) fail("discover needs a URL");

    const inventory = await discover(site, fetcher, {
      maxPages: number(values["max-pages"], 5000),
      maxDepth: number(values["max-depth"], 4),
      crawlOnly: values["crawl-only"],
      ignoreRobots: values["ignore-robots"],
      onProgress: log,
    });

    await writeJson(join(outDir, "inventory.json"), inventory);
    log(`wrote ${outDir}/inventory.json (${inventory.entries.length} URLs)`);
    break;
  }

  case "cluster": {
    const inventory = await readJson<Inventory>(
      join(outDir, "inventory.json"),
      "Run `assay discover <url>` first.",
    );

    const clustering = await clusterSite(inventory, fetcher, {
      samplesPerCluster: number(values.samples, 4),
      mergeThreshold: number(values["merge-threshold"], 0.85),
      collapseThreshold: number(values["collapse-threshold"], 5),
      onProgress: log,
    });

    await writeJson(join(outDir, "clusters.json"), clustering);

    log("");
    log("cluster                        size  cohesion  path shapes");
    for (const cluster of clustering.clusters) {
      log(
        `${cluster.id.padEnd(30)} ${String(cluster.size).padStart(4)}  ${cluster.cohesion
          .toFixed(2)
          .padStart(8)}  ${cluster.pathShapes.join(", ")}`,
      );
    }
    log("");
    log(`wrote ${outDir}/clusters.json`);
    break;
  }

  case "outline": {
    const limit = number(values.limit, 4);
    let targets: string[] = values.url ?? [];

    if (values.cluster) {
      const clustering = await readJson<Clustering>(
        join(outDir, "clusters.json"),
        "Run `assay cluster` first.",
      );
      const cluster = clustering.clusters.find(
        (item) => item.id === values.cluster,
      );
      if (!cluster) fail(`no cluster "${values.cluster}" in ${outDir}/clusters.json`);
      targets = cluster.samples;
    }

    if (targets.length === 0) fail("outline needs --cluster <id> or --url <url>");

    const { ok, failed } = await fetcher.getAll(targets.slice(0, limit));
    for (const failure of failed) log(`  failed: ${failure.url} (${failure.reason})`);

    const outlines = ok.filter(isHtml).map((snapshot) => outlinePage(snapshot));
    process.stdout.write(`${JSON.stringify(outlines, null, 2)}\n`);
    break;
  }

  case "extract": {
    const model = parseModel(
      await readJson(
        join(outDir, "content-model.json"),
        "Author it from the outlines before extracting.",
      ),
    );

    const clustering = await readJson<Clustering>(
      join(outDir, "clusters.json"),
      "Run `assay cluster` first.",
    );

    const recipes = await readRecipes(outDir, model);
    if (recipes.length === 0) fail(`no recipes found in ${outDir}/recipes/`);

    const wanted = values.type;
    const limit = values.limit ? Number(values.limit) : Infinity;
    const entries: Entry[] = [];

    for (const type of model.types) {
      if (wanted && !wanted.includes(type.id)) continue;

      const recipe = recipes.find((item) => item.typeId === type.id);
      if (!recipe) continue;

      const cluster = clustering.clusters.find((item) => item.id === type.cluster);
      if (!cluster) {
        log(`  ${type.id}: cluster "${type.cluster}" not found; skipping`);
        continue;
      }

      const urls = cluster.urls
        .filter((url) => matchesRecipe(recipe, url))
        .slice(0, limit);

      log(`${type.id}: ${urls.length} page(s)`);
      const { ok, failed } = await fetcher.getAll(urls, (done, total) => {
        if (done % 25 === 0 || done === total) log(`  ${done}/${total}`);
      });

      for (const failure of failed) log(`  failed: ${failure.url}`);
      for (const snapshot of ok) {
        if (!isHtml(snapshot)) continue;
        entries.push(applyRecipe(recipe, type, snapshot));
      }
    }

    const assets = collectAssets(model.site, entries);
    const report = validate(model, entries);

    await writeBundle({
      outDir,
      model,
      recipes,
      entries,
      assets,
      report,
      clustering,
    });

    const errors = report.issues.filter((issue) => issue.severity === "error");
    log("");
    log(
      `wrote ${entries.length} entr${entries.length === 1 ? "y" : "ies"}, ${assets.assets.length} asset(s) to ${outDir}/`,
    );
    log(
      `${errors.length} error(s), ${report.issues.length - errors.length} warning(s) — see ${outDir}/report.md`,
    );
    break;
  }

  case "validate": {
    const model = parseModel(
      await readJson(join(outDir, "content-model.json"), "Nothing to validate."),
    );
    const entries = await readEntries(outDir);
    if (entries.length === 0) fail(`no entries in ${outDir}/entries/`);

    const clustering = await readJson<Clustering>(
      join(outDir, "clusters.json"),
      "Run `assay cluster` first.",
    ).catch(() => undefined as unknown as Clustering);

    const report = validate(model, entries);
    await writeJson(join(outDir, "validation.json"), report);
    process.stdout.write(renderReport(model, report, clustering));
    break;
  }

  case "audit": {
    const model = parseModel(
      await readJson(join(outDir, "content-model.json"), "Nothing to audit."),
    );
    const entries = await readEntries(outDir);
    if (entries.length === 0) fail(`no entries in ${outDir}/entries/`);

    const threshold = number(values.coverage, 0.9);
    const options = {
      coverageThreshold: threshold,
      missedPerPage: number(values.missed, 5),
      onProgress: log,
    };

    let content: AuditReport["content"] = {
      pages: [],
      meanCoverage: 1,
      lowCoverage: 0,
    };
    if (!values["skip-content"]) {
      log(`content coverage: ${entries.length} entr(ies)`);
      content = await auditContent(entries, fetcher, options);
    }

    let assets: AuditReport["assets"] = {
      checked: 0,
      upgradable: 0,
      broken: 0,
      findings: [],
    };
    const manifestPath = join(outDir, "assets", "manifest.json");
    if (!values["skip-assets"]) {
      const manifest = await readJson<AssetManifest>(
        manifestPath,
        "Run `assay extract` first.",
      ).catch(() => undefined);

      if (manifest) {
        log(`assets: ${manifest.assets.length}`);
        assets = await auditAssets(manifest, entries, fetcher, options);

        if (values.apply && assets.upgradable > 0) {
          const applied = applyAssetFindings(manifest, assets.findings);
          await writeJson(manifestPath, manifest);
          log(`applied ${applied} original(s) to ${manifestPath}`);
        }
      } else {
        log("assets: no manifest, skipping");
      }
    }

    const report: AuditReport = {
      site: model.site,
      auditedAt: new Date().toISOString(),
      content,
      assets,
    };

    await writeJson(join(outDir, "audit.json"), report);
    const markdown = renderAudit(report, threshold);
    await writeFile(join(outDir, "audit.md"), markdown, "utf8");
    process.stdout.write(markdown);

    log("");
    log(
      `${content.lowCoverage} page(s) below ${(threshold * 100).toFixed(0)}% coverage, ` +
        `${assets.upgradable} asset(s) with a larger original, ` +
        `${assets.broken} broken — see ${outDir}/audit.md`,
    );
    break;
  }

  case "report": {
    try {
      process.stdout.write(await readFile(join(outDir, "report.md"), "utf8"));
    } catch {
      fail(`no report at ${outDir}/report.md. Run \`assay extract\` first.`);
    }
    break;
  }

  default:
    fail(`unknown command "${command}"\n\n${USAGE}`);
}

if (fetcher.stats.network + fetcher.stats.cache > 0) {
  log(
    `\nhttp: ${fetcher.stats.network} network, ${fetcher.stats.cache} cached, ${fetcher.stats.failed} failed`,
  );
}
