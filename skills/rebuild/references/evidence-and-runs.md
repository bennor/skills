# Evidence and run management

## Establish capture validity

Record source/local URLs, route inventories, viewport sizes, browser version, visit fixtures, motion settings and build identities. Keep original source payloads, assets and reference captures immutable. Add source refreshes as new evidence with checksums and provenance.

Validate each route against its own expected content and node-count range. Do not apply a dense Home-page minimum to a short policy page. Inspect actual headings and landmarks before writing selectors; do not assume every source template uses an H1. Treat unexpected HTTP errors or collapsed content as capture failures. Expected unknown-route HTTP 404 tests belong in a separate scope.

Preflight a new probe on the smallest failing case, then a contrasting template/state. Add focused case selection to project probes where useful. Declare whether source preflight checks the full inventory or only the named proof routes, and use that same scope in the final status guard. Retired routes outside a declared focused scope do not invalidate the selected routes, but the result cannot claim a complete live-inventory pass. Record source deployment changes separately from the pinned reference revision. The bundled CLI's route/viewport filters do not implement a temporal case selector. A focused pass must not produce a full-matrix PASS label.

Archive exact tooling/configuration bytes with baseline hashes. If an installed template later changes, recover its original bytes from verifiable history and validate an explicitly mapped snapshot against the original checksum. Record that mapping and provenance; do not rewrite the pin, silently skip it or redirect executable tooling checks to an old snapshot.

## Freeze and identify the candidate

- Build once and start a production preview with a recorded build ID/source hash and owned process handle.
- Run focused checks before the expensive matrix. Give implementation workers disjoint ownership; keep source reviewers read only.
- Freeze app files and build output during capture. Rebuilding a shared output directory can invalidate an older server even if its port still responds. A port is not a build identity.
- Record before/after source hashes, artifact hashes and exact commands. If source/build output changes, reject the matrix as evidence for the new implementation.
- Use immutable run IDs and exclusive output creation. Keep failed artifacts and their logs.
- Parallelise independent settled captures only within resource limits. Run sensitive natural-timing measurements without competing heavyweight capture jobs.

If combining independently captured artifacts, retain their exact bytes, per-case build/settings/provenance and declared coverage. Do not call a merged or partially reused set a fresh capture of the latest build. Missing source widths or retired routes remain missing-reference scope, not invented live evidence.

## Keep all run data in ignored dotfolders

All fidelity run data belongs exclusively in the project's `.fidelity` directory, including configs, recipes, notes, research, source snapshots, fixtures, reports, provenance, screenshots/diffs/video, traces, logs and temporary preview configuration. Keep the whole tree ignored by default. Curated or compact data is still run data. Assay extraction uses the associated `.assay` directory under the same policy. Do not store new evidence in a separate research tree or use versionable evidence allowlists.

Set up and verify Git ignores before the first extraction or capture. `scripts/init.mjs` creates `.fidelity/config.json` and appends the default block in `references/fidelity.gitignore` for a new project. It preserves existing rules and refuses legacy root configs, nonempty evidence trees, custom fidelity rules and symlinked storage/ignore files. There is no force or automatic migration flag. For an existing project, inventory every verifier/import/test dependency and agree an explicit migration first. Preserve evidence bytes, manual ignores and the Git index; do not delete, move, hide or untrack historical evidence as a side effect of setup.

The CLI defaults to `.fidelity/config.json`; its template uses `outputDir: "."` for the same directory, without another `.fidelity` level. Explicit legacy `--config fidelity.config.json` remains usable: omitted outputDir or the historical `".fidelity"` value targets the project's `.fidelity`. A nested config shares the outermost `.fidelity` ancestor. Its explicit outputDir resolves relative to its own directory and must remain within that designated root; an omitted outputDir uses the root. The loader rejects external output paths and symlinks at or below the root, including nested config directories and dangling links. Capture and comparison recheck output directories and file destinations when writing, including run IDs and viewport/profile-derived paths. File writers also reject hard-linked destinations before truncation so they cannot overwrite aliased evidence. Do not change storage paths during a run. These checks do not provide an OS sandbox against concurrent filesystem changes by another process.

- Ignore all run data, including reusable configs, portable source fixtures, manifests and concise curated reports. Keep source-specific diagnostic scripts in `.fidelity` too.
- Export runtime app code and final runtime content/assets/fonts only as actual app deliverables, subject to redistribution rights. Keep their extraction inputs and provenance in the associated dotfolder. Diagnostic scripts outside it must be reusable generic code with no embedded extraction data.
- Preserve immutable evidence locally. Where long-term reproducibility matters, use an approved artifact archive with checksums and retrieval instructions stored in the associated dotfolder. A clean clone cannot reproduce comparisons without the ignored references.
- Verify representative paths with `git check-ignore --no-index`: both dotfolders' configs, recipes, research, fixtures, reports and captures must be ignored; actual app deliverables must not be. Use the ignored/not-ignored result, not just a verbose rule name (which may name a negation).
- Ignore rules do not untrack existing files. Do not alter the index, replace manual ignores or delete evidence. Historical allowlists require an explicit migration decision, not a blanket override. Never ignore all JSON/images globally.

Inspect disk space and estimate the matrix budget from focused-case durations before launch. Batch edits and affected-family checks before freezing one build for the full matrix; keep every final route, width and state. Observe long jobs through their existing handles with long waits, not repeated short polls. Read compact counts/deltas first, then only the named failing artifacts. Preserve one current summary inside `.fidelity` rather than duplicating full traces.

## Readiness policy

New configs set `readiness: { "images": "paintable", "timeoutMs": 8000 }`. The helper awaits fonts and all sourced eager images, including offscreen eager images. It also awaits completed lazy images and visible viewport lazy images, then decodes required images. Hidden/offscreen deferred lazy images do not spend the timeout. It never scrolls, promotes loading attributes or changes animations. Required image errors/decode failures or font/image timeouts fail the capture, with counts in the failed manifest entry. Successful metadata records policy, required/deferred counts and wait duration; the manifest records case/run durations.

This gate does not prove below-fold lazy media or animation completion. If full-page media coverage needs ordered scrolling, record and verify that history equally on both targets with a project probe. Do not accept blank media or skip final checks merely because readiness passed. Retain the separate source-facing motion and viewport checks.

Configs without `readiness.images` retain the legacy capped all-image policy (`"all"`), including its timeout behaviour. Validate a proposed policy on a focused pair and contrasting state before starting separately identified captures. Use the same policy on both targets; keep pinned config/tool bytes and canonical PNGs unchanged. Never replace pinned tooling mid-run or compare changed loading stages as equivalent. A new policy is a documented harness revision, not permission to relabel an old failed baseline.

## Reconcile before retrying

For each failed check:

1. Inspect the latest terminal output and exact failing assertion.
2. Identify whether the failure is in the app, source/reference, capture or verifier. Leave uncertainty explicit until evidence resolves it.
3. Find the first divergent sample or record. Save actual/expected values, timestamps and scope.
4. State the smallest correction and the evidence that justifies it.
5. Rerun the focused case before restarting a broad matrix. Reuse an existing owned running process; never restart merely to poll it.

After repeated non-improvement, escalate the saved failure rather than writing another larger verifier. Avoid unbounded raw-report investigations while a concrete user-reported defect remains unfixed.

## Separate evidence levels

| Result | What it establishes | What it does not establish |
| --- | --- | --- |
| Build/type/lint/unit pass | Code compiles or meets the stated assertions | Visual or motion parity |
| SSR/cache pass | Visible server output/cache contract on the tested build | Faithful rendering or interaction |
| Valid capture | Response/artifacts meet integrity checks | Pixels or behaviour match |
| Candidate contract pass | Candidate follows the encoded contract | Contract includes every source track |
| Offline assertion replay | Saved evidence satisfies revised checks | Current live integration passes |
| Focused pass | Named cases pass | Complete route/state coverage |
| Non-regressing raw aggregate | Same-scope raw total did not rise against the last non-regressing candidate | Architectural quality, source-facing acceptance or a reason to avoid framework APIs |
| Reviewed source-facing acceptance | Complete visual/content/responsive/behaviour/motion proof plus a reconciled difference ledger | A raw comparator PASS when its terminal result failed |
| Framework architecture gate | Actual Image use, appropriate Link/semantics and a reviewed component/import map | Pixel or motion parity |
| Supplemental viewport/motion pass | Specified views/tracks pass their own checks | Failed canonical comparisons are resolved |
| Job last observed running | An owned run had not finished at the last observation | Eventual success or failure |

Record exact command, exit code, run ID, verified build, coverage and remaining limits for every reported result. Separate script validity from the verdict it emits: a zero exit code from a supplemental capture tool may mean only that capture succeeded. Inspect its pixel/state report too.

## Read the score, not just its total

Compare the same routes, widths, profile, fixtures and reference identity. Keep the raw category totals and exact new/removed entries. Trace a regression against the last non-regressing candidate; comparing only with a worse failed attempt can conceal a residual regression.

Classify genuine app defects, expected framework implementation differences, source runtime errors, third-party exclusions, content/media identity, semantic wrappers, paint artifacts and phase variability separately. A category explanation is not an exclusion or acceptance decision. Preserve raw reports and justify any explicit exclusion narrowly.

## Review implementation differences without rewriting results

Idiomatic Next.js 16 APIs and maintainable React take priority over literal DOM replication. Raw DOM counts and source tag/class equality are diagnostics, not architectural acceptance criteria. Do not avoid Image, Link or semantic improvements to reduce a raw aggregate. Still require source-facing visual, content, responsive, accessible interaction and motion non-regression, plus the architecture gate.

For each expected framework difference, record:

- The exact raw finding and run/build identity, including its unchanged comparator exit code.
- An explicit selector or exact attribute/element rule and the exact implementation reason (for example, an Image-generated attribute or an optimized URL for the same asset).
- Evidence of actual framework-component use and paired source-facing equivalence, including image crop/readiness and responsive selection where relevant.
- A reviewed disposition separate from genuine application failures and third-party exclusions. An unexplained difference remains unresolved.

Retain all raw failures. Exit 1 remains a raw comparator FAIL, never a formal profile PASS. A complete reviewed source-facing acceptance can coexist with raw FAIL only when all remaining findings are proven expected implementation differences and the architecture gate and unchanged pixel/interaction/motion checks pass. Report both verdicts and their scope explicitly. A ledger entry does not authorise automatic pixel masking, exclusion of application failures, changed thresholds or rewritten artifacts.

Fix duplicate landmarks or misleading names because they are semantic defects, even if the source contains them. Preserve accessible names, visible keyboard targets and disclosure behaviour. Do not hide whole components, remove useful accessibility information or change opacity solely to evade harvesting.

## Preserve a truthful handoff

Maintain one current status report with implementation state, last verified build/preview, last terminal results, pending run handles and the next focused action. Mark historical reports as historical. After a code change, do not cite an older matrix as verification of the latest source.

When scope changes or the user interrupts, leave running work identified and report only its last observed state. Reconcile available evidence before continuing. Do not continue launching old-task sweeps after the user asks for a different deliverable.

A build/cache milestone or completed diagnostic is not a reason to stop the requested rebuild. Continue until agreed acceptance, a concrete blocker or user interruption. If acceptance remains unmet, state which conditions still fail without calling the work complete.
