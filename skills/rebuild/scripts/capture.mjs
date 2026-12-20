import { join } from "node:path";
import { chromium } from "playwright";
import {
  artifactDir,
  ensureStorageDir,
  writeStorageFile,
  exists,
  hash,
  blockThirdParty,
  installSafety,
  loadConfig,
  parseArgs,
  routeUrl,
  selectRoutes,
  selectViewports,
  targetDir,
  waitForSettled,
} from "./shared.mjs";

const CONTROL_SELECTOR = [
  "button:not([type='submit']):not([type='reset'])",
  "[role='button']",
  "summary",
  "[role='tab']",
  "input[type='checkbox']",
  "input[type='radio']",
].join(",");

const args = parseArgs();
if (!args.target || !args.run) {
  throw new Error("Usage: capture.mjs [--config <file>] --target live|local --run <id>");
}
if (!['live', 'local'].includes(args.target)) throw new Error("--target must be live or local");
const config = await loadConfig(args.config);
const routes = selectRoutes(config, args);
const viewports = selectViewports(config, args);
const root = targetDir(config, args.run, args.target);
if (await exists(root)) throw new Error(`Immutable run target already exists: ${root}`);
await ensureStorageDir(config, root, { exclusive: true });

const baseUrl = args.target === "live" ? config.liveBaseUrl : config.localBaseUrl;
const browser = await chromium.launch({ headless: true });
const results = [];
const runStarted = performance.now();

for (const viewport of viewports) {
  const viewportStarted = performance.now();
  const firstResult = results.length;
  for (const route of routes) {
    const caseStarted = performance.now();
    const output = artifactDir(config, args.run, args.target, route, viewport.name);
    await ensureStorageDir(config, output);
    const context = await browser.newContext({ viewport });
    const page = await context.newPage();
    await installSafety(page);
    await blockThirdParty(page, config.blockRequests, args.target);
    const consoleErrors = [];
    const pageErrors = [];
    page.on("console", (message) => {
      if (message.type() === "error") consoleErrors.push(message.text());
    });
    page.on("pageerror", (error) => pageErrors.push(error.message));
    const url = routeUrl(baseUrl, route);
    try {
      const response = await page.goto(url, { waitUntil: "networkidle", timeout: 30_000 });
      if (!response?.ok()) throw new Error(`HTTP ${response?.status() ?? "unknown"} for ${url}`);
      const readiness = await waitForSettled(page, config.settleMs, config.readiness);
      const dom = await page.evaluate(harvestDom, config.ignore ?? []);
      const minimumNodes = config.baselineIntegrity?.minimumNodes ?? 5;
      if (dom.length < minimumNodes) throw new Error(`Node-count integrity failure: ${dom.length} < ${minimumNodes}`);

      await writeStorageFile(config, join(output, "page.png"), await page.screenshot({ fullPage: true, animations: "disabled" }));
      const behavior = await captureBehavior({ browser, config, route, viewport, url });
      const meta = {
        target: args.target,
        route,
        viewport,
        url,
        status: response.status(),
        title: await page.title(),
        nodes: dom.length,
        capturedAt: new Date().toISOString(),
        readiness,
        consoleErrors,
        pageErrors,
      };
      await Promise.all([
        writeStorageFile(config, join(output, "dom.json"), JSON.stringify(dom, null, 2)),
        writeStorageFile(config, join(output, "behavior.json"), JSON.stringify(behavior, null, 2)),
        writeStorageFile(config, join(output, "meta.json"), JSON.stringify(meta, null, 2)),
      ]);
      results.push({ route, viewport: viewport.name, ok: true, nodes: dom.length,
        durationMs: Math.round(performance.now() - caseStarted), readiness });
      if (args.verbose) console.log(`${args.target} ${route} ${viewport.name}: ${dom.length} nodes, ${behavior.controls.length} controls`);
    } catch (error) {
      results.push({ route, viewport: viewport.name, ok: false, error: error.message,
        durationMs: Math.round(performance.now() - caseStarted), readiness: error.readiness });
      console.error(`FAIL ${args.target} ${route} ${viewport.name}: ${error.message}`);
    } finally {
      await context.close();
    }
  }
  const cases = results.slice(firstResult);
  console.log(`${args.target} ${viewport.name}: ${cases.length} cases, ${cases.filter((result) => !result.ok).length} failed, ${Math.round(performance.now() - viewportStarted)}ms`);
}

await browser.close();
const durationMs = Math.round(performance.now() - runStarted);
const manifestPath = join(root, "manifest.json");
await writeStorageFile(config, manifestPath, JSON.stringify({ run: args.run, target: args.target, durationMs, results }, null, 2));
console.log(`${results.length} cases in ${durationMs}ms; manifest: ${manifestPath}`);
if (results.some((result) => !result.ok)) process.exitCode = 1;

function harvestDom(ignore) {
  const media = new Set(["img", "svg", "iframe", "video", "canvas", "input", "textarea", "select", "button"]);
  const skipTags = new Set(["script", "style", "noscript", "link", "meta", "template"]);
  const norm = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
  const ignored = (element, tag, text) => ignore.some((rule) => {
    if (rule.type === "selector") {
      try { return element.matches(rule.value) || Boolean(element.closest(rule.value)); } catch { return false; }
    }
    return rule.type === "text" && (!rule.tag || rule.tag === tag) && text === rule.value;
  });
  const directText = (element) => norm([...element.childNodes]
    .filter((node) => node.nodeType === Node.TEXT_NODE || node.nodeName === "BR")
    .map((node) => node.nodeName === "BR" ? "\u000b" : node.textContent)
    .join(""));
  const records = [];
  const walk = (element) => {
    const tag = element.tagName.toLowerCase();
    if (skipTags.has(tag)) return;
    const style = getComputedStyle(element);
    if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) === 0) return;
    const box = element.getBoundingClientRect();
    const text = directText(element);
    if (ignored(element, tag, text)) return;
    if (box.width >= 1 && box.height >= 1 && (text || media.has(tag) || element.hasAttribute("role") || element.hasAttribute("aria-label"))) {
      const record = {
        tag,
        text: text || undefined,
        box: { x: Math.round(box.x), y: Math.round(box.y), w: Math.round(box.width), h: Math.round(box.height) },
        fontSize: parseFloat(style.fontSize) || null,
        fontWeight: style.fontWeight,
        color: style.color,
        backgroundColor: style.backgroundColor,
        textAlign: style.textAlign,
        href: element.getAttribute("href") || undefined,
        src: element.getAttribute("src") || undefined,
        alt: element.getAttribute("alt") || undefined,
        aria: element.getAttribute("aria-label") || undefined,
        role: element.getAttribute("role") || undefined,
        inputType: tag === "input" ? element.getAttribute("type") || "text" : undefined,
      };
      records.push(record);
    }
    for (const child of element.children) walk(child);
  };
  walk(document.body);
  return records;
}

async function captureBehavior({ browser, config, route, viewport, url }) {
  const behaviorConfig = config.behavior ?? {};
  const controls = [];
  const scenarios = [];
  if (behaviorConfig.autoDiscover !== false) {
    const discovery = await freshPage(browser, viewport, url, config);
    const descriptors = await discovery.page.locator(CONTROL_SELECTOR).evaluateAll((elements, denyText) =>
      elements.map((element, index) => {
        const text = (element.getAttribute("aria-label") || element.textContent || element.getAttribute("title") || "").replace(/\s+/g, " ").trim();
        const type = (element.getAttribute("type") || "").toLowerCase();
        const insideForm = Boolean(element.closest("form"));
        const unsafeFormButton = element.tagName === "BUTTON" && insideForm && !type;
        const denied = denyText.some((term) => text.toLowerCase().includes(term.toLowerCase()));
        const style = getComputedStyle(element);
        const box = element.getBoundingClientRect();
        return {
          index,
          tag: element.tagName.toLowerCase(),
          role: element.getAttribute("role") || "",
          type,
          text,
          disabled: Boolean(element.disabled || element.getAttribute("aria-disabled") === "true"),
          visible: style.display !== "none" && style.visibility !== "hidden" && Number(style.opacity) > 0 && box.width > 0 && box.height > 0,
          unsafe: type === "submit" || type === "reset" || unsafeFormButton || denied,
        };
      }), behaviorConfig.denyText ?? []);
    await discovery.context.close();
    const safe = descriptors.filter((item) => item.visible && !item.disabled && !item.unsafe).slice(0, behaviorConfig.maxControlsPerRoute ?? 30);
    for (const descriptor of safe) controls.push(await exerciseControl(browser, viewport, url, config, descriptor));
  }
  for (const scenario of behaviorConfig.scenarios?.[route] ?? []) {
    scenarios.push(await runScenario(browser, viewport, url, config, scenario));
  }
  return { controls, scenarios };
}

async function freshPage(browser, viewport, url, config) {
  const context = await browser.newContext({ viewport });
  const page = await context.newPage();
  await installSafety(page);
  await blockThirdParty(page, config.blockRequests, args.target);
  const errors = [];
  page.on("console", (message) => { if (message.type() === "error") errors.push(`console: ${message.text()}`); });
  page.on("pageerror", (error) => errors.push(`page: ${error.message}`));
  try {
    const response = await page.goto(url, { waitUntil: "networkidle", timeout: 30_000 });
    if (!response?.ok()) throw new Error(`HTTP ${response?.status() ?? "unknown"} for ${url}`);
    await waitForSettled(page, config.settleMs, config.readiness);
    return { context, page, errors };
  } catch (error) {
    await context.close();
    throw error;
  }
}

async function exerciseControl(browser, viewport, url, config, descriptor) {
  const session = await freshPage(browser, viewport, url, config);
  const locator = session.page.locator(CONTROL_SELECTOR).nth(descriptor.index);
  const before = await stateSnapshot(session.page, locator);
  let error = null;
  try {
    await locator.click({ timeout: 5000 });
    await session.page.waitForTimeout(150);
  } catch (cause) {
    error = cause.message;
  }
  const after = await stateSnapshot(session.page, locator).catch(() => ({ detached: true }));
  const submissions = await session.page.evaluate(() => window.__fidelitySubmissionAttempts ?? []);
  await session.context.close();
  return {
    fingerprint: hash([descriptor.tag, descriptor.role, descriptor.type, descriptor.text, descriptor.index].join("|")),
    descriptor,
    effect: diffState(before, after),
    error,
    errors: session.errors,
    submissionBlocked: submissions.length > 0,
  };
}

async function stateSnapshot(page, locator) {
  const state = await locator.evaluate((element) => ({
    expanded: element.getAttribute("aria-expanded"),
    pressed: element.getAttribute("aria-pressed"),
    selected: element.getAttribute("aria-selected"),
    checked: "checked" in element ? element.checked : null,
    text: (element.textContent || "").replace(/\s+/g, " ").trim(),
    hidden: element.hidden,
  }));
  return {
    ...state,
    url: new URL(page.url()).pathname + new URL(page.url()).search + new URL(page.url()).hash,
    visibleTextHash: hash(await page.locator("body").innerText()),
    visibleElements: await page.locator("body *:visible").count(),
  };
}

function diffState(before, after) {
  const changed = {};
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (before[key] !== after[key]) changed[key] = { before: before[key], after: after[key] };
  }
  return changed;
}

async function runScenario(browser, viewport, url, config, scenario) {
  const session = await freshPage(browser, viewport, url, config);
  const failures = [];
  for (const step of scenario.steps ?? []) {
    try {
      const locator = step.selector ? session.page.locator(step.selector).first() : null;
      if (step.action === "click") {
        const unsafeSubmit = await locator.evaluate((element) => {
          const type = (element.getAttribute("type") || "").toLowerCase();
          return type === "submit" || type === "reset" ||
            (element.tagName === "BUTTON" && Boolean(element.closest("form")) && !type);
        });
        if (unsafeSubmit) throw new Error("Refusing to click a form submission control");
        await locator.click();
      }
      else if (step.action === "fill") await locator.fill(step.value ?? "fidelity-check");
      else if (step.action === "check") await locator.check();
      else if (step.action === "select") await locator.selectOption(step.value);
      else if (step.action === "press") await locator.press(step.key);
      else if (step.assert === "visible") await locator.waitFor({ state: "visible" });
      else if (step.assert === "hidden") await locator.waitFor({ state: "hidden" });
      else if (step.assert === "text") {
        const text = await locator.innerText();
        if (!text.includes(step.value)) throw new Error(`Expected text containing ${step.value}, got ${text}`);
      } else if (step.assert === "url") {
        if (!session.page.url().includes(step.value)) throw new Error(`Expected URL containing ${step.value}`);
      } else if (step.assert === "checked") {
        if (!(await locator.isChecked())) throw new Error("Expected checked control");
      } else if (step.assert === "attribute") {
        const value = await locator.getAttribute(step.name);
        if (value !== step.value) throw new Error(`Expected ${step.name}=${step.value}, got ${value}`);
      }
      await session.page.waitForTimeout(100);
    } catch (error) {
      failures.push({ step, error: error.message });
    }
  }
  const submissions = await session.page.evaluate(() => window.__fidelitySubmissionAttempts ?? []);
  await session.context.close();
  return { name: scenario.name, failures, errors: session.errors, submissionBlocked: submissions.length > 0 };
}
