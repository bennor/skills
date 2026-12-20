import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

const skill = await readFile(new URL("../SKILL.md", import.meta.url), "utf8");
const evidence = await readFile(new URL("../references/evidence-and-runs.md", import.meta.url), "utf8");
const template = JSON.parse(await readFile(new URL("../references/fidelity.config.example.json", import.meta.url), "utf8"));

test("verification batching keeps complete final coverage and immutable build requirements", () => {
  assert.match(skill, /completed batch of shared-component changes, not each intermediate edit/);
  assert.match(skill, /affected-family checks during editing/);
  assert.match(skill, /complete matrix ran on the frozen build after the final code change/);
  assert.match(skill, /unchanged pixel non-regression/);
});

test("waiting and triage reduce round trips without adding model workers", () => {
  assert.match(skill, /30-300 second observations/);
  assert.match(skill, /existing|returned handle/);
  assert.match(skill, /deterministic counts\/deltas and bounded artifact reads/);
  assert.match(skill, /Do not add workers merely to reduce elapsed time/);
  assert.match(skill, /Keep routine diagnosis with the implementation owner/);
});

test("new configs select explicit paintable readiness without shortening the timeout", () => {
  assert.deepEqual(template.readiness, { images: "paintable", timeoutMs: 8000 });
  assert.match(evidence, /legacy capped all-image policy/);
  assert.match(evidence, /does not prove below-fold lazy media or animation completion/);
  assert.match(evidence, /keep pinned config\/tool bytes and canonical PNGs unchanged/);
});
