import { constants } from "node:fs";
import { appendFile, copyFile, lstat, readFile, readdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { ensureDir, parseArgs, skillRoot } from "./shared.mjs";

const args = parseArgs();
const dir = resolve(args.dir || process.cwd());
const destination = join(dir, ".fidelity", "config.json");
for (const configPath of [destination, join(dir, "fidelity.config.json")]) {
  try {
    await lstat(configPath);
    throw new Error(`${configPath} already exists. Review migration explicitly; no files were changed.`);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}

// Never hide existing evidence or rewrite manual policy as a side effect of setup.
const output = join(dir, ".fidelity");
try {
  const info = await lstat(output);
  if (info.isSymbolicLink()) throw new Error("Refusing symlinked .fidelity; no files were changed.");
  if ((await readdir(output)).length > 0) {
    throw new Error("Existing .fidelity is not empty. Review migration explicitly; no files were changed.");
  }
} catch (error) {
  if (error.code !== "ENOENT") throw error;
}
const ignorePath = join(dir, ".gitignore");
let existingIgnore = "";
try {
  if ((await lstat(ignorePath)).isSymbolicLink()) {
    throw new Error("Refusing to append to a symlinked .gitignore; edit its authoritative source explicitly.");
  }
  existingIgnore = await readFile(ignorePath, "utf8");
} catch (error) {
  if (error.code !== "ENOENT") throw error;
}
const block = await readFile(join(skillRoot, "references", "fidelity.gitignore"), "utf8");
const fidelityRules = existingIgnore.split(/\r?\n/).map((line) => line.trim())
  .filter((line) => line && !line.startsWith("#") && line.includes(".fidelity"));
const alreadyIgnored = fidelityRules.length === 1 && ["/.fidelity/", ".fidelity/"].includes(fidelityRules[0]);
if ((!alreadyIgnored && fidelityRules.length > 0) || (!alreadyIgnored && /# (?:BEGIN|END) (?:site-fidelity-rebuild|rebuild) generated artifacts/.test(existingIgnore))) {
  throw new Error("Existing fidelity ignore rules need review. Review migration explicitly before initialising; no files were changed.");
}

// Establish ignores before creating any run data. An ignore-write failure must
// not leave a fresh config outside the policy.
if (!alreadyIgnored) {
  const separator = existingIgnore.length === 0 ? "" : existingIgnore.endsWith("\n") ? "\n" : "\n\n";
  await appendFile(ignorePath, `${separator}${block}`);
}
await ensureDir(output);
await copyFile(join(skillRoot, "references", "fidelity.config.example.json"), destination, constants.COPYFILE_EXCL);
console.log(`Created ${destination}`);
console.log(`${alreadyIgnored ? "Preserved" : "Updated"} ${ignorePath}; all .fidelity run data stays local.`);
