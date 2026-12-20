import { readFile } from "node:fs/promises";
import { join } from "node:path";
import pixelmatch from "pixelmatch";
import { pathSegment } from "./storage.mjs";
import { PNG } from "pngjs";
import {
  artifactDir,
  ensureStorageDir,
  assertStoragePath,
  writeStorageFile,
  exists,
  loadConfig,
  normText,
  parseArgs,
  readJson,
  selectRoutes,
  selectViewports,
} from "./shared.mjs";

const args = parseArgs();
if (!args["live-run"] || !args["local-run"]) {
  throw new Error("Usage: compare.mjs [--config <file>] --live-run <id> --local-run <id> [--profile structural|refinement|final]");
}
const config = await loadConfig(args.config);
const routes = selectRoutes(config, args);
const viewports = selectViewports(config, args);
const profileName = args.profile || "structural";
pathSegment(profileName, "profile");
pathSegment(args["live-run"], "live run ID");
pathSegment(args["local-run"], "local run ID");
const profile = config.profiles?.[profileName];
if (!profile) throw new Error(`Unknown profile: ${profileName}`);
const reportDir = join(config.outputDir, "reports", `${args["live-run"]}__${args["local-run"]}`);
await ensureStorageDir(config, reportDir);

const results = [];
for (const viewport of viewports) {
  for (const route of routes) {
    results.push(await compareRoute(route, viewport));
  }
}

const totals = results.reduce((total, result) => {
  for (const key of ["integrity", "dom", "pixel", "behavior", "errors", "total"]) total[key] += result.counts[key];
  return total;
}, { integrity: 0, dom: 0, pixel: 0, behavior: 0, errors: 0, total: 0 });

const report = {
  generatedAt: new Date().toISOString(),
  liveRun: args["live-run"],
  localRun: args["local-run"],
  profile: profileName,
  thresholds: profile,
  totals,
  routes: results.sort((a, b) => b.counts.total - a.counts.total),
};

if (args.previous) {
  const previous = await readJson(args.previous);
  report.previousTotal = previous.totals?.total ?? null;
  report.regression = report.previousTotal != null && totals.total > report.previousTotal;
}

const jsonPath = join(reportDir, `${profileName}.json`);
const markdownPath = join(reportDir, `${profileName}.md`);
await writeStorageFile(config, jsonPath, JSON.stringify(report, null, 2));
await writeStorageFile(config, markdownPath, renderMarkdown(report));
console.log(renderConsole(report));
if (totals.total > 0 || report.regression) process.exitCode = 1;

async function compareRoute(route, viewport) {
  const liveDir = artifactDir(config, args["live-run"], "live", route, viewport.name);
  const localDir = artifactDir(config, args["local-run"], "local", route, viewport.name);
  const defects = [];
  for (const directory of [liveDir, localDir]) {
    for (const file of ["dom.json", "behavior.json", "meta.json", "page.png"]) {
      await assertStoragePath(config, join(directory, file));
      if (!(await exists(join(directory, file)))) defects.push({ type: "capture_invalid", message: `Missing ${join(directory, file)}` });
    }
  }
  if (defects.length) return finalize(route, viewport, defects, null);

  const [liveMeta, localMeta, liveDom, localDom, liveBehavior, localBehavior] = await Promise.all([
    readJson(join(liveDir, "meta.json")),
    readJson(join(localDir, "meta.json")),
    readJson(join(liveDir, "dom.json")),
    readJson(join(localDir, "dom.json")),
    readJson(join(liveDir, "behavior.json")),
    readJson(join(localDir, "behavior.json")),
  ]);
  if (liveMeta.status < 200 || liveMeta.status >= 300) defects.push({ type: "capture_invalid", message: `Live HTTP ${liveMeta.status}` });
  if (localMeta.status < 200 || localMeta.status >= 300) defects.push({ type: "capture_invalid", message: `Local HTTP ${localMeta.status}` });
  const readinessPolicy = (meta) => JSON.stringify([meta.readiness?.images ?? "all", meta.readiness?.timeoutMs ?? 8000]);
  if (readinessPolicy(liveMeta) !== readinessPolicy(localMeta)) {
    defects.push({ type: "capture_invalid", message: "Readiness policy mismatch; use separately verified captures with matching policies" });
  }
  const ratio = localDom.length / Math.max(liveDom.length, 1);
  const minRatio = config.baselineIntegrity?.minimumNodeRatio ?? 0.5;
  const maxRatio = config.baselineIntegrity?.maximumNodeRatio ?? 2;
  if (ratio < minRatio || ratio > maxRatio) defects.push({ type: "capture_invalid", message: `Node ratio ${ratio.toFixed(2)} outside ${minRatio}-${maxRatio}` });

  defects.push(...compareDom(liveDom, localDom));
  const pixel = await comparePixels(join(liveDir, "page.png"), join(localDir, "page.png"), join(reportDir, `${safe(route)}-${viewport.name}-diff.png`));
  if (pixel.percent > profile.pixelPercent) defects.push({ type: "pixel", ...pixel });
  defects.push(...compareBehavior(liveBehavior, localBehavior));
  for (const [target, meta] of [["live", liveMeta], ["local", localMeta]]) {
    for (const error of [...(meta.consoleErrors ?? []), ...(meta.pageErrors ?? [])]) defects.push({ type: "runtime_error", target, error });
  }
  return finalize(route, viewport, defects, pixel);
}

function compareDom(live, local) {
  const defects = [];
  const liveLeaves = live.filter((node) => !isTransparentNode(node));
  const localLeaves = local.filter((node) => !isTransparentNode(node));
  for (const pair of align(liveLeaves, localLeaves)) {
    if (pair.live == null) defects.push({ type: "extra", local: localLeaves[pair.local] });
    else if (pair.local == null) defects.push({ type: "missing", live: liveLeaves[pair.live] });
    else {
      const left = liveLeaves[pair.live];
      const right = localLeaves[pair.local];
      const dx = left.box.x - right.box.x;
      const dy = left.box.y - right.box.y;
      if (Math.abs(dx) > profile.positionPx || Math.abs(dy) > profile.positionPx) defects.push({ type: "moved", key: nodeKey(left), dx, dy, live: left.box, local: right.box });
      const widthPercent = Math.abs(left.box.w - right.box.w) / Math.max(left.box.w, 1) * 100;
      const heightPercent = Math.abs(left.box.h - right.box.h) / Math.max(left.box.h, 1) * 100;
      if (widthPercent > profile.sizePercent || heightPercent > profile.sizePercent) defects.push({ type: "resized", key: nodeKey(left), widthPercent, heightPercent, live: left.box, local: right.box });
      if (Math.abs((left.fontSize ?? 0) - (right.fontSize ?? 0)) > profile.fontPx) defects.push({ type: "restyled", key: nodeKey(left), field: "fontSize", live: left.fontSize, local: right.fontSize });
      if (normalHref(left.href) !== normalHref(right.href)) defects.push({ type: "rehrefed", key: nodeKey(left), field: "href", live: left.href, local: right.href });
      if (normalAsset(left.src) !== normalAsset(right.src)) defects.push({ type: "rehrefed", key: nodeKey(left), field: "src", live: left.src, local: right.src });
    }
  }
  return defects;
}

function align(live, local) {
  const m = live.length;
  const n = local.length;
  const table = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));
  for (let i = m - 1; i >= 0; i -= 1) {
    for (let j = n - 1; j >= 0; j -= 1) {
      table[i][j] = canMatch(live[i], local[j]) ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
    }
  }
  const pairs = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (canMatch(live[i], local[j])) { pairs.push({ live: i++, local: j++ }); }
    else if (table[i + 1][j] >= table[i][j + 1]) { pairs.push({ live: i++, local: null }); }
    else { pairs.push({ live: null, local: j++ }); }
  }
  while (i < m) pairs.push({ live: i++, local: null });
  while (j < n) pairs.push({ live: null, local: j++ });
  return pairs;
}

function canMatch(left, right) {
  const pair = new Set([left.tag, right.tag]);
  const compatibleTags = left.tag === right.tag ||
    (pair.size === 2 && [left.tag, right.tag].every((tag) => ["a", "button", "span"].includes(tag))) ||
    (pair.size === 2 && [left.tag, right.tag].every((tag) => ["p", "div"].includes(tag)));
  if (!compatibleTags) return false;
  const leftText = normText(left.text);
  const rightText = normText(right.text);
  if (leftText || rightText) return Boolean(leftText && rightText && (leftText === rightText || leftText.startsWith(rightText) || rightText.startsWith(leftText)));
  return normText(left.alt || left.aria || left.inputType || left.role) === normText(right.alt || right.aria || right.inputType || right.role);
}

function isTransparentNode(node) {
  if (!node) return false;
  if (["nav", "main"].includes(node.tag) && !node.text) return true;
  if (node.tag === "a" && !node.text && !node.alt) return true;
  if (node.tag === "svg") return true;
  if (node.tag === "button" && !node.text) return true;
  if (node.tag === "sup" && /^[®©™]$/.test(node.text ?? "")) return true;
  return false;
}

function nodeKey(node) {
  return `${node.tag}|${normText(node.text || node.alt || node.aria || node.inputType || node.role).slice(0, 80)}`;
}

async function comparePixels(livePath, localPath, diffPath) {
  const [live, local] = await Promise.all([
    readFile(livePath).then((buffer) => PNG.sync.read(buffer)),
    readFile(localPath).then((buffer) => PNG.sync.read(buffer)),
  ]);
  const width = Math.max(live.width, local.width);
  const height = Math.max(live.height, local.height);
  const left = padPng(live, width, height);
  const right = padPng(local, width, height);
  const diff = new PNG({ width, height });
  const pixels = pixelmatch(left.data, right.data, diff.data, width, height, { threshold: 0.1 });
  await writeStorageFile(config, diffPath, PNG.sync.write(diff));
  return { pixels, percent: pixels / (width * height) * 100, live: { width: live.width, height: live.height }, local: { width: local.width, height: local.height } };
}

function padPng(source, width, height) {
  if (source.width === width && source.height === height) return source;
  const target = new PNG({ width, height, fill: true });
  PNG.bitblt(source, target, 0, 0, source.width, source.height, 0, 0);
  return target;
}

function compareBehavior(live, local) {
  const defects = [];
  const liveControls = new Map((live.controls ?? []).map((control) => [control.fingerprint, control]));
  const localControls = new Map((local.controls ?? []).map((control) => [control.fingerprint, control]));
  for (const [fingerprint, control] of liveControls) {
    const candidate = localControls.get(fingerprint);
    if (!candidate) defects.push({ type: "behavior_missing", fingerprint, descriptor: control.descriptor });
    else {
      const left = effectShape(control.effect);
      const right = effectShape(candidate.effect);
      if (JSON.stringify(left) !== JSON.stringify(right)) defects.push({ type: "behavior_changed", fingerprint, live: left, local: right });
      for (const error of candidate.errors ?? []) defects.push({ type: "behavior_error", fingerprint, error });
      if (candidate.error) defects.push({ type: "behavior_error", fingerprint, error: candidate.error });
    }
  }
  for (const [fingerprint, control] of localControls) if (!liveControls.has(fingerprint)) defects.push({ type: "behavior_extra", fingerprint, descriptor: control.descriptor });
  const liveScenarios = new Map((live.scenarios ?? []).map((scenario) => [scenario.name, scenario]));
  for (const scenario of local.scenarios ?? []) {
    const baseline = liveScenarios.get(scenario.name);
    if (!baseline || scenario.failures.length !== baseline.failures.length || scenario.failures.length > 0) defects.push({ type: "scenario_failed", name: scenario.name, failures: scenario.failures });
  }
  return defects;
}

function effectShape(effect = {}) {
  return Object.fromEntries(Object.entries(effect).map(([key, value]) => [key, key === "visibleTextHash" ? true : value]));
}

function normalHref(value) {
  if (!value) return "";
  try { const url = new URL(value, "https://fidelity.invalid"); return `${url.pathname.replace(/\/$/, "")}${url.search}${url.hash}`; } catch { return value; }
}

function normalAsset(value) {
  if (!value) return "";
  let source = value;
  if (source.includes("/_next/image?url=")) {
    const encoded = source.split("url=")[1]?.split("&")[0];
    if (encoded) source = decodeURIComponent(encoded);
  }
  return (source.split("/").pop()?.split("?")[0] ?? "")
    .replace(/-[a-f0-9]{8,}(\.[a-z0-9]+)$/i, "$1")
    .replace(/-\d+x\d+(\.[a-z0-9]+)$/i, "$1")
    .toLowerCase();
}

function finalize(route, viewport, defects, pixel) {
  const counts = { integrity: 0, dom: 0, pixel: 0, behavior: 0, errors: 0, total: defects.length };
  for (const defect of defects) {
    if (defect.type === "capture_invalid") counts.integrity += 1;
    else if (defect.type === "pixel") counts.pixel += 1;
    else if (defect.type.includes("behavior") || defect.type === "scenario_failed") counts.behavior += 1;
    else if (defect.type === "runtime_error") counts.errors += 1;
    else counts.dom += 1;
  }
  return { route, viewport: viewport.name, counts, pixel, defects };
}

function safe(route) { return route === "/" ? "home" : route.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, ""); }

function renderConsole(report) {
  const lines = [`Profile: ${report.profile}`, "route | viewport | integrity | dom | pixel | behavior | errors | total"];
  for (const result of report.routes) lines.push(`${result.route} | ${result.viewport} | ${result.counts.integrity} | ${result.counts.dom} | ${result.counts.pixel} | ${result.counts.behavior} | ${result.counts.errors} | ${result.counts.total}`);
  lines.push(`TOTAL | | ${report.totals.integrity} | ${report.totals.dom} | ${report.totals.pixel} | ${report.totals.behavior} | ${report.totals.errors} | ${report.totals.total}`);
  if (report.regression) lines.push(`REGRESSION: ${report.previousTotal} -> ${report.totals.total}`);
  return lines.join("\n");
}

function renderMarkdown(report) {
  const lines = ["# Fidelity Report", "", `Profile: **${report.profile}**`, "", "| Route | Viewport | Integrity | DOM | Pixel | Behavior | Errors | Total |", "| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |"];
  for (const result of report.routes) lines.push(`| ${result.route} | ${result.viewport} | ${result.counts.integrity} | ${result.counts.dom} | ${result.counts.pixel} | ${result.counts.behavior} | ${result.counts.errors} | ${result.counts.total} |`);
  lines.push(`| **Total** | | **${report.totals.integrity}** | **${report.totals.dom}** | **${report.totals.pixel}** | **${report.totals.behavior}** | **${report.totals.errors}** | **${report.totals.total}** |`, "", "## Defects", "");
  for (const result of report.routes.filter((item) => item.counts.total > 0)) {
    lines.push(`### ${result.route} (${result.viewport})`, "", "```json", JSON.stringify(result.defects, null, 2), "```", "");
  }
  return lines.join("\n");
}
