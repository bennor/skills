import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { PNG } from "pngjs";

const root = new URL("../", import.meta.url);
const template = JSON.parse(await readFile(new URL("references/fidelity.config.example.json", root), "utf8"));
const cli = (dir, script, ...args) => spawnSync(process.execPath,
  [fileURLToPath(new URL(`scripts/${script}.mjs`, root)), ...args], { cwd: dir, encoding: "utf8" });
async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), "fidelity-cli-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const storage = join(dir, ".fidelity");
  await mkdir(storage);
  await writeFile(join(storage, "config.json"), JSON.stringify({ ...template, routes: ["/"], viewports: [{ name: "desktop", width: 1440, height: 900 }] }));
  return { dir, storage };
}

// All evidence here is synthetic and temporary. No browser, server or live capture.
async function seed(storage) {
  const png = new PNG({ width: 1, height: 1 });
  png.data.fill(255);
  const dom = [{ tag: "p", text: "Synthetic fixture", box: { x: 0, y: 0, w: 1, h: 1 } }];
  for (const [run, target] of [["baseline-001", "live"], ["candidate-001", "local"]]) {
    const directory = join(storage, "runs", run, target, "home", "desktop");
    await mkdir(directory, { recursive: true });
    for (const [name, value] of Object.entries({ "dom.json": dom, "behavior.json": { controls: [], scenarios: [] }, "meta.json": { status: 200 } })) {
      await writeFile(join(directory, name), JSON.stringify(value));
    }
    await writeFile(join(directory, "page.png"), PNG.sync.write(png));
  }
}
const compareArgs = ["--live-run", "baseline-001", "--local-run", "candidate-001", "--profile", "final"];

test("comparison CLI defaults to dotfolder config and writes reports/diffs into the same tree", async (t) => {
  const { dir, storage } = await fixture(t);
  await seed(storage);
  const result = cli(dir, "compare", ...compareArgs);
  assert.equal(result.status, 0, result.stderr + result.stdout);
  const reportDir = join(storage, "reports", "baseline-001__candidate-001");
  const report = JSON.parse(await readFile(join(reportDir, "final.json"), "utf8"));
  assert.equal(report.totals.total, 0);
  assert.equal(report.routes.length, 1);
  await readFile(join(reportDir, "final.md"));
  await readFile(join(reportDir, "home-desktop-diff.png"));
  await assert.rejects(readFile(join(dir, "fidelity.config.json")), { code: "ENOENT" });
});

test("comparison rejects mixed readiness policies without hiding pixel results", async (t) => {
  const { dir, storage } = await fixture(t);
  await seed(storage);
  const metaPath = join(storage, "runs", "candidate-001", "local", "home", "desktop", "meta.json");
  await writeFile(metaPath, JSON.stringify({ status: 200, readiness: { images: "paintable", timeoutMs: 8000 } }));
  const result = cli(dir, "compare", ...compareArgs);
  assert.equal(result.status, 1);
  const report = JSON.parse(await readFile(join(storage, "reports", "baseline-001__candidate-001", "final.json"), "utf8"));
  assert.equal(report.totals.integrity, 1);
  assert.equal(report.totals.pixel, 0);
  assert.match(JSON.stringify(report), /Readiness policy mismatch/);
});

test("explicit legacy config remains usable by the comparison CLI", async (t) => {
  const { dir, storage } = await fixture(t);
  await seed(storage);
  const config = JSON.parse(await readFile(join(storage, "config.json"), "utf8"));
  await writeFile(join(dir, "fidelity.config.json"), JSON.stringify({ ...config, outputDir: ".fidelity" }));
  const result = cli(dir, "compare", "--config", "fidelity.config.json", ...compareArgs);
  assert.equal(result.status, 0, result.stderr + result.stdout);
  await readFile(join(storage, "reports", "baseline-001__candidate-001", "final.json"));
});

test("comparison CLI refuses a symlinked report file without modifying its target", async (t) => {
  const { dir, storage } = await fixture(t);
  await seed(storage);
  const reports = join(storage, "reports", "baseline-001__candidate-001");
  await mkdir(reports, { recursive: true });
  const sentinel = join(dir, "sentinel.json");
  await writeFile(sentinel, "original evidence");
  await symlink(sentinel, join(reports, "final.json"));
  const result = cli(dir, "compare", ...compareArgs);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Symlink forbidden/);
  assert.equal(await readFile(sentinel, "utf8"), "original evidence");
});

test("capture and comparison CLIs reject traversal before browser launch or report creation", async (t) => {
  const { dir, storage } = await fixture(t);
  const capture = cli(dir, "capture", "--target", "local", "--run", "../../outside");
  assert.equal(capture.status, 1);
  assert.match(capture.stderr, /Invalid run ID/);
  const compare = cli(dir, "compare", "--live-run", "baseline-001", "--local-run", "../../outside");
  assert.equal(compare.status, 1);
  assert.match(compare.stderr, /Invalid local run ID/);
  await assert.rejects(readFile(join(storage, "runs")), { code: "ENOENT" });
  await assert.rejects(readFile(join(storage, "reports")), { code: "ENOENT" });
});
