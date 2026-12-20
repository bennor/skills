import { readFile, realpath } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const manifestPath = new URL("../dependencies.json", import.meta.url);

// Read-only workflow preflight. This does not install or load agent instructions.
export async function checkDependencies({ skillsDir, lockPath, cacheReview = false }) {
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  const results = [];
  let lock;
  try {
    const parsed = JSON.parse(await readFile(lockPath, "utf8"));
    if (!parsed || parsed.version !== 3 || !parsed.skills || typeof parsed.skills !== "object" || Array.isArray(parsed.skills)) {
      throw new Error("unsupported skill lock (expected version 3 with a skills object)");
    }
    lock = parsed;
  } catch (error) {
    if (error.code === "ENOENT") {
      results.push({ status: "WARN", message: `No lock at ${lockPath}; source provenance unverified` });
    } else {
      results.push({ status: "FAIL", message: `Cannot validate lock ${lockPath}: ${error.message}` });
    }
  }

  for (const dependency of manifest.skills) {
    if (dependency.preflight === "cache-review" && !cacheReview) {
      results.push({ status: "SKIP", message: `${dependency.name}: conditional cache review not selected` });
      continue;
    }
    const skillPath = join(skillsDir, dependency.name, "SKILL.md");
    const problems = [];
    try {
      const text = await readFile(skillPath, "utf8");
      const frontmatter = text.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)?.[1];
      const name = frontmatter?.match(/^name:\s*([^\r\n]+)$/m)?.[1].trim();
      if (![dependency.name, `"${dependency.name}"`, `'${dependency.name}'`].includes(name)) {
        problems.push("missing or mismatched frontmatter name");
      }
    } catch (error) {
      problems.push(`cannot read SKILL.md (${error.code || error.message})`);
    }
    if (lock?.version === 3 && lock.skills) {
      const entry = lock.skills[dependency.name];
      const expectedUrl = `https://github.com/${dependency.source}`;
      if (!entry || entry.source !== dependency.source || entry.sourceType !== "github" ||
          (entry.sourceUrl !== undefined && (typeof entry.sourceUrl !== "string" || entry.sourceUrl.replace(/\.git$/, "") !== expectedUrl))) {
        problems.push(`lock source must be github:${dependency.source}`);
      }
    }
    results.push({
      status: problems.length ? "FAIL" : "PASS",
      message: `${dependency.name}: ${problems.length ? problems.join("; ") : `name/presence checked at ${skillPath}${lock ? "; lock source checked" : "; source unverified"}`}`,
    });
    if (problems.length) results.push({ status: "INFO", message: `Manual install: ${dependency.installCommand}` });
  }
  return results;
}

async function main(args) {
  let skillsDir = join(homedir(), ".agents", "skills");
  let lockPath;
  let cacheReview = false;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--help") {
      console.log("Usage: node scripts/check-dependencies.mjs [--skills-dir PATH] [--lock PATH] [--cache-review]\nRead-only presence/source check; does not install, load instructions or verify the app.");
      return;
    }
    if (arg === "--cache-review") cacheReview = true;
    else if (arg === "--skills-dir" || arg === "--lock") {
      const value = args[++i];
      if (!value || value.startsWith("--")) throw new Error(`${arg} requires a path`);
      if (arg === "--skills-dir") skillsDir = resolve(value);
      else lockPath = resolve(value);
    } else throw new Error(`Unknown argument: ${arg}`);
  }
  lockPath ??= join(dirname(skillsDir), ".skill-lock.json");
  const results = await checkDependencies({ skillsDir, lockPath, cacheReview });
  for (const result of results) console.log(`${result.status} ${result.message}`);
  console.log("Presence/source preflight only. Read selected SKILL.md instructions and applicable references before review.");
  if (results.some((result) => result.status === "FAIL")) process.exitCode = 1;
}

if (process.argv[1] && await realpath(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
