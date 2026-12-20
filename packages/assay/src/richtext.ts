/**
 * HTML to a neutral rich text document.
 *
 * Deliberately not Portable Text, Contentful Rich Text or Lexical: those are
 * target-specific, and assay stops short of the CMS. This is a small, boring
 * tree that maps cleanly onto any of them, and to Markdown.
 */

import * as cheerio from "cheerio";
import type { CheerioAPI } from "cheerio";
import type { AnyNode, Element } from "domhandler";
import { CHROME_SELECTORS } from "./selector.ts";

export type Mark = "bold" | "italic" | "code" | "strike" | "sup" | "sub";

export type Inline =
  | { type: "text"; value: string; marks?: Mark[] }
  | { type: "link"; href: string; children: Inline[] }
  | { type: "lineBreak" };

export type Block =
  | { type: "paragraph"; children: Inline[] }
  | { type: "heading"; level: 2 | 3 | 4; children: Inline[] }
  | { type: "list"; ordered: boolean; items: Block[][] }
  | { type: "quote"; children: Block[] }
  | { type: "code"; language?: string; value: string }
  | { type: "image"; src: string; alt?: string; caption?: string }
  | { type: "embed"; src: string }
  | { type: "table"; rows: string[][] }
  | { type: "divider" };

export interface RichTextDocument {
  type: "richText";
  blocks: Block[];
}

const MARK_TAGS: Record<string, Mark> = {
  strong: "bold",
  b: "bold",
  em: "italic",
  i: "italic",
  code: "code",
  s: "strike",
  del: "strike",
  strike: "strike",
  sup: "sup",
  sub: "sub",
};

function squash(value: string): string {
  return value.replace(/\s+/g, " ");
}

function resolve(href: string, baseUrl?: string): string {
  if (!baseUrl) return href;
  try {
    return new URL(href, baseUrl).toString();
  } catch {
    return href;
  }
}

function parseInline(
  $: CheerioAPI,
  nodes: AnyNode[],
  baseUrl: string | undefined,
  marks: Mark[] = [],
): Inline[] {
  const out: Inline[] = [];

  for (const node of nodes) {
    if (node.type === "text") {
      const value = squash(node.data);
      if (!value.trim()) {
        // Keep a single separating space, drop pure indentation whitespace.
        if (value === " " && out.length > 0) {
          out.push({ type: "text", value: " ", ...(marks.length ? { marks } : {}) });
        }
        continue;
      }
      out.push({ type: "text", value, ...(marks.length ? { marks } : {}) });
      continue;
    }

    if (node.type !== "tag") continue;
    const element = node as Element;
    const tag = element.tagName.toLowerCase();

    if (tag === "br") {
      out.push({ type: "lineBreak" });
      continue;
    }

    if (tag === "a") {
      const href = element.attribs?.["href"];
      const children = parseInline($, element.children, baseUrl, marks);
      if (href && children.length > 0) {
        out.push({ type: "link", href: resolve(href, baseUrl), children });
      } else {
        out.push(...children);
      }
      continue;
    }

    const mark = MARK_TAGS[tag];
    const nextMarks = mark && !marks.includes(mark) ? [...marks, mark] : marks;
    out.push(...parseInline($, element.children, baseUrl, nextMarks));
  }

  // Merge adjacent text runs sharing the same marks, so a nested <em><strong>
  // does not produce a dozen one-character nodes. lineBreak nodes are never
  // merged — they are structural, not text.
  const merged: Inline[] = [];
  for (const item of out) {
    const previous = merged.at(-1);
    if (
      item.type === "text" &&
      previous?.type === "text" &&
      JSON.stringify(previous.marks ?? []) === JSON.stringify(item.marks ?? [])
    ) {
      previous.value += item.value;
    } else {
      merged.push(item);
    }
  }

  return merged.filter((item) => {
    if (item.type === "link") return true;
    if (item.type === "lineBreak") return true;
    // Drop empty/whitespace-only text nodes, but keep a single space
    // that separates inline content.
    return item.type === "text" && (item.value.trim() !== "" || item.value === " ");
  });
}

function parseBlocks(
  $: CheerioAPI,
  nodes: AnyNode[],
  baseUrl: string | undefined,
): Block[] {
  const blocks: Block[] = [];

  for (const node of nodes) {
    if (node.type === "text") {
      const value = squash(node.data).trim();
      if (value) blocks.push({ type: "paragraph", children: [{ type: "text", value }] });
      continue;
    }

    if (node.type !== "tag") continue;
    const element = node as Element;
    const tag = element.tagName.toLowerCase();
    const $element = $(element);

    switch (tag) {
      case "p": {
        const children = parseInline($, element.children, baseUrl);
        if (children.length > 0) blocks.push({ type: "paragraph", children });
        break;
      }

      case "h1":
      case "h2":
      case "h3":
      case "h4":
      case "h5":
      case "h6": {
        const children = parseInline($, element.children, baseUrl);
        if (children.length === 0) break;
        // Clamp to 2..4: an h1 inside body copy is almost always the page
        // title duplicated, and h5/h6 rarely survive a CMS migration intact.
        const raw = Number(tag.slice(1));
        const level = (raw <= 2 ? 2 : raw >= 4 ? 4 : 3) as 2 | 3 | 4;
        blocks.push({ type: "heading", level, children });
        break;
      }

      case "ul":
      case "ol": {
        // Built with an explicit loop, not cheerio's .map().get(): that
        // flattens nested arrays, which silently collapses list items.
        const items: Block[][] = [];
        $element.children("li").each((_, li) => {
          const parsed = parseBlocks($, (li as Element).children, baseUrl);
          if (parsed.length > 0) items.push(parsed);
        });
        if (items.length > 0) {
          blocks.push({ type: "list", ordered: tag === "ol", items });
        }
        break;
      }

      case "blockquote": {
        const children = parseBlocks($, element.children, baseUrl);
        if (children.length > 0) blocks.push({ type: "quote", children });
        break;
      }

      case "pre": {
        const code = $element.find("code").first();
        const target = code.length > 0 ? code : $element;
        // Highlighters disagree on where the language lives: Prism and
        // highlight.js use a class, Shiki and Rehype use a data attribute.
        const language =
          /(?:language|lang)-([\w+#-]+)/.exec(
            `${target.attr("class") ?? ""} ${$element.attr("class") ?? ""}`,
          )?.[1] ??
          target.attr("data-language") ??
          $element.attr("data-language") ??
          target.attr("data-lang") ??
          $element.attr("data-lang");
        const value = target.text().replace(/\n+$/, "");
        if (value.trim()) {
          blocks.push({ type: "code", value, ...(language ? { language } : {}) });
        }
        break;
      }

      case "figure": {
        const image = $element.find("img[src]").first();
        const src = image.attr("src");
        const caption = squash($element.find("figcaption").first().text()).trim();

        if (src) {
          blocks.push({
            type: "image",
            src: resolve(src, baseUrl),
            ...(image.attr("alt") ? { alt: image.attr("alt")! } : {}),
            ...(caption ? { caption } : {}),
          });
          break;
        }

        // A figure without an image still wraps content — commonly a code
        // block or a table. Unwrap it rather than dropping the subtree.
        blocks.push(...parseBlocks($, element.children, baseUrl));
        break;
      }

      case "img": {
        const src = element.attribs?.["src"];
        if (src) {
          blocks.push({
            type: "image",
            src: resolve(src, baseUrl),
            ...(element.attribs?.["alt"] ? { alt: element.attribs["alt"] } : {}),
          });
        }
        break;
      }

      case "iframe":
      case "video":
      case "embed": {
        const src = element.attribs?.["src"];
        if (src) blocks.push({ type: "embed", src: resolve(src, baseUrl) });
        break;
      }

      case "table": {
        const rows: string[][] = [];
        $element.find("tr").each((_, tr) => {
          const cells = $(tr)
            .find("th, td")
            .map((__, cell) => squash($(cell).text()).trim())
            .get();
          if (cells.length > 0) rows.push(cells);
        });
        if (rows.length > 0) blocks.push({ type: "table", rows });
        break;
      }

      case "hr":
        blocks.push({ type: "divider" });
        break;

      default:
        // Layout wrappers carry no meaning in a CMS, so unwrap and keep going.
        blocks.push(...parseBlocks($, element.children, baseUrl));
    }
  }

  return blocks;
}

export function htmlToRichText(
  html: string,
  baseUrl?: string,
): RichTextDocument {
  const $ = cheerio.load(`<div id="assay-root">${html}</div>`);
  $(CHROME_SELECTORS).remove();
  const root = $("#assay-root").first();
  return { type: "richText", blocks: parseBlocks($, root.contents().get(), baseUrl) };
}

function inlineToMarkdown(nodes: Inline[]): string {
  return nodes
    .map((node) => {
      if (node.type === "link") {
        return `[${inlineToMarkdown(node.children)}](${node.href})`;
      }
      if (node.type === "lineBreak") {
        return "  \n";
      }
      let value = node.value;
      for (const mark of node.marks ?? []) {
        if (mark === "bold") value = `**${value}**`;
        else if (mark === "italic") value = `_${value}_`;
        else if (mark === "code") value = `\`${value}\``;
        else if (mark === "strike") value = `~~${value}~~`;
        else if (mark === "sup") value = `^${value}^`;
        else if (mark === "sub") value = `~${value}~`;
      }
      return value;
    })
    .join("");
}

function blocksToMarkdown(blocks: Block[], depth = 0): string {
  const indent = "  ".repeat(depth);

  return blocks
    .map((block) => {
      switch (block.type) {
        case "paragraph":
          return indent + inlineToMarkdown(block.children);
        case "heading":
          return `${indent}${"#".repeat(block.level)} ${inlineToMarkdown(block.children)}`;
        case "list":
          return block.items
            .map((item, index) => {
              const bullet = block.ordered ? `${index + 1}.` : "-";
              const body = blocksToMarkdown(item, depth + 1).trimStart();
              return `${indent}${bullet} ${body}`;
            })
            .join("\n");
        case "quote":
          return blocksToMarkdown(block.children, depth)
            .split("\n")
            .map((line) => `${indent}> ${line}`)
            .join("\n");
        case "code":
          return `${indent}\`\`\`${block.language ?? ""}\n${block.value}\n${indent}\`\`\``;
        case "image":
          return `${indent}![${block.alt ?? ""}](${block.src})`;
        case "embed":
          return `${indent}<${block.src}>`;
        case "table": {
          const [head, ...body] = block.rows;
          if (!head) return "";
          const divider = head.map(() => "---");
          return [head, divider, ...body]
            .map((row) => `${indent}| ${row.join(" | ")} |`)
            .join("\n");
        }
        case "divider":
          return `${indent}---`;
      }
    })
    .filter(Boolean)
    .join("\n\n");
}

export function richTextToMarkdown(document: RichTextDocument): string {
  return blocksToMarkdown(document.blocks);
}

/** Visible text of an inline run. Link hrefs are not text. */
function inlineToPlain(nodes: Inline[]): string {
  return nodes
    .map((node) => {
      if (node.type === "link") return inlineToPlain(node.children);
      if (node.type === "lineBreak") return "\n";
      return node.value;
    })
    .join("");
}

/** Plain text, for excerpt and search-blob style fields. */
export function richTextToPlain(document: RichTextDocument): string {
  const walk = (blocks: Block[]): string[] =>
    blocks.flatMap((block) => {
      switch (block.type) {
        case "paragraph":
        case "heading":
          return [inlineToPlain(block.children)];
        case "list":
          return block.items.flatMap((item) => walk(item));
        case "quote":
          return walk(block.children);
        case "code":
          return [block.value];
        case "table":
          return block.rows.map((row) => row.join(" "));
        default:
          return [];
      }
    });

  return walk(document.blocks).join("\n\n").trim();
}

/** Image and file references inside a document, for the asset manifest. */
export function richTextAssets(document: RichTextDocument): string[] {
  const found: string[] = [];

  const walk = (blocks: Block[]): void => {
    for (const block of blocks) {
      if (block.type === "image") found.push(block.src);
      else if (block.type === "quote") walk(block.children);
      else if (block.type === "list") for (const item of block.items) walk(item);
    }
  };

  walk(document.blocks);
  return [...new Set(found)];
}
