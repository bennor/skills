# Fidelity report

Save project reports under `.fidelity/reports/`, including curated summaries. Keep all fidelity run data in `.fidelity` and Assay extraction data in `.assay`, fully ignored by default.

## Current status

- Requested outcome and architecture constraints:
- Implementation state (implemented is not verified):
- Latest preview URL and build/source hash:
- Last verified build (if different):
- Pending jobs: owned handle, run ID, exact command and last observed state:
- Next focused action or concrete blocker:
- Reviewed source-facing acceptance verdict: incomplete / blocked / accepted, with unmet conditions:
- Framework architecture gate verdict (independent of raw DOM matching):
- Raw comparator terminal result (PASS / FAIL, exact exit code; never relabel a failed comparison):

## Scope

- Live URL and source build/reference identity:
- Local URL and candidate build identity:
- Baseline run(s), original/updated/archive coverage:
- Candidate run:
- Routes and missing-reference scope:
- Viewports and adjacent breakpoint checks:
- Visit, motion-preference and navigation states:
- Profile and capture mode (settled / natural motion / supplemental viewport):

## Integrity

- HTTP responses and route-specific content/node-count checks:
- Expected HTTP 404 tests, separate from content-route captures:
- Source/build hashes before/after capture:
- Dotfolder storage, ignore verification and archive/retrieval instructions:
- Reference/artifact hashes and provenance:
- Node-count anomalies:
- Source runtime errors, paint artifacts and phase variability:
- Explicit third-party exclusions with selectors/text and rationale:
- Submission guard status and attempted submissions:

## Scoreboard

Use the last non-regressing candidate with the same scope/profile as the comparison anchor. Preserve the raw scoreboard even when supplemental evidence explains some failures.

| Metric | Previous | Current | Change |
| --- | ---: | ---: | ---: |
| Capture integrity failures | | | |
| Raw DOM findings (not automatically application defects) | | | |
| Pixel defects / threshold failures | | | |
| Behaviour defects | | | |
| Scenario failures | | | |
| Source console/page errors | | | |
| Local console/page errors | | | |
| Raw aggregate | | | |

- Raw comparison exit code and regression flag:
- Exact new/removed defect groups:
- Supplemental viewport results (do not replace canonical pixels):

## Framework and component gate

- Framework/React versions, installed docs and skill/rule instructions actually loaded:
- Idiomatic Next.js APIs take priority over literal source HTML/DOM replication:
- Actual `next/image` imports and rendered use for content images across variants (browser `img` output alone is not proof):
- Static imports or real dimensions; `fill` with real containing bounds; viewport/DPR `currentSrc`, decode, intrinsic dimensions and crop evidence:
- Motion-controller adaptation to Next Image; no native-image substitution for old selectors/classes; no raw-image lint suppression:
- Concrete unsupported native-image use cases, evidence and approval where required (`getImageProps` is not a default substitute):
- Legitimate decorative CSS backgrounds / inline SVG, separate from content-image delivery:
- Primary component/file naming and feature-folder ownership; related children in component-named files, small helpers kept local:
- Component/import map, actual callers and boundary/cycle review; dispatchers compose imports rather than hold unrelated primary definitions:
- Single-purpose shared primitives; no broad tag-family component dumping:
- Variant snapshot, SSR/cache/navigation/no-JavaScript and focused temporal proof:

## Reviewed implementation differences

Keep this ledger separate from third-party exclusions and genuine application failures. Preserve all raw failures; exit 1 remains a raw comparator FAIL, not a formal profile PASS. Expected framework-generated attributes/elements or optimized URLs do not authorise automatic pixel masking, application-failure exclusion or changed thresholds.

| Raw finding / run / build | Explicit selector or exact attribute/element rule | Exact framework reason | Source-facing visual/content/responsive/behaviour/motion proof | Reviewed disposition / unresolved scope |
| --- | --- | --- | --- | --- |
| | | | | |

- Genuine source-facing failures remaining (block acceptance):
- Unexplained raw findings remaining (block acceptance):
- Complete frozen-matrix pixel/interaction/motion proof and separate reviewed acceptance verdict:

## Motion and state

| Track/state and widths | Source contract/clock | Candidate evidence | Source-paired evidence | Verdict / limits |
| --- | --- | --- | --- | --- |
| | | | | |

- Initial/pre-hydration poses and no-JavaScript/reduced-motion readability:
- First/return visits, dismissal phase, image/font readiness and storage denial:
- Hover/unhover, keyboard variants and visual intermediate-frame review:
- Forward/backward scroll histories, paint order and clipping probes:
- Navigation/Back, retained-route cleanup and interruption:
- Native timing, observer overhead, frame gaps and alignment uncertainty:
- Untested tracks/states/widths:

## Changes and failure reconciliation

1. Source-backed app changes and focused proof:
2. Failed assertions, first divergence and app/source/capture/verifier classification:
3. Harness corrections and focused rerun results (retain failed run IDs):
4. Independent focused review findings and dispositions:

## Verification

| Exact command | Build / run ID | Coverage | Terminal exit / verdict | Evidence and limits |
| --- | --- | --- | --- | --- |
| | | | | |

Distinguish build/unit, SSR/cache, capture validity, offline assertion replay, focused contracts, raw source comparisons, framework architecture and reviewed full-matrix source-facing acceptance. A raw FAIL can coexist with reviewed acceptance only when all remaining findings have proven expected implementation differences and unchanged pixel/interaction/motion checks pass. It is never a formal comparator PASS. A running job has no terminal verdict. Do not cite an older build's result as verification of the latest source.

## Remaining work

1. Concrete failing acceptance conditions:
2. Unverified or missing-reference scope:
3. Next bounded check and stop/escalation condition:
