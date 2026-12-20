# assay

Point it at a website. Get back the content model that site implies, plus every entry as JSON, ready for import into a headless CMS.

An assay determines the composition of an ore body from a handful of samples. Same idea here: read a few pages per template, work out the structure, then apply that structure to everything.

## Why it is built this way

The obvious approach is to feed pages to a language model and ask for JSON. That works on ten pages and falls apart on a thousand.

One real page from overreacted.io is 758KB of HTML. Its outline, which is all a model actually needs to identify fields, is 12KB. That is a 64x reduction, and it is the whole design.

So assay splits the work by what genuinely needs judgement:

| Stage | Needs a model? | Cost scales with |
| --- | --- | --- |
| Find URLs | No | nothing |
| Group pages into candidate types | No | nothing |
| Decide what the content types are | Yes | number of types |
| Write selectors for each field | Yes | number of types |
| Pull those fields from every page | No | nothing |
| Convert HTML to rich text | No | nothing |
| Validate and report | No | nothing |

A model sees three to five sample pages per content type and writes an extraction recipe. Replaying that recipe across 3,000 pages costs zero tokens. Adding pages to the crawl does not make the job more expensive.

## Architecture

```mermaid
flowchart TB
    subgraph before["Deterministic"]
        A["discover<br/>robots.txt, sitemaps,<br/>crawl fallback"]
        B["cluster<br/>URL path shapes +<br/>DOM fingerprints"]
        C["outline<br/>compact page summaries<br/>~64x smaller than HTML"]
    end

    subgraph judgement["Model and human"]
        D["content-model.json<br/>types, fields, references"]
        E["recipes/*.json<br/>sources and transforms"]
    end

    subgraph after["Deterministic"]
        F["extract<br/>replay recipes<br/>over every page"]
        G["validate<br/>fill rates, slugs,<br/>dangling references"]
        H["bundle<br/>entries, assets, report"]
    end

    A --> B --> C --> D --> E --> F --> G --> H
    G -.->|coverage says the model is wrong| D
```

The loop back from validation matters more than it looks. Fill rates are how you find out that `author` only resolved on 4% of pages, which usually means the cluster held two templates rather than one.

### Modules

```mermaid
flowchart LR
    SITE[("source site")]
    CACHE[(".assay-cache")]

    SITE --> HTTP["http<br/>throttle, retry,<br/>cache, robots"]
    HTTP <--> CACHE

    HTTP --> DISC["discover"]
    HTTP --> CLUS["cluster"]
    HTTP --> REP["recipe<br/>replay engine"]

    DISC --> INV["inventory.json"] --> CLUS
    FP["fingerprint"] --> CLUS
    CLUS --> CLJ["clusters.json"] --> OUTL["outline"]
    SEL["selector"] --> OUTL

    OUTL --> MODEL(["model authors<br/>model + recipes"])
    MODEL --> CM["content-model.json"] --> REP
    MODEL --> RCP["recipes/*.json"] --> REP

    RT["richtext"] --> REP
    REP --> ENT["entries/*.json"]
    ENT --> ASSET["assets"] --> MAN["assets/manifest.json"]
    ENT --> VAL["validate"] --> RPT["report.md"]
```

## Install

This CLI is not published under the `assay` name on npm. Install it from this repository (requires Node 22.6 or later):

```bash
git clone https://github.com/bennor/skills.git
cd skills/packages/assay
pnpm install
pnpm build
pnpm link --global
```

## Use

```bash
assay discover https://example.com --max-pages 2000
assay cluster
assay outline --cluster blog-slug      # feed this to a model
# author out/content-model.json and out/recipes/*.json
assay extract
cat out/report.md
```

Steps 3 and 4 are where a model earns its keep. The skill in `../../skills/assay` teaches an agent to do them: how to choose field types, when a reference beats plain text, and how to read fill rates. It is in the standard skill format, so `pnpx skills add bennor/skills --skill assay` installs it into supported agent hosts.

Every request is cached on disk, so re-running `extract` after fixing a selector re-reads from `.assay-cache` instead of the network.

### A real run

Against overreacted.io, a 58 post blog with no sitemap:

```
$ assay discover https://overreacted.io --max-pages 80
robots.txt: 0 sitemap(s), 0 disallow rule(s)
no sitemap URLs; falling back to crawl
inventory: 60 URL(s)

$ assay cluster
3 distinct path shape(s)
cluster                        size  cohesion  path shapes
slug                             58      1.00  /:slug
root                              1      1.00  /
slug-l-email-protection           1      1.00  /:slug/l/email-protection

$ assay extract
wrote 56 entries, 62 asset(s) to out/
0 error(s), 0 warning(s)
```

One content type, seven fields, 56 entries. A single post came back with 246 paragraphs, 99 code blocks with languages detected, 30 headings, 12 lists and 28 dividers.

## Output

```
out/
  inventory.json            every URL found, with provenance
  clusters.json             candidate types, samples, cohesion scores
  content-model.json        types and fields
  recipes/<type>.json       extraction rules
  entries/<type>/<slug>.json
  assets/manifest.json      source URLs and ids for upload
  validation.json           coverage and issues, machine-readable
  report.md                 the same thing for a human
  assay.json                run manifest
```

Nothing in the bundle is specific to a target CMS. Rich text is a small neutral block tree that maps onto Portable Text, Contentful Rich Text or Lexical without loss. Assets are recorded, not downloaded, because the destination owns storage and deduplication.

## Design notes

**Path shapes are inferred, not guessed.** Regex heuristics get `/blog/2024/hello` wrong in both directions. assay builds a trie over the whole inventory and collapses positions that hold many distinct values, so `/blog/:slug` and `/blog/tag` come out correctly separated because one position has 400 values and the other has 6.

**Fingerprints use tag paths, not classes.** Two pages from one template share DOM nesting even when their text differs. On a Tailwind site the class names are close to noise, so structural similarity is computed over depth-limited tag paths like `main>article>h1`. Clusters that reach the same template from different URL shapes get merged when their samples agree structurally and their JSON-LD types overlap.

**Selectors are generated for stability, not uniqueness.** A selector that is unique on the page you derived it from is useless if it breaks on the next one. The generator prefers ids and human-looking class names, skips CSS-in-JS hashes and utility classes where it can, and only falls back to `:nth-of-type` when nothing better exists.

**Recipes are data, not code.** A recipe is JSON that a model writes and a human can read and edit. That keeps the expensive part reviewable and makes extraction reproducible: the same recipe and the same page always produce the same entry.

## Library

The CLI is a thin wrapper. Everything is importable:

```ts
import { Fetcher, discover, clusterSite, outlinePage, applyRecipe, validate } from "assay";

const fetcher = new Fetcher({ concurrency: 4, delayMs: 200 });
const inventory = await discover("https://example.com", fetcher);
const clustering = await clusterSite(inventory, fetcher);
const outline = outlinePage(await fetcher.get(clustering.clusters[0].samples[0]));
```

## Limits

It reads server HTML and does not execute JavaScript, so client-rendered content is invisible.

A cluster containing two template variants yields one confused content type. Cohesion below roughly 0.7 is the warning sign, and splitting it is a manual call.

Reference fields hold whatever handle the page used, such as an author's display name. Validation flags handles that match no entry, but resolving them to ids belongs to the importer.

Scaffolding an app from the bundle is deliberately out of scope. Deriving a content model is a one-shot analysis; building an app is ongoing work against a repo. Two tools.

## Development

```bash
pnpm install
pnpm typecheck
pnpm test
node src/cli.ts --help    # Node runs the TypeScript directly
```
