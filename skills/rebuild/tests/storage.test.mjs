import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { link, mkdtemp, mkdir, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { artifactDir, loadConfig, targetDir } from "../scripts/shared.mjs";
import { assertStoragePath, ensureStorageDir, writeStorageFile } from "../scripts/storage.mjs";

const skillRoot = new URL("../", import.meta.url);
const template = JSON.parse(await readFile(new URL("references/fidelity.config.example.json", skillRoot), "utf8"));
async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), "fidelity-storage-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const root = join(dir, ".fidelity");
  await mkdir(root);
  const path = join(root, "config.json");
  const config = async (overrides = {}, destination = path) => {
    await mkdir(dirname(destination), { recursive: true });
    await writeFile(destination, JSON.stringify({ ...template, ...overrides }));
    return loadConfig(destination);
  };
  return { dir, root, path, config };
}

test("default loader uses .fidelity/config.json with no doubled dotfolder", async (t) => {
  const { dir, root, config } = await fixture(t);
  assert.equal((await config()).outputDir, root);
  // Test the real default in a child process without changing the test runner cwd.
  const moduleUrl = new URL("scripts/shared.mjs", skillRoot).href;
  const result = spawnSync(process.execPath, ["--input-type=module", "-e",
    `import { loadConfig } from ${JSON.stringify(moduleUrl)}; console.log((await loadConfig()).outputDir);`],
  { cwd: dir, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(await realpath(result.stdout.trim()), await realpath(root));
});

test("explicit legacy root config preserves relative .fidelity output and omitted default", async (t) => {
  const { dir, root, config } = await fixture(t);
  for (const outputDir of [".fidelity", undefined]) {
    const loaded = await config({ outputDir }, join(dir, "fidelity.config.json"));
    assert.equal(loaded.outputDir, root);
  }
});

test("nested configs retain the outer designated tree and cannot choose a new root", async (t) => {
  const { root, config } = await fixture(t);
  const nested = join(root, "recipes", "nested", "config.json");
  assert.equal((await config({ outputDir: undefined }, nested)).outputDir, root);
  assert.equal((await config({ outputDir: "../.." }, nested)).outputDir, root);
  const nestedDotfolder = join(root, "recipes", ".fidelity", "config.json");
  assert.equal((await config({ outputDir: undefined }, nestedDotfolder)).outputDir, root);
  await assert.rejects(config({ outputDir: "../../.." }, nested), /must stay inside designated/);
});

test("outputDir rejects relative, absolute and sibling-prefix escapes for both layouts", async (t) => {
  const { dir, root, path, config } = await fixture(t);
  for (const destination of [path, join(dir, "fidelity.config.json")]) {
    for (const outputDir of ["../outside", join(dir, "outside"), `${root}-other`]) {
      await assert.rejects(config({ outputDir }, destination), /must stay inside designated/);
    }
  }
  await assert.rejects(config({}, join(dir, "recipes/config.json")), /Config must be inside/);
});

test("run, route and viewport path components cannot traverse", async (t) => {
  const { config } = await fixture(t);
  const loaded = await config();
  for (const value of ["..", "../../outside", "/tmp/outside", "foo/bar", "foo\\bar", ""]) {
    assert.throws(() => targetDir(loaded, value, "live"), /Invalid/);
    assert.throws(() => artifactDir(loaded, "candidate-001", "local", "/", value), /Invalid/);
  }
  assert.throws(() => artifactDir(loaded, "candidate-001", "local", "/../", "desktop"), /Invalid/);
});

test("symlinked storage root, including dangling root, fails closed", async (t) => {
  const { dir, root } = await fixture(t);
  const legacy = join(dir, "fidelity.config.json");
  await writeFile(legacy, JSON.stringify({ ...template, outputDir: ".fidelity" }));
  await rm(root, { recursive: true });
  for (const target of [dir, join(dir, "missing")]) {
    await symlink(target, root);
    await assert.rejects(loadConfig(legacy), /Symlink forbidden/);
    await rm(root);
  }
});

test("config and nested output symlinks fail closed, even links within the tree", async (t) => {
  const { dir, root, path, config } = await fixture(t);
  await config();
  const alias = join(root, "alias.json");
  await symlink(path, alias);
  await assert.rejects(loadConfig(alias), /Symlink forbidden/);
  const legacy = join(dir, "fidelity.config.json");
  await symlink(path, legacy);
  await assert.rejects(loadConfig(legacy), /Symlinked legacy config/);
  for (const target of [dir, root, join(dir, "missing")]) {
    const output = join(root, "linked");
    await symlink(target, output);
    await assert.rejects(config({ outputDir: "linked/deeper" }), /Symlink forbidden/);
    await rm(output);
  }
  const recipes = join(root, "recipes");
  await symlink(dir, recipes);
  await assert.rejects(loadConfig(join(recipes, "config.json")), /Symlink forbidden/);
});

test("write-time guards reject later symlinks at every output level without touching evidence", async (t) => {
  const { dir, root, config } = await fixture(t);
  const loaded = await config();
  const outside = join(dir, "sentinel.json");
  await writeFile(outside, "preserve me");
  const reports = join(root, "reports");
  await symlink(dir, reports);
  await assert.rejects(ensureStorageDir(loaded, join(reports, "new")), /Symlink forbidden/);
  await assert.rejects(writeStorageFile(loaded, join(reports, "sentinel.json"), "bad"), /Symlink forbidden/);
  await rm(reports);
  await ensureStorageDir(loaded, reports);
  const output = join(reports, "result.json");
  await symlink(outside, output);
  await assert.rejects(writeStorageFile(loaded, output, "bad"), /Symlink forbidden/);
  assert.equal(await readFile(outside, "utf8"), "preserve me");
  await assert.rejects(writeStorageFile(loaded, outside, "bad"), /must stay inside designated/);
  await assert.rejects(assertStoragePath(loaded, join(reports, "result.json")), /Symlink forbidden/);
});

test("hard-linked output cannot overwrite evidence outside storage", async (t) => {
  const { dir, root, config } = await fixture(t);
  const loaded = await config();
  const sentinel = join(dir, "evidence.json");
  await writeFile(sentinel, "original bytes");
  const output = join(root, "report.json");
  await link(sentinel, output);
  await assert.rejects(writeStorageFile(loaded, output, "bad"), /hard-linked storage file/);
  assert.equal(await readFile(sentinel, "utf8"), "original bytes");
});

test("a checkout parent may be symlinked but replacing .fidelity after load is refused", async (t) => {
  const { dir, root, config } = await fixture(t);
  await config();
  const alias = join(dir, "checkout");
  await symlink(dir, alias);
  const loaded = await loadConfig(join(alias, ".fidelity/config.json"));
  await writeStorageFile(loaded, join(alias, ".fidelity/report.json"), "safe");
  assert.equal(await readFile(join(root, "report.json"), "utf8"), "safe");
  await rm(root, { recursive: true });
  await symlink(dir, root);
  await assert.rejects(writeStorageFile(loaded, join(alias, ".fidelity/report.json"), "bad"), /Symlink forbidden/);
});

test("safe existing viewport and run names do not require an alphanumeric prefix", async (t) => {
  const { root, config } = await fixture(t);
  const loaded = await config();
  assert.equal(artifactDir(loaded, "_baseline", "live", "/.well-known", "wide screen"),
    join(root, "runs", "_baseline", "live", ".well-known", "wide screen"));
});

test("guarded directories and files write inside storage and run creation is exclusive", async (t) => {
  const { config } = await fixture(t);
  const loaded = await config();
  const run = targetDir(loaded, "baseline-001", "live");
  await ensureStorageDir(loaded, run, { exclusive: true });
  await writeStorageFile(loaded, join(run, "manifest.json"), "{}");
  assert.equal(await readFile(join(run, "manifest.json"), "utf8"), "{}");
  await assert.rejects(ensureStorageDir(loaded, run, { exclusive: true }), { code: "EEXIST" });
});
