---
name: assay
description: Derive a headless CMS content model from an existing website and extract its content as JSON. Use when asked to migrate a site to a headless CMS, reverse-engineer content types from a live site, work out what content types a site actually has, or produce a content bundle for import into Contentful, Sanity, Payload, Storyblok or similar.
---

# assay

Take a live website, work out what content types it implies, and emit those types plus every entry as JSON.

Use model reasoning to choose content types and field selectors. The `assay` CLI handles discovery, extraction and reporting.

## Setup

The `assay` CLI lives in `packages/assay` of `https://github.com/bennor/skills` (it is not the unrelated `assay` package on npm). Requires Node 22.6 or later:

```bash
git clone https://github.com/bennor/skills.git
cd skills/packages/assay
pnpm install
pnpm build
pnpm link --global
assay --help
```

## Project storage contract

This skill defines the workflow storage policy; the assay CLI's native defaults do not override it.

Resolve the associated project root before starting. Keep **all** extraction and research data under that project's `.assay/`: inventories, page/HTTP caches, source snapshots, outlines, content models, recipes, entries, asset manifests, fixtures, logs, reports and provenance. Run from the project root and pass `--out .assay --cache-dir .assay/cache` on every command that reads or writes run state. If running elsewhere, use the equivalent absolute project paths. Do not use the CLI defaults `out/` or `.assay-cache/`, a root `research/` directory, or temporary output outside `.assay/`.

Before discovery, add a blanket `/.assay/` rule to the project's `.gitignore`, preserving unrelated rules. Check representative paths with `git check-ignore --no-index`. Existing allowlists need explicit review; do not silently hide staged/tracked files, change the index, delete evidence or move a prior run. A legacy run can be migrated only with the user's approval and a check of all import/verification dependencies.

This includes curated research, run-specific configuration, authored recipes and test/source fixtures. Do not exempt them merely because they are small. Use named subdirectories within `.assay/` for additional sites or independent runs, with their cache paths kept inside that same project dotfolder. Record paths and run identities in the dotfolder; never overwrite a prior source snapshot to make a check pass.

Only final app deliverables required to build or serve the application may be exported outside the dotfolder, for example normalised runtime content in `src/content/` and images/fonts in `public/`. Keep these versionable unless the user chooses otherwise. Generic reusable importer/verifier code may live in `scripts/` or `tests/`, but it must not embed run data or rely on hidden research being available in a clean checkout without saying so. Document which regeneration/source-audit commands require local dotfolder data.

Each command reads earlier output from the explicitly selected directory. The HTTP cache lets you repeat extraction and audit without fetching unchanged pages again.

## Workflow

Resume an existing source snapshot from its `.assay` inventory, clusters, outlines and recipes; do not rediscover or recluster for a recipe change. Refresh changed sources as a separately identified snapshot. Reuse the HTTP cache and compact outlines within a pinned snapshot; use `--no-cache` only for a deliberate source refresh into a new run. Read failed-field summaries before opening more samples; do not add model calls or workers merely to reduce elapsed time.

Run steps 1 and 2, derive the model and recipes in steps 3 to 5, then smoke-test extraction. Batch recipe corrections before complete extraction and audit. Observe long CLI jobs through their existing handles with 30-300 second waits where supported, rather than repeated short polls.

### 1. Discover

```bash
assay discover https://example.com --max-pages 2000 --out .assay --cache-dir .assay/cache
```

Reads robots.txt and any sitemaps. Falls back to a same-origin crawl when there is no sitemap. Writes `.assay/inventory.json`.

If the site is large, start with `--max-pages 300` to see the shape of things before committing to a full crawl.

### 2. Cluster

```bash
assay cluster --out .assay --cache-dir .assay/cache
```

Infers URL patterns statistically, fetches a few sample pages per pattern, fingerprints their DOM structure, and merges patterns whose templates match. Writes `.assay/clusters.json` and prints a table.

Read that table before going further. Cluster size tells you what matters: a cluster of 800 pages is a content type, a cluster of 1 is probably a landing page. Cohesion below about 0.7 means the cluster holds more than one template and the model you derive from it will be muddled, so consider raising `--collapse-threshold` or treating the samples as separate types.

### 3. Read the outlines

```bash
assay outline --cluster blog-slug --out .assay --cache-dir .assay/cache
```

Prints a compact JSON summary of that cluster's sample pages: title, meta tags, JSON-LD, headings, and candidate fields with a working CSS selector and a sample value for each. This is the only page content you should ever read. Never fetch raw HTML yourself; a single page can run past 100k tokens, and the outline of the same page is closer to 2k.

Do this for every cluster worth modelling, largest first.

### 4. Write the content model

Write `.assay/content-model.json`. One entry in `types` per content type.

```json
{
  "site": "https://example.com",
  "generatedAt": "2026-07-29T00:00:00.000Z",
  "types": [
    {
      "id": "blog_post",
      "name": "Blog post",
      "description": "Long-form article with an author and publication date.",
      "cluster": "blog-slug",
      "urlPattern": "/blog/:slug",
      "fields": [
        { "id": "title", "name": "Title", "type": "text", "required": true },
        { "id": "slug", "name": "Slug", "type": "slug", "required": true },
        { "id": "body", "name": "Body", "type": "richText", "required": true },
        { "id": "published_at", "name": "Published at", "type": "date" },
        { "id": "author", "name": "Author", "type": "reference", "of": "person" },
        { "id": "tags", "name": "Tags", "type": "text", "list": true }
      ]
    }
  ]
}
```

Field types: `text`, `richText`, `markdown`, `number`, `boolean`, `date`, `datetime`, `url`, `email`, `slug`, `image`, `file`, `reference`, `enum`, `json`. Add `"list": true` for repeated values, `"of"` for reference targets, `"options"` for enums.

How to decide what goes in:

Model the template, not the page. If two clusters produce the same fields, make them one type and give it two recipes.

Give every type a `slug` field. Importers key on it, and without one you get filename collisions.

Mark a field required only when it appears on every sample. When in doubt leave it optional and let the fill rate in the report tell you. A field that turns out to be 100% filled can be promoted later; a required field that is missing on 200 pages blocks the whole extraction.

Name fields for what they mean, not where they sit. `published_at`, not `date_text` or `meta_line`.

Use `reference` when the value is a thing with its own page somewhere in the inventory, such as an author or a category. Use plain text when it is just a label.

Leave out navigation, breadcrumbs, share buttons, cookie banners, related-posts rails, and anything else that belongs to the template rather than the entry. If it is identical on every page in the cluster, it is chrome.

Content types with fewer than about five pages are usually one-off landing pages. Say so and move on rather than inventing a type for each.

### 5. Write the recipes

One file per type at `.assay/recipes/<type_id>.json`, keyed by field id.

```json
{
  "typeId": "blog_post",
  "cluster": "blog-slug",
  "fields": {
    "title": {
      "from": [
        { "kind": "jsonld", "path": "headline", "type": "BlogPosting" },
        { "kind": "meta", "name": "og:title" },
        { "kind": "selector", "selector": "main h1" }
      ]
    },
    "slug": { "from": [{ "kind": "url", "pattern": "/blog/:slug", "group": "slug" }] },
    "body": {
      "from": [{
        "kind": "selector",
        "selector": "article .content",
        "html": true,
        "exclude": [".share-buttons", ".newsletter-signup"]
      }]
    },
    "published_at": {
      "from": [
        { "kind": "jsonld", "path": "datePublished" },
        { "kind": "selector", "selector": "time", "attr": "datetime" }
      ],
      "transform": [{ "kind": "date" }]
    },
    "tags": {
      "from": [{ "kind": "selector", "selector": ".tags a", "all": true }],
      "transform": [{ "kind": "trim" }, { "kind": "unique" }]
    }
  }
}
```

Sources, tried in order until one returns a value:

| Kind | Reads |
| --- | --- |
| `selector` | A CSS selector. Options: `attr` for an attribute, `html: true` for inner HTML, `all: true` for every match, `exclude` to strip child selectors first. |
| `meta` | `<meta property=...>` or `<meta name=...>`. |
| `jsonld` | A dot path into JSON-LD, e.g. `author.name`. Optional `type` restricts to blocks with that `@type`. Arrays are mapped over. |
| `url` | A named capture from a path pattern like `/blog/:year/:slug`. |
| `literal` | A fixed value. |

Transforms, applied in order: `trim`, `lower`, `upper`, `number`, `boolean`, `date`, `slugify`, `absoluteUrl`, `richText`, `markdown`, `plainText`, `split`, `regex`, `replace`, `first`, `unique`, `compact`, `limit`.

Order sources by how stable they are. JSON-LD and meta tags survive redesigns; CSS classes on utility-first sites do not. Put the structured source first and the selector last as a fallback.

Use `exclude` rather than a cleverer selector when a content element contains things that are not content. Share buttons and inline newsletter forms live inside the body wrapper on most sites.

For rich text, select the wrapper and set `html: true`. The `richText` coercion runs automatically for `richText` fields, so you rarely need the transform explicitly.

### 6. Extract and read the report

Smoke test first:

```bash
assay extract --limit 5 --out .assay --cache-dir .assay/cache
cat "$PWD/.assay/report.md"
```

Then run the lot:

```bash
assay extract --out .assay --cache-dir .assay/cache
```

The report is the feedback loop. Read the fill rate column:

A required field below 100% is an error, and either the selector is wrong or the field is not actually required.

An optional field at 0% means the selector never matched. Fix it or drop the field.

An optional field in the low single digits usually means it belongs to a different type, or the cluster holds two template variants. Check a couple of the pages where it did fill.

An optional field around 40 to 60% is often genuinely optional. Confirm with a sample rather than assuming.

Duplicate slugs are reported as errors. They mean two pages will collide on import.

Probe a changed recipe with `--type <id> --limit 5`, keeping the same output/cache flags. These are partial outputs, not a complete bundle. After the batch, run complete extraction and re-read its report. The HTTP cache avoids fetching unchanged pages.

### 7. Audit

Fill rates only tell you a recipe matched something. They cannot tell you the page held content no field ever looked at, and they say nothing about whether the image you captured is the original or a thumbnail the old CMS happened to render. Both are the kind of thing you find out after the import, which is the worst time to find out.

Never finish a migration without this step.

```bash
assay audit --out .assay --cache-dir .assay/cache
```

It writes `.assay/audit.md` and `.assay/audit.json`, and checks two things.

**Content coverage** reconstructs each page's body text and compares it against everything the entries captured. Two numbers per page. *Bundle* is the share captured by any entry anywhere; *own* is the share captured by that page's own entries. Only bundle coverage below the threshold is a real gap. An index page repeating an article's excerpt scores badly on own coverage and perfectly on bundle, and that is fine. Read the "Text no entry captured" list: every line there is content that will not exist after the import.

**Assets** finds the full-size original behind every rendition. It reads the page's own `srcset` first, then applies URL rewrites for the schemes legacy CMSs use: WordPress `-1024x768` and `-scaled` suffixes, Drupal image styles, AEM renditions, Shopify size suffixes, Cloudinary and Wix transform segments, Storyblok `/m/` paths, Squarespace `?format=`, the Next.js image optimizer, and generic `?w=&h=&q=` resize queries. Every candidate is verified with a HEAD, and only a strictly larger image is believed. It also reports assets that no longer resolve, which on an old site is worth knowing before you migrate rather than after.

```bash
assay audit --apply --out .assay --cache-dir .assay/cache
```

`--apply` rewrites `.assay/assets/manifest.json` so `sourceUrl` points at the original, keeping the rendition URL as `renditionUrl`. Asset ids do not change, so entries stay wired up.

Use `--skip-assets` during text-only recipe iteration, or `--skip-content` during asset-only investigation. These partial audits never replace the complete final audit of the complete bundle. Run original-asset HEAD checks once per frozen source snapshot after the recipe batch, not after every text edit. Do not increase concurrency, bypass robots rules or remove request delays to save time. `--coverage 0.95` tightens coverage; `--missed 20` lists more gaps.

Fix below-threshold coverage like a bad fill rate: inspect the failed field, correct its recipe, probe that type, then rerun complete extraction and audit after the batch.

## Checking in with the human

Show the person the cluster table after step 2 and the content model after step 4, before you extract. Those are the two decisions that are expensive to unwind. Getting agreement on the type list and the field list takes a minute; discovering after a 3,000 page extraction that `author` should have been a reference does not.

Show the report after step 6 and say which fill rates you think are wrong and why.

Show the audit after step 7. Say what it found that you plan to fix, and what you are leaving alone and why. Text that only appears on an index page is fine to skip; text no entry captured is not.

## What gets written

```
.assay/
  inventory.json          every URL found
  clusters.json           candidate types with samples and cohesion
  content-model.json      the types and fields you authored
  recipes/<type>.json     the extraction rules you authored
  entries/<type>/<slug>.json
  assets/manifest.json    images and files to upload, with ids
  validation.json         machine-readable coverage and issues
  report.md               the human-readable version
  audit.json              coverage gaps and asset findings from `assay audit`
  audit.md                the human-readable version
  assay.json              run manifest
```

Entries reference assets by `assetId`. The manifest lists source URLs for an importer to fetch and upload. assay does not download assets, because the target CMS owns storage and deduplication. Run `assay audit --apply` first so those URLs point at the originals rather than whatever rendition the old site happened to put on the page.

Rich text is a neutral block tree, not Portable Text or Contentful Rich Text. Map it to the target format in the importer.

## Limits worth stating out loud

Client-rendered content is invisible. assay reads server HTML and does not run JavaScript. If a page is empty without JS, say so rather than producing empty entries.

A cluster holding two template variants produces one muddled type. Low cohesion is the signal. Split it by hand.

Reference fields hold whatever handle the page used, such as an author's display name. The validator flags handles that match no entry, but resolving them to ids is the importer's job.

Utility-class sites give brittle selectors. Prefer JSON-LD and meta, and re-check fill rates after any redesign.

One URL yields one entry. A page holding a repeated block (four products, twenty FAQs, a grid of stockists) cannot be split by assay alone, because those items have no URLs of their own. Extract them as parallel list fields on the page and zip them back into individual entries in a companion script or the importer. Say so rather than modelling a collection as a single entry.

The audit finds the largest original a URL rewrite or `srcset` can reach. It cannot recover a source file the site never served: if the CMS only ever published a 600px crop, 600px is what you get. Say so rather than implying the originals were retrieved.
