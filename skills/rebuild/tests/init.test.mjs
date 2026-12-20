import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const init = (dir) => spawnSync(process.execPath, [join(root, "scripts/init.mjs"), "--dir", dir], { encoding: "utf8" });
const temporary = async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "fidelity-init-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
};
const missing = async (path) => assert.rejects(readFile(path), { code: "ENOENT" });

test("fresh setup creates dotfolder config and ignores all fidelity run data", async (t) => {
  const dir = await temporary(t);
  const result = init(dir);
  assert.equal(result.status, 0, result.stderr);
  const config = JSON.parse(await readFile(join(dir, ".fidelity/config.json"), "utf8"));
  assert.deepEqual(config.viewports.map((v) => v.width), [390, 768, 1024, 1440, 1920]);
  assert.equal(config.profiles.final.pixelPercent, 1);
  assert.equal(config.outputDir, ".");
  await missing(join(dir, "fidelity.config.json"));
  assert.match(await readFile(join(dir, ".gitignore"), "utf8"), /^\/\.fidelity\/$/m);
  const git = (...args) => spawnSync("git", ["-C", dir, ...args], { encoding: "utf8" });
  assert.equal(git("init", "-q").status, 0);
  for (const path of [".fidelity/config.json", ".fidelity/recipes/source.json", ".fidelity/research/notes.md", ".fidelity/source/snapshot.json", ".fidelity/fixtures/example.json", ".fidelity/reports/curated.md", ".fidelity/provenance.json", ".fidelity/runs/example/page.png", ".fidelity/traces/frames.json", ".fidelity/local-preview.config.json"]) {
    assert.equal(git("check-ignore", "--no-index", path).status, 0, path);
  }
  for (const path of ["src/app/page.tsx", "scripts/generic-check.mjs", "public/assets/image.png", "src/content/site.json"]) {
    assert.equal(git("check-ignore", "--no-index", path).status, 1, path);
  }
});

test("existing ignore content survives byte-for-byte as a prefix", async (t) => {
  const dir = await temporary(t);
  const before = "# User-owned rules\nnode_modules/\n.env";
  await writeFile(join(dir, ".gitignore"), before);
  assert.equal(init(dir).status, 0);
  const after = await readFile(join(dir, ".gitignore"), "utf8");
  assert(after.startsWith(`${before}\n\n`));
  assert.equal(after.split("# BEGIN rebuild generated artifacts").length - 1, 1);
});

test("an existing blanket output rule is preserved without duplication", async (t) => {
  const dir = await temporary(t);
  const before = "node_modules/\r\n/.fidelity/\r\n";
  await writeFile(join(dir, ".gitignore"), before);
  assert.equal(init(dir).status, 0);
  assert.equal(await readFile(join(dir, ".gitignore"), "utf8"), before);
});

for (const configPath of ["fidelity.config.json", ".fidelity/config.json"]) {
  test(`existing ${configPath} prevents all setup edits`, async (t) => {
    const dir = await temporary(t);
    await mkdir(join(dir, ".fidelity"));
    await writeFile(join(dir, configPath), "user config\n");
    await writeFile(join(dir, ".gitignore"), "user rules\n");
    const result = init(dir);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /already exists/);
    assert.equal(await readFile(join(dir, configPath), "utf8"), "user config\n");
    assert.equal(await readFile(join(dir, ".gitignore"), "utf8"), "user rules\n");
  });
}

for (const dangling of [false, true]) {
  test(`setup refuses a ${dangling ? "dangling" : "live"} storage symlink`, async (t) => {
    const dir = await temporary(t);
    const target = join(dir, "external");
    if (!dangling) await mkdir(target);
    await symlink(target, join(dir, ".fidelity"));
    const result = init(dir);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /symlinked .fidelity/);
    await missing(join(dir, ".gitignore"));
    await missing(join(target, "config.json"));
    await missing(join(dir, "fidelity.config.json"));
  });
}

test("nonempty evidence is never silently hidden by setup", async (t) => {
  const dir = await temporary(t);
  await mkdir(join(dir, ".fidelity"));
  await writeFile(join(dir, ".fidelity", "fixture.json"), "historical evidence\n");
  const result = init(dir);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Existing .fidelity is not empty/);
  await missing(join(dir, ".fidelity/config.json"));
  await missing(join(dir, ".gitignore"));
  assert.equal(await readFile(join(dir, ".fidelity", "fixture.json"), "utf8"), "historical evidence\n");
});

test("custom fidelity allowlists are not overridden by a blanket rule", async (t) => {
  const dir = await temporary(t);
  const before = "/.fidelity/*\n!/.fidelity/manifest.json\n";
  await writeFile(join(dir, ".gitignore"), before);
  const result = init(dir);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /ignore rules need review/);
  await missing(join(dir, "fidelity.config.json"));
  assert.equal(await readFile(join(dir, ".gitignore"), "utf8"), before);
});

test("setup does not follow a symlinked gitignore", async (t) => {
  const dir = await temporary(t);
  const source = join(dir, "ignore-source");
  await writeFile(source, "authoritative rules\n");
  await symlink(source, join(dir, ".gitignore"));
  const result = init(dir);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /symlinked .gitignore/);
  await missing(join(dir, "fidelity.config.json"));
  assert.equal(await readFile(source, "utf8"), "authoritative rules\n");
});
