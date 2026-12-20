import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const capture = fileURLToPath(new URL("../scripts/capture.mjs", import.meta.url));
async function fixture(t, broken = false) {
  const dir = await mkdtemp(join(tmpdir(), "fidelity-readiness-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const server = createServer((request, response) => {
    response.setHeader("Content-Type", "text/html");
    response.end(`<main><h1>Synthetic fixture</h1><button type="button" onclick="this.textContent='Opened'">Open</button>${broken ? '<img src="data:image/png;base64,AAAA" width="40" height="40">' : '<img loading="lazy" src="/deferred.png" width="40" height="40" style="position:fixed;top:20000px">'}</main>`);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); }));
  const storage = join(dir, ".fidelity");
  await mkdir(storage);
  await writeFile(join(storage, "config.json"), JSON.stringify({
    liveBaseUrl: `http://127.0.0.1:${server.address().port}`,
    localBaseUrl: `http://127.0.0.1:${server.address().port}`,
    outputDir: ".", routes: ["/"], viewports: [{ name: "mobile", width: 390, height: 600 }],
    settleMs: 0, readiness: { images: "paintable", timeoutMs: 1000 },
    baselineIntegrity: { minimumNodes: 1 }, behavior: { autoDiscover: true },
  }));
  return { dir, storage };
}
async function run(dir, ...args) {
  const child = spawn(process.execPath, [capture, "--target", "local", "--run", "candidate-001", ...args], { cwd: dir });
  let stdout = "", stderr = "";
  child.stdout.on("data", (data) => { stdout += data; });
  child.stderr.on("data", (data) => { stderr += data; });
  return new Promise((resolve, reject) => {
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, stdout, stderr }));
  });
}

test("capture wires paintable readiness into screenshots, fresh control pages and compact reporting", async (t) => {
  const { dir, storage } = await fixture(t);
  const result = await run(dir);
  assert.equal(result.code, 0, result.stderr + result.stdout);
  assert.equal(result.stdout.trim().split("\n").length, 2);
  assert.match(result.stdout, /mobile: 1 cases, 0 failed/);
  assert.doesNotMatch(result.stdout, /nodes, \d+ controls/);
  const root = join(storage, "runs", "candidate-001", "local");
  const manifest = JSON.parse(await readFile(join(root, "manifest.json"), "utf8"));
  assert(manifest.durationMs > 0);
  assert(manifest.results[0].durationMs > 0);
  const meta = JSON.parse(await readFile(join(root, "home", "mobile", "meta.json"), "utf8"));
  assert.equal(meta.readiness.images, "paintable");
  assert.equal(meta.readiness.deferredImages, 1);
  assert.equal(meta.readiness.timedOut, false);
  const behavior = JSON.parse(await readFile(join(root, "home", "mobile", "behavior.json"), "utf8"));
  assert.equal(behavior.controls.length, 1);
  assert.equal(behavior.controls[0].submissionBlocked, false);
  assert.equal(behavior.controls[0].error, null);
  assert(behavior.controls[0].effect.text);
});

test("verbose capture retains per-case diagnostics", async (t) => {
  const { dir } = await fixture(t);
  const result = await run(dir, "--verbose");
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stdout, /nodes, 1 controls/);
});

test("broken required media produces a failed manifest and exit 1", async (t) => {
  const { dir, storage } = await fixture(t, true);
  const result = await run(dir);
  assert.equal(result.code, 1);
  const manifest = JSON.parse(await readFile(join(storage, "runs", "candidate-001", "local", "manifest.json"), "utf8"));
  assert.equal(manifest.results[0].ok, false);
  assert.equal(manifest.results[0].readiness.failedImages, 1);
  assert.match(result.stderr, /Readiness failed/);
});
