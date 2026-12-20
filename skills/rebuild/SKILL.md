---
name: rebuild
description: Rebuild or refine a website against a live baseline using route-wide DOM geometry, screenshots, natural animation timelines, and safe browser behaviour comparison. Use for pixel-perfect rebuilds, website cloning, migration fidelity, responsive and motion parity, live-versus-local QA, and interaction checks that must never submit forms.
---

# Rebuild

Use this skill after content extraction and initial implementation. `assay` is a required workflow dependency for content discovery and extraction; load its complete instructions before that phase. Keep Assay run data in the project `.assay` directory. This skill complements `clone-to-headless-cms`; it does not replace either.

## Non-Negotiable Rules

1. Never overwrite a valid live baseline. Every capture uses a new run ID.
2. Reject non-2xx responses, 404 pages, and abnormal node-count collapses before writing artifacts.
3. Block all form submission during behavioral checks. Never click submit/reset controls or invoke `submit()`/`requestSubmit()`.
4. Test a targeted route before running the complete matrix.
5. Run the complete route/viewport matrix after each completed batch of shared-component changes, not each intermediate edit.
6. Idiomatic modern Next.js 16 framework APIs and maintainable React components take priority over literal source HTML/DOM replication. Use the installed version's APIs, including `next/image`, `next/link` and appropriate semantic structure. A raw DOM aggregate must not veto these choices; require source-facing visual, content, responsive, behaviour and motion non-regression instead.
7. Keep expected framework implementation differences separate from genuine application failures and third-party exclusions. Each expected difference needs an explicit selector or exact attribute/element rule, an exact reason and source-facing proof. This classification does not authorise pixel masking or exclusion of application failures.
8. Preserve structural, refinement, and final raw scoreboards and failures separately. Never relabel a failed comparator as passed or call a relaxed score "pixel perfect".
9. Final acceptance requires source-facing visual, content, responsive, behaviour and motion parity plus the framework architecture gate, not identical source DOM fingerprints. A valid capture or passing build does not establish fidelity.
10. Keep settled screenshot checks separate from natural-motion checks. Never infer animation parity from endpoints or screenshots taken with animations disabled.
11. Freeze the implementation and production build during a scored matrix. Record source/build hashes, URLs, browser version and capture settings. Do not rebuild a running preview underneath its checks.
12. Diagnose a failed assertion before changing the app or retrying the matrix. Test the harness on a focused case first; do not widen tolerances to absorb measurement errors.

## Scope and source discovery

Before implementation, record the route inventory, page types, required widths and important states. Include entrance, hover/unhover, focus, disclosure, sticky-header, scroll and return-navigation states. Use the five-width example as a starting point, then inspect the source's actual breakpoints and test either side of them.

- Framework-first implementation and source-facing fidelity are both required. Preserve visible content, typography, geometry, crops, motion, responsive behaviour and accessible interactions, not incidental source tags/classes or generated attributes. Adapt CSS and motion controllers to modern framework components instead of preserving old HTML at their expense. Cache or architecture milestones do not replace visual acceptance.
- Inspect the actual source framework and data transport. A site built with Next.js may use Pages Router JSON rather than App Router Flight payloads. Preserve complete documents, independent collection order, linked titles, categories, publisher labels and asset identities. Do not assume one feed's order or metadata applies to another.
- Preserve original evidence. Source updates get additive, separately identified references and route inventories. Keep archived scope explicit; do not synthesise live references for removed pages or uncaptured widths.
- Read the installed framework's relevant documentation before writing version-sensitive code. Keep server content/cache boundaries where requested; use small client enhancers for motion and browser state rather than moving the CMS snapshot into a client renderer.

Read [motion and state verification](references/motion-and-state.md) before planning captures, and [evidence and run management](references/evidence-and-runs.md) before running or interpreting checks. These are workflows for project-specific probes, not extra flags implemented by the bundled CLI.

## Mandatory framework and component review

For every React/Next.js rebuild, read [Next.js and React review](references/next-react-review.md) before implementation or refactoring, and complete its gate before candidate freeze and final acceptance. This applies to existing apps as well as future rebuilds. Record the installed framework version, router, server/client boundaries, effective cache configuration, logical component families and image-delivery decisions. Load the actual React/composition skill instructions and applicable installed Next.js docs, not just a dependency list.

`dependencies.json` registers canonical sources, manual install commands and when to load each workflow dependency. It is a custom manifest, not a skills CLI auto-install feature. Run its read-only preflight:

```bash
node ~/.agents/skills/rebuild/scripts/check-dependencies.mjs
```

Add `--cache-review` only for an actual instant-shell/navigation goal or already adopted Cache Components. Presence does not authorise the optimizer workflow, cache adoption, new Suspense/loading UI or an altered SSR contract. Install required workflow skills with the skills CLI; this preflight only checks presence and source provenance and never installs them.

Use actual `next/image` for content images by default: static imports, real dimensions or `fill` with bounded containers. Adapt motion controllers to Image; `getImageProps` plus native `img` is not equivalent. Native-image exceptions need an unsupported use case and approval where required. Source selectors/classes do not qualify. Decorative CSS backgrounds and inline SVG remain legitimate.

Name each primary UI component's file after it. Group related children in feature folders with component-named files; small helpers may stay with their owner. Do not group unrelated primary components in `headers.tsx`, `image-sections.tsx` or `text-sections.tsx`. Keep primitives single-purpose and dispatchers limited to composing imports.

Before freeze, review the component/import map and prove real Next Image use across affected variants, not just old HTML fingerprints. Require snapshots, production image-endpoint and responsive `currentSrc`/decode/intrinsic checks, no raw-image lint suppression, SSR/cache/navigation/no-JavaScript proof and focused temporal checks. Then freeze one build and run the complete fidelity matrix with unchanged pixel non-regression requirements. A clean-code review or a passing preflight is not fidelity acceptance. Record all findings, exceptions, commands and unverified scope in the project report.

## Setup

The scripts live beside this file. Install dependencies once:

```bash
pnpm install --dir ~/.agents/skills/rebuild
pnpm exec playwright install chromium
```

Initialize a project:

```bash
node ~/.agents/skills/rebuild/scripts/init.mjs --dir "$PWD"
```

Initialisation creates `.fidelity/config.json` and appends the default block from `references/fidelity.gitignore` to the project's `.gitignore`, preserving existing rules. It does not duplicate an existing blanket fidelity rule. It refuses an existing legacy root config, a nonempty `.fidelity`, custom fidelity allowlists or symlinked storage/ignore files. Audit an existing project and agree an explicit migration before changing its policy. Setup has no force or automatic migration mode.

All fidelity run data belongs exclusively in `.fidelity`: configs, recipes, notes, research, source snapshots, fixtures, reports, provenance, captures and diagnostic output. Keep the entire directory ignored by default, including curated evidence. Assay uses `.assay` under the same policy. Do not create research trees or versionable evidence allowlists elsewhere. Before running either workflow, verify both associated dotfolders are fully ignored with `git check-ignore --no-index` and record archive/retrieval instructions inside the relevant dotfolder. Never delete evidence, rewrite manual ignores or change the Git index during setup.

Only actual app deliverables may leave these trees: runtime app code and final runtime content/assets, subject to redistribution rights. Diagnostic scripts outside the dotfolder must be reusable generic code with no embedded extraction data. A fixture, curated report or short filename is still run data, not an app deliverable.

Edit `.fidelity/config.json`. Include every route and viewport in scope. Add deterministic behavior scenarios for important components even when automatic discovery can find them. The template's `outputDir: "."` resolves to that same `.fidelity`, not `.fidelity/.fidelity`. The CLI defaults to this config when `--config` is omitted.

An explicit `--config fidelity.config.json` remains supported for existing root configs. Its relative `outputDir: ".fidelity"` and omitted outputDir both resolve to the project's `.fidelity`. This compatibility path does not migrate or rewrite evidence. Outputs outside that designated tree fail closed. Nested configs inside `.fidelity` share its outermost storage root; omitted outputDir uses that root, while an explicit relative outputDir resolves from the config directory and must stay inside the root. Symlinks at or below `.fidelity`, including config/output paths and dangling links, are rejected. Do not replace storage paths while tools are running.

## Capture Workflow

Capture the live baseline once, using a timestamped ID:

```bash
node ~/.agents/skills/rebuild/scripts/capture.mjs \
  --config .fidelity/config.json --target live --run baseline-YYYYMMDD-HHmm
```

Capture a local candidate after the app is running:

```bash
node ~/.agents/skills/rebuild/scripts/capture.mjs \
  --config .fidelity/config.json --target local --run candidate-001
```

Each route/viewport capture contains:

- `dom.json`: visible content-node geometry and computed typography.
- `page.png`: full-page screenshot.
- `behavior.json`: discovered controls, interaction effects, scenarios, console errors, and page errors.
- `meta.json`: URL, HTTP status, title, node count, viewport, capture timestamp and readiness policy/result.

Capture prints one summary per viewport plus failures. Use `--verbose` for per-case successes. The manifest keeps every case, duration and readiness result; read its summary before opening detailed artifacts.

## Motion and viewport checks

New configs use paintable-image readiness: await fonts, eager images and visible viewport lazy images, including decode; fail on required-media errors/timeouts. Deferred lazy images do not consume the timeout. No scrolling or loading-attribute changes occur. This is not full-page lazy-image or animation completion; see [readiness policy](references/evidence-and-runs.md#readiness-policy) before changing existing tooling.

`capture.mjs` then waits `settleMs`, harvests DOM and takes `page.png` with `animations: "disabled"`. DOM and PNG can represent different phases. Require a project-specific settled-state gate for endpoint proof. Temporal recording, ordered scroll histories, first/return fixtures and client-navigation checks need focused project probes with the same submission guards.

- Record natural frames/video with animations allowed, starting before hydration. Check first paint, readiness gates, intermediate poses, easing, stagger, reversal and final state against the source.
- Test first/returning visits, reduced motion, keyboard focus, image/font readiness, storage denial and real client navigation where applicable. Direct loads alone cannot prove cleanup/rebinding or retained-route behaviour.
- Supplement full-page PNGs with unmasked, same-viewport/same-Y comparisons. Use overlapping forward and backward scroll histories around triggers; a few settled percentage samples can miss parallax, sticky-header and CTA defects.
- Check actual paint order for overlap/clipping. Computed z-index and a low whole-page pixel percentage do not prove that heading glyphs remain visible.

## Behavioral Checks

Automatic checks discover safe controls:

- Non-submit buttons and `[role=button]` elements.
- Accordions and disclosure controls.
- Tabs.
- `summary` elements.
- Checkboxes and radio buttons.

Every control is tested in a fresh page context. The runner records changes to URL, visibility, checked state, ARIA state, text, and DOM digest. It rejects controls with destructive or commercial labels configured in `denyText`.

Explicit scenarios support `click`, `fill`, `check`, `select`, and `press`, plus `visible`, `hidden`, `text`, `url`, `checked`, and `attribute` assertions. Scenario execution still blocks form submission globally.

Do not treat automatic discovery as sufficient for carousels, multi-step flows, menus with duplicate labels, or stateful widgets. Add explicit scenarios for those.

## Model Routing in OpenCode

When the following model-pinned OpenCode subagents are available, route work by phase:

| Phase | Agent | Model | Trigger |
| --- | --- | --- | --- |
| Defect clustering | `fidelity-triage` | GPT-5.6 Luna medium | Deterministic summaries cannot isolate the failure |
| Routine implementation | `fidelity-build` | GPT-5.6 Sol high | Default code-editing loop |
| Plateau escalation | `fidelity-escalate` | Claude Fable 5 xhigh | Two non-improving iterations, contradictory evidence, or cross-cutting architecture |
| Final independent review | `fidelity-review` | Claude Opus 5 xhigh | Source-facing checks and architecture gate are ready; raw findings have explicit dispositions |

Routing rules:

1. Keep routine diagnosis with the implementation owner. Delegate unresolved clustering to read-only `fidelity-triage`.
2. Give `fidelity-build` a compact failure summary, evidence paths and focused verification commands.
3. Escalate after two iterations fail to reduce genuine source-facing defects, or immediately when baseline/comparator validity is uncertain. A raw DOM total alone must not drive a framework rollback.
4. Do not duplicate an active subagent's work in the orchestrating agent.
5. Run `fidelity-review` from the final evidence report, including raw failures and reviewed differences, without showing it the desired conclusion.
6. Deterministic scripts own their raw results, not architectural policy. A reviewer cannot relabel failed captures/comparisons as passed or override form-safety guards. Report reviewed source-facing acceptance separately.
7. If a pinned model is unavailable through the configured provider, stop and surface the model error. Do not silently substitute a weaker model for final review.
8. Give each implementation worker disjoint file ownership and a source-backed contract. One owner integrates shared changes and builds. Read-only reviewers must not rebuild or edit a frozen candidate.
9. Use bounded independent reviews of important motion/interaction tracks before the expensive matrix. This is not the final acceptance review and must not be labelled as one.

## Execution discipline

- Reproduce the named defect, fix its cause and prove that state before broad score accounting. Validate a new probe on one case and a contrasting state; diagnose harness failures before expanding scope.
- Batch related fixes. Run affected-family checks during editing; build once after the batch, freeze it, then run the complete matrix. A source/build change invalidates that matrix for the new implementation. Never present reused or mixed-build artifacts as a fresh run.
- Own each long command once. Choose a long initial observation window for unattended checks; if still running, use the returned handle and 30-300 second observations where supported. Short polling is for actual interactive input, not progress watching. Inspect terminal status before claiming completion.
- Reduce I/O waits and repeated work before adding model calls. Reuse loaded instructions while available. Use deterministic counts/deltas and bounded artifact reads, not repeated full reports; delegate only uncertainty or required independent review. Do not add workers merely to reduce elapsed time.
- Keep natural-timing checks free of competing heavyweight jobs. Record dropped frames and observer overhead. After two non-improving iterations, escalate saved evidence rather than broadening probes without a new hypothesis.
- Continue until acceptance, a concrete blocker or user interruption. Report checkpoints honestly. On scope changes, preserve run IDs and last observed statuses; do not launch another old-task sweep or restart a process merely to poll it.

## Comparison

```bash
node ~/.agents/skills/rebuild/scripts/compare.mjs \
  --config .fidelity/config.json \
  --live-run baseline-YYYYMMDD-HHmm \
  --local-run candidate-001 \
  --profile structural
```

Progress through profiles after resolving genuine source-facing failures from the previous profile and explicitly reviewing any expected implementation differences. Raw comparator success remains a separate result:

1. `structural`: route completeness, raw missing/extra nodes, major geometry, broken behavior.
2. `refinement`: component dimensions, wrapping, typography, responsive spacing.
3. `final`: strict geometry, screenshot pixels, links/assets, behavior, and errors.

Use `--previous .fidelity/reports/previous.json` to retain raw regression evidence against the last non-regressing candidate in the same scope/profile, not merely the latest failed iteration. The comparator exits non-zero for unmet profile thresholds or regression. Exit 1 remains a failed raw comparison even when every remaining finding is an explained framework difference; never report it as a formal profile PASS.

Keep raw totals, failures and category deltas intact. Separately record reviewed source-facing acceptance. Framework-generated attributes/elements, optimized image URLs or semantic improvements can be expected implementation differences only with explicit selectors or exact attribute/element rules, exact reasons and proof that visuals, content, responsive behaviour, accessibility and motion still match. They are not third-party exclusions, automatic pixel masks or permission to exclude application failures. Do not hide nodes, remove accessibility semantics or retain native markup just to improve the raw score. A raw DOM increase must not force abandonment of Image, Link or appropriate semantic Next.js architecture.

Preserve canonical PNGs when the source has full-page white tails, overflow, lazy-image paint issues or variable motion-registration phases. Record independent viewport/phase evidence. Do not crop, mask, replace or silently average away those failures. A supplemental pass does not turn a failed canonical comparison into a pass.

## Remediation Order

1. Invalid baseline or capture integrity failures.
2. Missing routes, content, controls, images, or behavior.
3. Global shell: fonts, header, footer, containers, breakpoints.
4. Shared components affecting multiple routes.
5. Page-type templates.
6. Route-specific content semantics and wrapping.
7. Pixel-level styling and media crops.
8. Explicit third-party exclusions.

Fix causes, not downstream coordinates. A repeated delta across several nodes usually indicates a parent width, line-height, padding, grid, or DOM-semantic mismatch.

## Acceptance

Do not declare completion unless:

- Every configured route returns 2xx on both targets.
- Every route/viewport has valid DOM and screenshot artifacts.
- Genuine application defects in content, visual geometry, responsive layout, semantics, behaviour and motion are resolved. Raw DOM diagnostics need not be zero; every remaining expected implementation difference has a selector or exact rule, exact reason and source-facing proof.
- Screenshot difference is within the configured final threshold.
- Behavior controls and scenarios match.
- No unexpected console or page errors occur.
- Every ignored third-party artifact is documented.
- The applicable framework/component/image review gate in `references/next-react-review.md` passed before freeze, with dependency loads, version-matched docs, per-family decisions and regression proof recorded. Any unresolved findings remain explicit blockers.
- The complete matrix ran on the frozen build after the final code change. Source-facing acceptance checks passed; raw comparator status and reviewed acceptance are separate verdicts. Any exit 1 remains a raw FAIL, never a formal comparator pass. Unexplained findings or failed pixels/interactions block reviewed acceptance.
- Source-paired natural-motion evidence covers the important tracks, triggers and responsive states. Candidate-only timing assertions are reported separately.
- First paint and readable no-JavaScript/reduced-motion behaviour meet the agreed scope. SSR, cache and lifecycle checks pass where the requested architecture requires them.
- The report names the exact verified build, commands, exit codes, remaining failures and unverified scope. A running job is only "last observed running" until its terminal result is inspected.

If these conditions are unmet, report partial progress or a blocker, not completion. Read `references/defect-taxonomy.md` and `references/remediation-playbook.md` when classifying or fixing failures. Use `references/report-template.md` for the project progress log.
