import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const manifest = JSON.parse(await readFile(join(root, "dependencies.json"), "utf8"));
const run = (skillsDir, ...args) => spawnSync(process.execPath,
  [join(root, "scripts/check-dependencies.mjs"), "--skills-dir", skillsDir, ...args], { encoding: "utf8" });

async function fixture(t, { cache = false, lock = true } = {}) {
  const dir = await mkdtemp(join(tmpdir(), "fidelity-dependencies-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const skillsDir = join(dir, "skills");
  const lockPath = join(dir, ".skill-lock.json");
  const entries = {};
  for (const dependency of manifest.skills) {
    if (dependency.preflight === "cache-review" && !cache) continue;
    await mkdir(join(skillsDir, dependency.name), { recursive: true });
    await writeFile(join(skillsDir, dependency.name, "SKILL.md"), `---\nname: ${dependency.name}\n---\nInstructions\n`);
    entries[dependency.name] = {
      source: dependency.source,
      sourceType: "github",
      sourceUrl: `https://github.com/${dependency.source}.git`,
    };
  }
  if (lock) await writeFile(lockPath, JSON.stringify({ version: 3, skills: entries }));
  return { dir, skillsDir, lockPath, entries };
}

async function snapshot(dir) {
  const result = {};
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    result[entry.name] = entry.isDirectory() ? await snapshot(join(dir, entry.name)) : await readFile(join(dir, entry.name), "utf8");
  }
  return result;
}

test("manifest registers canonical sources, manual installs and load conditions", () => {
  assert.equal(manifest.schemaVersion, 1);
  assert.match(manifest.kind, /custom-workflow/);
  assert.deepEqual(manifest.skills.map((d) => [d.name, d.source, d.preflight]), [
    ["vercel-react-best-practices", "vercel-labs/agent-skills", "required"],
    ["vercel-composition-patterns", "vercel-labs/agent-skills", "required"],
    ["next-cache-components-optimizer", "vercel/next.js", "cache-review"],
    ["assay", "bennor/skills", "required"],
  ]);
  for (const dependency of manifest.skills) {
    assert(dependency.canonicalUrl.startsWith(`https://github.com/${dependency.source}/`));
    assert.equal(dependency.installCommand, `pnpx skills add ${dependency.source} --skill ${dependency.name} --global --yes`);
    assert(dependency.whenToLoad.length > 0);
  }
  assert.match(manifest.frameworkDocumentation.authority, /next\/dist\/docs/);
});

test("default checks mandatory skills and skips absent conditional optimizer without writes", async (t) => {
  const { dir, skillsDir } = await fixture(t);
  const before = await snapshot(dir);
  const result = run(skillsDir);
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.equal((result.stdout.match(/^PASS /gm) || []).length, 3);
  assert.match(result.stdout, /SKIP next-cache-components-optimizer/);
  assert.match(result.stdout, /Read selected SKILL.md/);
  assert.deepEqual(await snapshot(dir), before);
});

test("cache review requires the conditional skill, then passes with its official source", async (t) => {
  const absent = await fixture(t);
  const failure = run(absent.skillsDir, "--cache-review");
  assert.equal(failure.status, 1);
  assert.match(failure.stdout, /FAIL next-cache-components-optimizer/);
  const present = await fixture(t, { cache: true });
  const result = run(present.skillsDir, "--cache-review");
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.equal((result.stdout.match(/^PASS /gm) || []).length, 4);
});

test("missing SKILL.md or mismatched/missing frontmatter name fails with manual guidance", async (t) => {
  const { skillsDir } = await fixture(t);
  const path = join(skillsDir, manifest.skills[0].name, "SKILL.md");
  for (const content of ["---\nname: unrelated\n---\n", "# No frontmatter\n", "---\nname: unrelated\n"]) {
    await writeFile(path, content);
    const result = run(skillsDir);
    assert.equal(result.status, 1);
    assert.match(result.stdout, /mismatched frontmatter name/);
    assert.match(result.stdout, /Manual install: pnpx skills add/);
  }
  await rm(path);
  const missing = run(skillsDir);
  assert.equal(missing.status, 1);
  assert.match(missing.stdout, /cannot read SKILL.md \(ENOENT\)/);
});

test("quoted names, CRLF and CLI-managed symlinked skills are accepted", async (t) => {
  const { dir, skillsDir } = await fixture(t);
  const dependency = manifest.skills[0];
  const installed = join(skillsDir, dependency.name);
  const target = join(dir, "external-skill");
  await mkdir(target);
  await rm(installed, { recursive: true });
  await symlink(target, installed);
  for (const quote of ["'", '"']) {
    await writeFile(join(target, "SKILL.md"), `---\r\nname: ${quote}${dependency.name}${quote}\r\n---\r\n`);
    const result = run(skillsDir);
    assert.equal(result.status, 0, result.stderr + result.stdout);
  }
});

test("lock rejects forks, missing entries, wrong provider and conflicting or invalid source URLs", async (t) => {
  const { skillsDir, lockPath, entries } = await fixture(t);
  const name = manifest.skills[0].name;
  for (const entry of [undefined, { ...entries[name], source: "other/agent-skills" },
    { ...entries[name], sourceType: "local" }, { ...entries[name], sourceUrl: "https://github.com/other/agent-skills.git" },
    { ...entries[name], sourceUrl: 123 }]) {
    await writeFile(lockPath, JSON.stringify({ version: 3, skills: { ...entries, [name]: entry } }));
    const result = run(skillsDir);
    assert.equal(result.status, 1);
    assert.match(result.stdout, /lock source must be github:vercel-labs\/agent-skills/);
  }
});

test("Assay is verified against bennor/skills and shows manual install guidance when missing", async (t) => {
  const { dir, skillsDir, entries } = await fixture(t);
  assert.equal(entries.assay.source, "bennor/skills");
  const before = await snapshot(dir);
  const present = run(skillsDir);
  assert.equal(present.status, 0, present.stderr + present.stdout);
  assert.match(present.stdout, /PASS assay:.*lock source checked/);
  assert.deepEqual(await snapshot(dir), before);
  await rm(join(skillsDir, "assay"), { recursive: true });
  const absent = run(skillsDir);
  assert.equal(absent.status, 1);
  assert.match(absent.stdout, /FAIL assay: cannot read SKILL.md/);
  assert.match(absent.stdout, /Manual install: pnpx skills add bennor\/skills --skill assay --global --yes/);
});

test("missing lock warns and never claims verified provenance", async (t) => {
  const { skillsDir } = await fixture(t, { lock: false });
  const result = run(skillsDir);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /WARN No lock/);
  assert.match(result.stdout, /source unverified/);
  assert.doesNotMatch(result.stdout, /lock source checked/);
});

test("malformed and unsupported locks fail without claiming checked sources", async (t) => {
  const { skillsDir, lockPath } = await fixture(t);
  for (const content of ["{", "null", '{"version":2,"skills":{}}', '{"version":3,"skills":[]}']) {
    await writeFile(lockPath, content);
    const result = run(skillsDir);
    assert.equal(result.status, 1);
    assert.match(result.stdout, /FAIL Cannot validate lock/);
    assert.doesNotMatch(result.stdout, /lock source checked/);
  }
});

test("CLI entry runs through a symlinked skill directory", async (t) => {
  const { dir, skillsDir } = await fixture(t);
  const linked = join(dir, "linked-workflow");
  await symlink(root, linked);
  const result = spawnSync(process.execPath,
    [join(linked, "scripts/check-dependencies.mjs"), "--skills-dir", skillsDir], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr + result.stdout);
  assert.match(result.stdout, /PASS vercel-react-best-practices/);
  assert.match(result.stdout, /Presence\/source preflight only/);
});

test("explicit lock path is honoured", async (t) => {
  const { dir, skillsDir, lockPath } = await fixture(t);
  const alternate = join(dir, "alternate-lock.json");
  await writeFile(alternate, await readFile(lockPath));
  await writeFile(lockPath, "invalid");
  const result = run(skillsDir, "--lock", alternate);
  assert.equal(result.status, 0, result.stderr + result.stdout);
});

test("invalid CLI arguments fail and help describes the limited check", async (t) => {
  const { skillsDir } = await fixture(t);
  for (const args of [["--unknown"], ["--lock"], ["--skills-dir"], ["--lock", "--cache-review"]]) {
    const result = run(skillsDir, ...args);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Unknown argument|requires a path/);
  }
  const help = run(skillsDir, "--help");
  assert.equal(help.status, 0);
  assert.match(help.stdout, /does not install, load instructions or verify the app/);
});
