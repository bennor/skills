/** Public API. The CLI is a thin wrapper over exactly these functions. */

export { Fetcher, FetchError, isHtml, type FetcherOptions } from "./http.ts";
export {
  normaliseUrl,
  isAssetUrl,
  sameOrigin,
  pathSegments,
  slugFromUrl,
  slugify,
} from "./url.ts";
export { discover, parseRobots, type DiscoverOptions } from "./discover.ts";
export {
  fingerprint,
  jsonLdTypes,
  similarity,
  cohesion,
  crossSimilarity,
} from "./fingerprint.ts";
export {
  clusterSite,
  inferPathShapes,
  type ClusterOptions,
} from "./cluster.ts";
export {
  cssSelector,
  mainSelector,
  CHROME_SELECTORS,
} from "./selector.ts";
export {
  outlinePage,
  type PageOutline,
  type FieldCandidate,
  type OutlineOptions,
} from "./outline.ts";
export {
  htmlToRichText,
  richTextToMarkdown,
  richTextToPlain,
  richTextAssets,
  type RichTextDocument,
  type Block,
  type Inline,
  type Mark,
} from "./richtext.ts";
export {
  FIELD_TYPES,
  fieldSchema,
  contentTypeSchema,
  contentModelSchema,
  lintModel,
  parseModel,
  type Field,
  type FieldType,
  type ContentType,
  type ContentModel,
  type ModelIssue,
} from "./model.ts";
export {
  recipeSchema,
  sourceSchema,
  transformSchema,
  fieldRecipeSchema,
  applyRecipe,
  matchesRecipe,
  dotPath,
  patternToRegex,
  type Recipe,
  type Source,
  type Transform,
  type FieldRecipe,
} from "./recipe.ts";
export { collectAssets } from "./assets.ts";
export {
  validate,
  type ValidationReport,
  type ValidationIssue,
  type TypeCoverage,
  type FieldCoverage,
} from "./validate.ts";
export {
  writeBundle,
  writeJson,
  renderReport,
  type Bundle,
} from "./emit.ts";
export type {
  Inventory,
  InventoryEntry,
  Clustering,
  Cluster,
  Fingerprint,
  PageSnapshot,
  Entry,
  AssetRef,
  AssetManifest,
} from "./types.ts";
