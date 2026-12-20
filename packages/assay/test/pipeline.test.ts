import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { load as cheerioLoad } from "cheerio";

import {
  capturedText,
  coverageOf,
  indexCaptured,
  renditionCandidates,
  sourceRuns,
  widestFromSrcset,
} from "../src/audit.ts";
import { inferPathShapes } from "../src/cluster.ts";
import { parseRobots } from "../src/discover.ts";
import { lintModel, type ContentModel } from "../src/model.ts";
import { applyRecipe, patternToRegex, dotPath, recipeSchema } from "../src/recipe.ts";
import {
  htmlToRichText,
  richTextToMarkdown,
  richTextToPlain,
} from "../src/richtext.ts";
import { normaliseUrl, slugify } from "../src/url.ts";
import { validate } from "../src/validate.ts";
import type { PageSnapshot } from "../src/types.ts";

const snapshot = (html: string, url = "https://example.com/blog/hello"): PageSnapshot => ({
  url,
  status: 200,
  contentType: "text/html",
  html,
  fetchedAt: "2026-01-01T00:00:00.000Z",
  fromCache: false,
});

describe("url", () => {
  it("strips tracking params and trailing slashes", () => {
    assert.equal(
      normaliseUrl("https://Example.com/about/?utm_source=x&b=2&a=1#top"),
      "https://example.com/about?a=1&b=2",
    );
  });

  it("keeps the root path", () => {
    assert.equal(normaliseUrl("https://example.com/"), "https://example.com/");
  });

  it("resolves relative URLs against a base", () => {
    assert.equal(
      normaliseUrl("../x", "https://example.com/a/b/c"),
      "https://example.com/a/x",
    );
  });

  it("slugifies accented text", () => {
    assert.equal(slugify("Æon — Café Crème!"), "aeon-cafe-creme");
  });
});

describe("robots", () => {
  it("reads sitemaps globally and disallows only for the * group", () => {
    const robots = parseRobots(
      [
        "Sitemap: https://example.com/sitemap.xml",
        "User-agent: BadBot",
        "Disallow: /everything",
        "User-agent: *",
        "Disallow: /admin",
        "Disallow: /private # comment",
      ].join("\n"),
    );

    assert.deepEqual(robots.sitemaps, ["https://example.com/sitemap.xml"]);
    assert.deepEqual(robots.disallowed, ["/admin", "/private"]);
  });
});

describe("path shape inference", () => {
  it("collapses positions with many distinct values", () => {
    const urls = [
      ...Array.from({ length: 8 }, (_, i) => `https://example.com/blog/post-${i}`),
      "https://example.com/blog/tag",
      "https://example.com/about",
    ];

    const shapes = inferPathShapes(urls, 5);
    assert.equal(shapes.get("https://example.com/blog/post-3"), "/blog/:slug");
    assert.equal(shapes.get("https://example.com/about"), "/about");
  });

  it("leaves low-cardinality positions as literals", () => {
    const shapes = inferPathShapes(
      ["https://example.com/a/x", "https://example.com/a/y"],
      5,
    );
    assert.equal(shapes.get("https://example.com/a/x"), "/a/x");
  });

  it("classifies numeric positions", () => {
    const urls = Array.from(
      { length: 6 },
      (_, i) => `https://example.com/p/${100 + i}`,
    );
    assert.equal(inferPathShapes(urls, 5).get("https://example.com/p/101"), "/p/:id");
  });
});

describe("rich text", () => {
  it("unwraps a figure that holds a code block rather than an image", () => {
    const document = htmlToRichText(
      `<figure><pre data-language="ts"><code>const x = 1;</code></pre></figure>`,
    );

    assert.equal(document.blocks.length, 1);
    const [block] = document.blocks;
    assert.equal(block?.type, "code");
    assert.equal(block?.type === "code" ? block.language : null, "ts");
  });

  it("reads the language from a class when there is no data attribute", () => {
    const document = htmlToRichText(
      `<pre><code class="language-python">x = 1</code></pre>`,
    );
    const [block] = document.blocks;
    assert.equal(block?.type === "code" ? block.language : null, "python");
  });

  it("keeps marks and links, and resolves relative hrefs", () => {
    const document = htmlToRichText(
      `<p>a <strong>bold</strong> <a href="/x">link</a></p>`,
      "https://example.com/base/page",
    );

    assert.equal(
      richTextToMarkdown(document),
      "a **bold** [link](https://example.com/x)",
    );
  });

  it("converts lists and quotes", () => {
    const document = htmlToRichText(
      `<ul><li>one</li><li>two</li></ul><blockquote><p>cited</p></blockquote>`,
    );
    assert.equal(richTextToMarkdown(document), "- one\n- two\n\n> cited");
  });

  it("drops chrome inside the content region", () => {
    const document = htmlToRichText(`<div><nav>menu</nav><p>real</p></div>`);
    assert.equal(document.blocks.length, 1);
  });
});

describe("recipe replay", () => {
  const html = `
    <html><head>
      <meta name="description" content="A short summary">
      <script type="application/ld+json">
        {"@type":"BlogPosting","author":{"name":"Ada Lovelace"},"datePublished":"2020-03-04"}
      </script>
    </head><body><main>
      <h1>Hello World</h1>
      <div class="body"><p>First</p><aside class="promo">buy now</aside><p>Second</p></div>
      <ul class="tags"><li>alpha</li><li>beta</li><li>alpha</li></ul>
      <span class="price">£1,234.50</span>
    </main></body></html>`;

  const type = {
    id: "post",
    name: "Post",
    cluster: "blog-slug",
    fields: [
      { id: "title", name: "Title", type: "text", required: true, list: false },
      { id: "slug", name: "Slug", type: "slug", required: true, list: false },
      { id: "summary", name: "Summary", type: "text", required: false, list: false },
      { id: "author", name: "Author", type: "text", required: false, list: false },
      { id: "published_at", name: "Published", type: "date", required: false, list: false },
      { id: "body", name: "Body", type: "richText", required: true, list: false },
      { id: "tags", name: "Tags", type: "text", required: false, list: true },
      { id: "price", name: "Price", type: "number", required: false, list: false },
      { id: "missing", name: "Missing", type: "text", required: true, list: false },
    ],
  } as const;

  const recipe = recipeSchema.parse({
    typeId: "post",
    fields: {
      title: { from: [{ kind: "selector", selector: "h1" }] },
      slug: { from: [{ kind: "url", pattern: "/blog/:slug", group: "slug" }] },
      summary: { from: [{ kind: "meta", name: "description" }] },
      author: { from: [{ kind: "jsonld", path: "author.name", type: "BlogPosting" }] },
      published_at: { from: [{ kind: "jsonld", path: "datePublished" }] },
      body: {
        from: [
          { kind: "selector", selector: "div.body", html: true, exclude: [".promo"] },
        ],
      },
      tags: {
        from: [{ kind: "selector", selector: "ul.tags li", all: true }],
        transform: [{ kind: "unique" }],
      },
      price: {
        from: [{ kind: "selector", selector: ".price" }],
        transform: [{ kind: "number" }],
      },
      missing: { from: [{ kind: "selector", selector: ".nope" }] },
    },
  });

  const entry = applyRecipe(recipe, type as never, snapshot(html));

  it("reads selectors, meta and JSON-LD", () => {
    assert.equal(entry.fields["title"], "Hello World");
    assert.equal(entry.fields["summary"], "A short summary");
    assert.equal(entry.fields["author"], "Ada Lovelace");
  });

  it("captures URL groups", () => {
    assert.equal(entry.fields["slug"], "hello");
    assert.equal(entry.slug, "hello");
  });

  it("coerces dates and numbers", () => {
    assert.equal(entry.fields["published_at"], "2020-03-04");
    assert.equal(entry.fields["price"], 1234.5);
  });

  it("honours exclude when reading html", () => {
    const body = entry.fields["body"] as { blocks: { type: string }[] };
    assert.equal(body.blocks.length, 2);
    assert.equal(richTextToMarkdown(body as never), "First\n\nSecond");
  });

  it("collects and dedupes list fields", () => {
    assert.deepEqual(entry.fields["tags"], ["alpha", "beta"]);
  });

  it("warns about required fields it could not fill", () => {
    assert.ok(entry.warnings.some((warning) => warning.startsWith("missing:")));
    assert.equal(entry.fields["missing"], undefined);
  });

  it("is deterministic", () => {
    const again = applyRecipe(recipe, type as never, snapshot(html));
    assert.deepEqual(again.fields, entry.fields);
  });
});

describe("helpers", () => {
  it("builds named capture groups from a path pattern", () => {
    const match = patternToRegex("/blog/:year/:slug").exec("/blog/2020/hello");
    assert.equal(match?.groups?.["year"], "2020");
    assert.equal(match?.groups?.["slug"], "hello");
  });

  it("maps dot paths over arrays", () => {
    assert.deepEqual(
      dotPath({ items: [{ name: "a" }, { name: "b" }] }, "items.name"),
      ["a", "b"],
    );
  });
});

describe("model lint", () => {
  it("rejects references to unknown types", () => {
    const model: ContentModel = {
      site: "https://example.com",
      generatedAt: "2026-01-01T00:00:00.000Z",
      types: [
        {
          id: "post",
          name: "Post",
          cluster: "c",
          fields: [
            { id: "title", name: "Title", type: "text", required: true, list: false },
            { id: "author", name: "Author", type: "reference", of: "person", required: false, list: false },
          ],
        },
      ],
    };

    const issues = lintModel(model);
    assert.ok(
      issues.some(
        (issue) => issue.severity === "error" && issue.where === "post.author",
      ),
    );
  });
});

describe("validation", () => {
  const model: ContentModel = {
    site: "https://example.com",
    generatedAt: "2026-01-01T00:00:00.000Z",
    types: [
      {
        id: "post",
        name: "Post",
        cluster: "c",
        fields: [
          { id: "title", name: "Title", type: "text", required: true, list: false },
          { id: "rare", name: "Rare", type: "text", required: false, list: false },
        ],
      },
    ],
  };

  const entries = Array.from({ length: 20 }, (_, i) => ({
    type: "post",
    id: `post/p${i}`,
    slug: `p${i}`,
    sourceUrl: `https://example.com/p${i}`,
    fields: i === 0 ? { title: "t", rare: "x" } : { title: "t" },
    warnings: [],
  }));

  const report = validate(model, entries);

  it("computes fill rates", () => {
    const coverage = report.coverage[0]!;
    assert.equal(coverage.fields.find((f) => f.field === "title")?.fillRate, 1);
    assert.equal(coverage.fields.find((f) => f.field === "rare")?.fillRate, 0.05);
  });

  it("flags sparse optional fields", () => {
    assert.ok(
      report.issues.some(
        (issue) => issue.where === "post.rare" && issue.severity === "warning",
      ),
    );
  });

  it("flags duplicate slugs", () => {
    const duplicated = validate(model, [
      { ...entries[0]!, slug: "same", sourceUrl: "https://example.com/a" },
      { ...entries[1]!, slug: "same", sourceUrl: "https://example.com/b" },
    ]);
    assert.ok(duplicated.issues.some((issue) => issue.severity === "error"));
  });
});

describe("rendition rules", () => {
  const originals = (src: string) =>
    renditionCandidates(src).map((candidate) => candidate.url);

  it("strips a WordPress size suffix", () => {
    assert.ok(
      originals(
        "https://example.com/wp-content/uploads/2024/10/photo-1024x442.webp",
      ).includes("https://example.com/wp-content/uploads/2024/10/photo.webp"),
    );
  });

  it("strips a WordPress -scaled suffix", () => {
    assert.ok(
      originals("https://example.com/wp-content/uploads/a/banner-scaled.jpg")
        .includes("https://example.com/wp-content/uploads/a/banner.jpg"),
    );
  });

  it("unwinds a Drupal image style and its itok", () => {
    assert.ok(
      originals(
        "https://example.com/sites/default/files/styles/large/public/2024/hero.jpg?itok=abc123",
      ).includes("https://example.com/sites/default/files/2024/hero.jpg"),
    );
  });

  it("unwinds an AEM rendition", () => {
    assert.ok(
      originals(
        "https://example.com/content/dam/brand/hero.jpg/_jcr_content/renditions/cq5dam.web.1280.1280.jpeg",
      ).includes("https://example.com/content/dam/brand/hero.jpg"),
    );
  });

  it("strips a Shopify size suffix", () => {
    assert.ok(
      originals("https://cdn.shopify.com/s/files/1/shirt_800x600_crop_center.jpg")
        .includes("https://cdn.shopify.com/s/files/1/shirt.jpg"),
    );
  });

  it("strips a Cloudinary transform segment", () => {
    assert.ok(
      originals(
        "https://res.cloudinary.com/demo/image/upload/w_800,h_600,c_fill/v1699/photo.jpg",
      ).includes("https://res.cloudinary.com/demo/image/upload/v1699/photo.jpg"),
    );
  });

  it("strips a Wix transform segment", () => {
    assert.ok(
      originals(
        "https://static.wixstatic.com/media/abc~mv2.jpg/v1/fill/w_800,h_600,q_90/abc~mv2.jpg",
      ).includes("https://static.wixstatic.com/media/abc~mv2.jpg"),
    );
  });

  it("asks Squarespace for the original format", () => {
    assert.ok(
      originals("https://images.squarespace-cdn.com/content/x/hero.jpg?format=1500w")
        .includes(
          "https://images.squarespace-cdn.com/content/x/hero.jpg?format=original",
        ),
    );
  });

  it("unwraps the Next.js image optimizer", () => {
    assert.ok(
      originals("https://example.com/_next/image?url=%2Fmedia%2Fphoto.jpg&w=640&q=75")
        .includes("https://example.com/media/photo.jpg"),
    );
  });

  it("strips generic resize query parameters", () => {
    assert.ok(
      originals("https://images.ctfassets.net/x/y/photo.png?w=800&h=600&fm=webp&q=80")
        .includes("https://images.ctfassets.net/x/y/photo.png"),
    );
  });

  it("leaves a plain URL alone", () => {
    assert.deepEqual(originals("https://example.com/media/photo.jpg"), []);
  });

  it("does not mistake a version query for a rendition", () => {
    assert.deepEqual(originals("https://example.com/media/photo.jpg?v=12345"), []);
  });

  it("takes the widest candidate from a srcset", () => {
    const $ = cheerioLoad(`
      <img src="https://example.com/a-300x200.webp"
           srcset="https://example.com/a-300x200.webp 300w,
                   https://example.com/a-1024x683.webp 1024w,
                   https://example.com/a.webp 1600w">
    `);
    assert.equal(
      widestFromSrcset($, "https://example.com/a-300x200.webp", "https://example.com/p"),
      "https://example.com/a.webp",
    );
  });
});

describe("content coverage", () => {
  it("flattens rich text and lists into captured text", () => {
    const captured = capturedText({
      title: "Hello",
      tags: ["one", "two"],
      body: htmlToRichText("<p>Body copy here.</p>"),
    }).join(" ");
    assert.match(captured, /Hello/);
    assert.match(captured, /one/);
    assert.match(captured, /Body copy here\./);
  });

  it("reads block-level runs from the content root without chrome", () => {
    const runs = sourceRuns(
      cheerioLoad(`
        <body>
          <nav><a href="/">Navigation link here</a></nav>
          <main>
            <h2>A heading that is long enough</h2>
            <p>A paragraph of body copy that should be counted.</p>
            <script>var ignored = "a string long enough to count";</script>
          </main>
          <footer>Footer text that should be ignored</footer>
        </body>
      `),
    );
    assert.deepEqual(runs, [
      "A heading that is long enough",
      "A paragraph of body copy that should be counted.",
    ]);
  });
});

describe("coverage matching", () => {
  const runsIn = (html: string) => sourceRuns(cheerioLoad(`<main>${html}</main>`));

  it("counts a short run that was captured verbatim", () => {
    assert.deepEqual(
      coverageOf(runsIn("<li>2 punnets cherry tomatoes, chopped</li>"), [
        "2 punnets cherry tomatoes, chopped",
      ]).missed,
      [],
    );
  });

  it("still flags a short run nothing captured", () => {
    assert.deepEqual(
      coverageOf(runsIn("<li>2 punnets cherry tomatoes, chopped</li>"), [
        "1 brown onion, diced",
      ]).missed,
      ["2 punnets cherry tomatoes, chopped"],
    );
  });

  it("does not match a short run across a word boundary", () => {
    assert.deepEqual(
      coverageOf(
        runsIn("<table><tr><td>Iron milligrams</td></tr></table>"),
        ["Ironing milligramsxx"],
      ).missed,
      ["Iron milligrams"],
    );
  });

  it("matches a long run through a rich-text round trip", () => {
    const body = htmlToRichText(
      "<p>People absorb haem iron four to five times more easily than non-haem iron.</p>",
    );
    const { coverage, missed } = coverageOf(
      runsIn(
        "<p>People absorb haem iron four to five times more easily than non-haem iron.\u00b2</p>",
      ),
      [richTextToPlain(body)],
    );
    assert.equal(missed.length, 0);
    assert.equal(coverage, 1);
  });
});

describe("plain text", () => {
  it("keeps link text and drops the href", () => {
    const doc = htmlToRichText(
      '<p>Email: <a href="mailto:x@y.com"><strong>x@y.com</strong></a></p>',
    );
    assert.equal(richTextToPlain(doc), "Email: x@y.com");
  });

  it("does not leak markdown punctuation", () => {
    const doc = htmlToRichText("<p>A <em>stressed</em> (parenthetical) note.</p>");
    assert.equal(richTextToPlain(doc), "A stressed (parenthetical) note.");
  });
});

describe("bundle coverage", () => {
  const runsIn = (html: string) => sourceRuns(cheerioLoad(`<main>${html}</main>`));
  const listing = runsIn(
    "<p>A warming spiced dish filled with pantry staples and fresh herbs.</p>",
  );

  it("counts text another entry holds as repeated, not missing", () => {
    const bundle = indexCaptured([
      "A warming spiced dish filled with pantry staples and fresh herbs.",
    ]);
    const result = coverageOf(listing, ["Iron-Rich Recipes"], bundle);
    assert.deepEqual(result.missed, []);
    assert.equal(result.elsewhere, 1);
    assert.equal(result.bundleCoverage, 1);
    assert.ok(result.coverage < 1);
  });

  it("still reports text nothing in the bundle holds", () => {
    const bundle = indexCaptured(["Something completely unrelated to the dish"]);
    const result = coverageOf(listing, ["Iron-Rich Recipes"], bundle);
    assert.equal(result.missed.length, 1);
    assert.equal(result.elsewhere, 0);
    assert.equal(result.bundleCoverage, 0);
  });
});
