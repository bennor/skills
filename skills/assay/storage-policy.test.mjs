import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const instructions = await readFile(new URL("./SKILL.md", import.meta.url), "utf8");
const shellBlocks = [...instructions.matchAll(/```(?:bash|sh)\n([\s\S]*?)```/g)].map((m) => m[1]);

test("every stateful assay command explicitly keeps output and cache inside .assay", () => {
  const commands = shellBlocks.flatMap((block) => block.split("\n")).filter((line) => /^assay (discover|cluster|outline|extract|validate|audit|report)\b/.test(line));
  assert(commands.length >= 7, "workflow command coverage disappeared");
  for (const command of commands) {
    assert(command.includes("--out .assay"), command);
    assert(command.includes("--cache-dir .assay/cache"), command);
  }
  for (const block of shellBlocks) {
    assert(!/\bout\//.test(block), block);
    assert(!/\.assay-cache\//.test(block), block);
  }
});

test("iteration reuses cached evidence and keeps complete extraction/audit as the final gate", () => {
  assert.match(instructions, /do not rediscover or recluster for a recipe change/);
  assert.match(instructions, /--type <id> --limit 5/);
  assert.match(instructions, /partial audits never replace the complete final audit of the complete bundle/);
  assert.match(instructions, /Do not increase concurrency, bypass robots rules or remove request delays/);
  assert.match(instructions, /do not add model calls or workers merely to reduce elapsed time/);
});

test("models, recipes, exports and audit evidence use the associated project dotfolder", () => {
  for (const path of [".assay/inventory.json", ".assay/clusters.json", ".assay/content-model.json", ".assay/recipes/", ".assay/report.md", ".assay/audit.md", ".assay/audit.json"]) assert(instructions.includes(path), path);
  assert.match(instructions, /all.*data under that project's `\.assay\//);
  assert(instructions.includes("/.assay/"));
  assert(instructions.includes("final app deliverables"));
  assert(instructions.includes("do not silently hide staged/tracked files"));
  assert(instructions.includes("This skill defines the workflow storage policy"));
  assert(!instructions.includes("pnpm add -g assay"));
});
