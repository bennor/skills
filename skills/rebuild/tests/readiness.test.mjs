import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { chromium } from "playwright";
import { PNG } from "pngjs";
import { waitForSettled } from "../scripts/shared.mjs";

let browser;
before(async () => { browser = await chromium.launch({ headless: true }); });
after(async () => { await browser?.close(); });
const png = new PNG({ width: 1, height: 1 });
png.data.fill(255);
const imageBytes = PNG.sync.write(png);

async function fixture(t, html) {
  const context = await browser.newContext({ viewport: { width: 800, height: 600 } });
  t.after(() => context.close());
  const page = await context.newPage();
  const requests = [];
  await page.route("https://fixtures.invalid/**", (route) => { requests.push(route); });
  await page.setContent(html, { waitUntil: "domcontentloaded" });
  return { page, requests };
}

const deferred = '<div style="display:none"><img loading="lazy" src="https://fixtures.invalid/hidden.png" width="40" height="40"></div><img loading="lazy" src="https://fixtures.invalid/below.png" width="40" height="40" style="position:absolute;top:20000px">';
const visible = '<img src="https://fixtures.invalid/visible.png" width="40" height="40">';

test("paintable readiness skips hidden/offscreen lazy images without changing loading or scroll", async (t) => {
  const { page } = await fixture(t, deferred);
  const report = await waitForSettled(page, 0, { images: "paintable", timeoutMs: 1000 });
  assert.equal(report.timedOut, false);
  assert.equal(report.requiredImages, 0);
  assert.equal(report.deferredImages, 2);
  assert.equal(report.fontsReady, true);
  assert.deepEqual(await page.evaluate(() => ({ scrollY, loading: [...document.images].map((img) => img.loading) })), { scrollY: 0, loading: ["lazy", "lazy"] });
});

test("clipped lazy images and transparent ancestors do not gate paintable readiness", async (t) => {
  const { page } = await fixture(t, '<div style="overflow:hidden;width:0;height:40px"><img loading="lazy" src="https://fixtures.invalid/clipped.png" width="40" height="40"></div><div style="opacity:0"><img loading="lazy" src="https://fixtures.invalid/transparent.png" width="40" height="40"></div>');
  const report = await waitForSettled(page, 0, { images: "paintable", timeoutMs: 80 });
  assert.equal(report.requiredImages, 0);
  assert.equal(report.deferredImages, 2);
  assert.equal(report.timedOut, false);
});

test("legacy configs keep the all-image capped wait", async (t) => {
  const { page } = await fixture(t, deferred);
  const report = await waitForSettled(page, 0, { timeoutMs: 80 });
  assert.equal(report.images, "all");
  assert.equal(report.requiredImages, 2);
  assert.equal(report.timedOut, true);
});

test("paintable readiness waits for a delayed visible image and decodes it", async (t) => {
  const { page, requests } = await fixture(t, visible);
  await page.waitForFunction(() => document.images.length === 1);
  let finished = false;
  const pending = waitForSettled(page, 0, { images: "paintable", timeoutMs: 2000 }).then((result) => { finished = true; return result; });
  await page.waitForTimeout(40);
  assert.equal(finished, false);
  assert.equal(requests.length, 1);
  await requests[0].fulfill({ contentType: "image/png", body: imageBytes });
  const report = await pending;
  assert.equal(report.requiredImages, 1);
  assert.equal(report.pendingImages, 0);
  assert.equal(report.failedImages, 0);
  assert.equal(report.timedOut, false);
});

test("viewport lazy images remain required", async (t) => {
  const { page } = await fixture(t, visible.replace("<img ", '<img loading="lazy" '));
  await assert.rejects(waitForSettled(page, 0, { images: "paintable", timeoutMs: 80 }), /Readiness failed.*pendingImages=1/);
});

test("decode errors fail even after image loading succeeds", async (t) => {
  const { page } = await fixture(t, `<img src="data:image/png;base64,${imageBytes.toString("base64")}" width="40" height="40">`);
  await page.evaluate(() => { document.images[0].decode = async () => { throw new Error("Synthetic decode failure"); }; });
  await assert.rejects(waitForSettled(page, 0, { images: "paintable", timeoutMs: 1000 }), /Readiness failed.*failedImages=1/);
});

test("eager offscreen images still gate full-page readiness", async (t) => {
  const { page } = await fixture(t, visible.replace('<img ', '<img style="position:absolute;top:20000px" '));
  await assert.rejects(waitForSettled(page, 0, { images: "paintable", timeoutMs: 80 }), /Readiness failed.*pendingImages=1/);
});

test("visible broken images fail rather than becoming a faster successful capture", async (t) => {
  const { page } = await fixture(t, '<img src="data:image/png;base64,AAAA" width="40" height="40">');
  await assert.rejects(waitForSettled(page, 0, { images: "paintable", timeoutMs: 1000 }), /Readiness failed.*failedImages=1/);
});

test("paintable readiness still waits for fonts and fails on timeout", async (t) => {
  const { page } = await fixture(t, "<p>Synthetic fixture</p>");
  await page.evaluate(() => Object.defineProperty(document.fonts, "ready", { value: new Promise(() => {}) }));
  await assert.rejects(waitForSettled(page, 0, { images: "paintable", timeoutMs: 80 }), /Readiness failed.*fontsReady=false/);
});

test("invalid readiness settings fail before browser work", async () => {
  for (const settings of [{ images: "unknown" }, { timeoutMs: -1 }, { timeoutMs: Infinity }]) {
    await assert.rejects(waitForSettled(null, 0, settings), /Invalid readiness/);
  }
});
