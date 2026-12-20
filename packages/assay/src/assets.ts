/**
 * Asset collection. Images and files stay as references with a stable id;
 * assay records what needs uploading rather than uploading it, because the
 * target CMS owns asset storage and its own dedup rules.
 */

import { createHash } from "node:crypto";
import { slugify } from "./url.ts";
import type { RichTextDocument } from "./richtext.ts";
import type { AssetManifest, AssetRef, Entry } from "./types.ts";

export function filenameFor(url: string): string {
  try {
    const { pathname } = new URL(url);
    const last = pathname.split("/").filter(Boolean).at(-1);
    return last ? decodeURIComponent(last) : "asset";
  } catch {
    return "asset";
  }
}

/** Stable, collision-resistant id derived from the source URL. */
function assetId(url: string): string {
  const name = filenameFor(url);
  const dot = name.lastIndexOf(".");
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const extension = dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
  const hash = createHash("sha1").update(url).digest("hex").slice(0, 8);
  const base = slugify(stem) || "asset";
  return extension ? `${base}-${hash}.${extension}` : `${base}-${hash}`;
}

function isRichText(value: unknown): value is RichTextDocument {
  return (
    value !== null &&
    typeof value === "object" &&
    (value as { type?: unknown }).type === "richText" &&
    Array.isArray((value as { blocks?: unknown }).blocks)
  );
}

function isAssetValue(value: unknown): value is { src: string; alt?: string } {
  return (
    value !== null &&
    typeof value === "object" &&
    typeof (value as { src?: unknown }).src === "string"
  );
}

/**
 * Walk every entry, register assets, and annotate each reference in place with
 * its `assetId` so an importer can wire entries to uploaded assets.
 */
export function collectAssets(site: string, entries: Entry[]): AssetManifest {
  const assets = new Map<string, AssetRef>();

  const register = (src: string, alt: string | undefined, entryId: string) => {
    const id = assetId(src);
    const existing = assets.get(id);

    if (existing) {
      if (!existing.referencedBy.includes(entryId)) {
        existing.referencedBy.push(entryId);
      }
      if (!existing.alt && alt) existing.alt = alt;
      return id;
    }

    assets.set(id, {
      id,
      sourceUrl: src,
      filename: filenameFor(src),
      ...(alt ? { alt } : {}),
      referencedBy: [entryId],
    });
    return id;
  };

  const visit = (value: unknown, entryId: string): void => {
    if (Array.isArray(value)) {
      for (const item of value) visit(item, entryId);
      return;
    }

    if (isRichText(value)) {
      const walkBlocks = (blocks: RichTextDocument["blocks"]): void => {
        for (const block of blocks) {
          if (block.type === "image") {
            // Annotate the block so importers do not have to re-derive ids.
            (block as { assetId?: string }).assetId = register(
              block.src,
              block.alt,
              entryId,
            );
          } else if (block.type === "quote") {
            walkBlocks(block.children);
          } else if (block.type === "list") {
            for (const item of block.items) walkBlocks(item);
          }
        }
      };
      walkBlocks(value.blocks);
      return;
    }

    if (isAssetValue(value)) {
      (value as { assetId?: string }).assetId = register(
        value.src,
        value.alt,
        entryId,
      );
      return;
    }

    if (value !== null && typeof value === "object") {
      for (const nested of Object.values(value)) visit(nested, entryId);
    }
  };

  for (const entry of entries) {
    for (const value of Object.values(entry.fields)) visit(value, entry.id);
  }

  return {
    site,
    assets: [...assets.values()].sort((a, b) => a.id.localeCompare(b.id)),
  };
}
