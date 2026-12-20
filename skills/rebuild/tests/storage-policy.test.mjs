import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

const root = new URL("../", import.meta.url);
const read = (path) => readFile(new URL(path, root), "utf8");

test("setup and evidence instructions require all run data in associated ignored dotfolders", async () => {
  for (const path of ["SKILL.md", "references/evidence-and-runs.md"]) {
    const text = await read(path);
    for (const pattern of [/exclusively[\s\S]{0,50}\.fidelity/, /\.assay/,
      /configs, recipes, notes, research, source snapshots, fixtures, reports, provenance/,
      /ignored by default/, /actual app deliverables/, /reusable generic code with no embedded extraction data/,
      /explicit migration/, /Git index/, /Symlinks|symlinks/, /explicit.*--config fidelity.config.json/i]) {
      assert.match(text, pattern, `${path}: ${pattern}`);
    }
    assert.doesNotMatch(text, /research\/fidelity\//);
    assert.doesNotMatch(text, /(?:track|versionable)[^\n]{0,80}(?:reusable fidelity config|curated reports remain versionable)/i);
  }
});

test("command examples use the dotfolder config and previous report", async () => {
  const text = await read("SKILL.md");
  const commands = [...text.matchAll(/```bash\n([\s\S]*?)```/g)].map((m) => m[1]).join("\n");
  assert.equal((commands.match(/--config \.fidelity\/config.json/g) || []).length, 3);
  assert.doesNotMatch(commands, /--config fidelity.config.json/);
  assert.match(text, /--previous \.fidelity\/reports\/previous.json/);
  assert.match(await read("references/fidelity.gitignore"), /^\/\.fidelity\/$/m);
  assert.doesNotMatch(await read("references/fidelity.gitignore"), /^!/m);
  assert.match(await read("references/report-template.md"), /\.fidelity\/reports\//);
});

test("all capture/comparison output uses guarded storage writers", async () => {
  for (const path of ["scripts/capture.mjs", "scripts/compare.mjs"]) {
    const text = await read(path);
    assert.match(text, /writeStorageFile\(config,/);
    assert.match(text, /ensureStorageDir\(config,/);
    assert.doesNotMatch(text, /\bwriteFile\(/);
    assert.doesNotMatch(text, /screenshot\(\{ path:/);
  }
});
