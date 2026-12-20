# skills

Agent skills and companion tooling for high-fidelity website rebuilds.

## Contents

| Path | What it provides |
| --- | --- |
| `skills/rebuild` | Rebuild or refine a website against a live baseline using route-wide DOM geometry, screenshots, natural animation timelines, and safe browser behaviour checks. |
| `skills/assay` | Derive a headless CMS content model from an existing website and extract its content as JSON using the `assay` CLI. Required extraction workflow dependency of `rebuild`. |
| `packages/assay` | The `assay` CLI and library for deterministic site discovery, template clustering, compact outlines, recipe replay, validation, and asset auditing. |

## Install

### 1. Install the skills

```bash
pnpx skills add bennor/skills --skill rebuild --skill assay --global --yes
```

`rebuild` also checks for two required public skills (and one optional cache-review skill) in its preflight:

```bash
pnpx skills add vercel-labs/agent-skills --skill vercel-react-best-practices --skill vercel-composition-patterns --global --yes
# Optional, only for instant-shell or Cache Components reviews:
pnpx skills add vercel/next.js --skill next-cache-components-optimizer --global --yes
```

### 2. Install `rebuild` script dependencies

```bash
pnpm install --dir ~/.agents/skills/rebuild
pnpm --dir ~/.agents/skills/rebuild exec playwright install chromium
```

Verify the dependency preflight:

```bash
node ~/.agents/skills/rebuild/scripts/check-dependencies.mjs
```

### 3. Install the `assay` CLI

`assay` is bundled in `packages/assay` (it is not the unrelated `assay` package on npm). Requires Node 22.6 or later:

```bash
git clone https://github.com/bennor/skills.git
cd skills/packages/assay
pnpm install
pnpm build
pnpm link --global
assay --help
```

## Development

Install dependencies in each package and run all checks from the repo root:

```bash
pnpm --dir skills/rebuild install
pnpm --dir packages/assay install
pnpm test
```

## License

MIT
