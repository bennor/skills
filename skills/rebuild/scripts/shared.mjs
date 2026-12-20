import { createHash } from "node:crypto";
import { mkdir, readFile, stat } from "node:fs/promises";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { containedPath, pathSegment } from "./storage.mjs";
export { loadConfig, assertStoragePath, ensureStorageDir, writeStorageFile } from "./storage.mjs";

export const skillRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export function parseArgs(argv = process.argv.slice(2)) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith("--")) continue;
    const key = arg.slice(2);
    const next = argv[i + 1];
    if (!next || next.startsWith("--")) args[key] = true;
    else {
      args[key] = next;
      i += 1;
    }
  }
  return args;
}

export const slugify = (route) =>
  route === "/"
    ? "home"
    : route.replace(/[?#].*$/, "").replaceAll("/", "_").replace(/^_+|_+$/g, "") || "home";

export const targetDir = (config, run, target) =>
  containedPath(config.__storageRoot, join(config.outputDir, "runs", pathSegment(run, "run ID"), pathSegment(target, "target")));

export const artifactDir = (config, run, target, route, viewport) =>
  containedPath(config.__storageRoot, join(targetDir(config, run, target), pathSegment(slugify(route), "route slug"), pathSegment(viewport, "viewport name")));

export async function exists(path) {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

export async function ensureDir(path) {
  await mkdir(path, { recursive: true });
}

export function hash(value) {
  return createHash("sha256").update(String(value)).digest("hex").slice(0, 16);
}

export function normText(value) {
  return String(value ?? "")
    .replace(/\u00a0/g, " ")
    .replace(/[’‘`]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[®©™]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

export function routeUrl(base, route) {
  return new URL(route, base.endsWith("/") ? base : `${base}/`).toString();
}

export { waitForSettled } from "./readiness.mjs";

export async function installSafety(page) {
  await page.addInitScript(() => {
    window.__fidelitySubmissionAttempts = [];
    document.addEventListener(
      "submit",
      (event) => {
        event.preventDefault();
        event.stopImmediatePropagation();
        window.__fidelitySubmissionAttempts.push({ type: "event", at: Date.now() });
      },
      true,
    );
    const block = function () {
      window.__fidelitySubmissionAttempts.push({ type: "method", at: Date.now() });
    };
    HTMLFormElement.prototype.submit = block;
    HTMLFormElement.prototype.requestSubmit = block;
  });
  page.on("dialog", (dialog) => dialog.dismiss().catch(() => {}));
}

export function selectRoutes(config, args) {
  if (!args.routes) return config.routes;
  const selected = new Set(String(args.routes).split(","));
  return config.routes.filter((route) => selected.has(route) || selected.has(slugify(route)));
}

export function selectViewports(config, args) {
  if (!args.viewports) return config.viewports;
  const selected = new Set(String(args.viewports).split(","));
  return config.viewports.filter((viewport) => selected.has(viewport.name));
}

export async function readJson(path) {
  return JSON.parse(await readFile(path, "utf8"));
}

export function resolveFromConfig(config, path) {
  return isAbsolute(path) ? path : resolve(config.__dir, path);
}

/**
 * Aborts requests whose URL contains any configured substring. Used for documented
 * third-party exclusions (for example consent overlays) so they never reach the baseline.
 * `config.blockRequests` is an array of substrings and applies to the live target only
 * unless an entry is written as `{ "match": "...", "targets": ["live", "local"] }`.
 */
export async function blockThirdParty(page, rules = [], target = "live") {
  const active = rules
    .map((rule) => (typeof rule === "string" ? { match: rule, targets: ["live"] } : rule))
    .filter((rule) => (rule.targets ?? ["live"]).includes(target));
  if (!active.length) return;
  await page.route("**/*", (route) => {
    const url = route.request().url();
    return active.some((rule) => url.includes(rule.match)) ? route.abort() : route.continue();
  });
}
