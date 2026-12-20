import { constants } from "node:fs";
import { lstat, mkdir, open, readFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

// Use the outermost .fidelity ancestor, even for nested recipe/config directories.
export function storageRoot(configPath) {
  const absolute = resolve(configPath);
  let root;
  for (let dir = dirname(absolute); ; dir = dirname(dir)) {
    if (basename(dir) === ".fidelity") root = dir;
    if (dirname(dir) === dir) break;
  }
  if (root) return root;
  if (basename(absolute) === "fidelity.config.json") return join(dirname(absolute), ".fidelity");
  throw new Error("Config must be inside .fidelity; only an explicit legacy fidelity.config.json may live outside it.");
}

export function containedPath(root, path) {
  const absolute = resolve(path);
  const rel = relative(resolve(root), absolute);
  if (rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
    throw new Error(`Storage path must stay inside designated .fidelity: ${absolute}`);
  }
  return absolute;
}

// lstat catches dangling links too. Allow a symlinked checkout parent, but never
// a symlink at .fidelity or any component below it, including the destination.
export async function assertStoragePath(config, path) {
  const root = config.__storageRoot;
  const absolute = containedPath(root, path);
  const parts = relative(root, absolute).split(sep).filter(Boolean);
  let current = root;
  for (const part of [null, ...parts]) {
    if (part !== null) current = join(current, part);
    try {
      const info = await lstat(current);
      if (info.isSymbolicLink()) throw new Error(`Symlink forbidden in .fidelity storage: ${current}`);
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  }
  return absolute;
}

export async function loadConfig(path = ".fidelity/config.json") {
  if (typeof path !== "string") throw new Error("--config requires a path");
  const absolute = resolve(path);
  const root = storageRoot(absolute);
  const policy = { __storageRoot: root };
  if (absolute.startsWith(`${root}${sep}`)) await assertStoragePath(policy, absolute);
  else if ((await lstat(absolute)).isSymbolicLink()) throw new Error("Symlinked legacy config is not supported");
  const config = JSON.parse(await readFile(absolute, "utf8"));
  for (const key of ["liveBaseUrl", "localBaseUrl", "routes", "viewports"]) {
    if (!config[key]) throw new Error(`Missing required config field: ${key}`);
  }
  config.__path = absolute;
  config.__dir = dirname(absolute);
  config.__storageRoot = root;
  // Omitted outputDir always means the designated tree, not a nested .fidelity.
  config.outputDir = config.outputDir === undefined ? root : resolve(config.__dir, config.outputDir);
  await assertStoragePath(config, config.outputDir);
  return config;
}

export function pathSegment(value, label) {
  if (typeof value !== "string" || !value || value === "." || value === ".." || /[/\\\0]/.test(value)) {
    throw new Error(`Invalid ${label}: use a single non-traversing path segment`);
  }
  return value;
}

export async function ensureStorageDir(config, path, { exclusive = false } = {}) {
  const absolute = await assertStoragePath(config, path);
  if (exclusive) {
    await ensureStorageDir(config, dirname(absolute));
    await mkdir(absolute);
  } else await mkdir(absolute, { recursive: true });
  await assertStoragePath(config, absolute);
  return absolute;
}

export async function writeStorageFile(config, path, data) {
  const absolute = await assertStoragePath(config, path);
  const file = await open(absolute, constants.O_WRONLY | constants.O_CREAT | constants.O_NOFOLLOW, 0o600);
  try {
    // A hard-linked file could alias evidence outside the tree. Check the open
    // inode before truncating rather than trusting a previous path lookup.
    const info = await file.stat();
    if (!info.isFile() || info.nlink !== 1) throw new Error(`Refusing non-regular or hard-linked storage file: ${absolute}`);
    await file.truncate(0);
    await file.writeFile(data);
  } finally {
    await file.close();
  }
}
