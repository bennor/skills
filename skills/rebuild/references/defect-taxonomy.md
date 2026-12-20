# Defect Taxonomy

| Type | Meaning | Typical Root Cause |
| --- | --- | --- |
| capture_invalid | Response or artifact cannot be trusted | 404, timeout, auth wall, rate limit |
| missing | Present live, absent locally | extraction, parsing, conditional rendering |
| extra | Present locally, absent live | duplicate content, wrapper semantics, wrong component |
| moved | Position exceeds profile tolerance | parent padding, grid, cumulative flow |
| resized | Box size exceeds tolerance | width, line-height, wrapping, media ratio |
| restyled | Typography or color differs | font loading, token, inherited style |
| rehrefed | Link or asset target differs | route mapping, wrong rendition, URL normalization |
| pixel | Screenshot pixels differ | crop, shadow, background, gradient, animation |
| behavior_missing | Live control has no local equivalent | missing interaction or inaccessible control |
| behavior_changed | Control exists but effect differs | state management, ARIA, event wiring |
| behavior_error | Interaction causes console/page error | runtime bug, hydration, invalid assumptions |
| scenario_failed | Explicit workflow assertion failed | broken flow or selector contract |
| motion_missing | Source track/layer never runs locally | missing caller, readiness gate, hover layer or release signal |
| motion_changed | Trigger, curve, stagger, reversal or replay differs | wrong clock, merged tracks, lost CSS trail, scroll registration |
| startup_flash | Completed pose appears before the entrance starts | server/client initial-state mismatch or late enhancement |
| lifecycle_error | Motion/state breaks after navigation or interruption | stale observer, retained timer, missed late-mount signal, missing cleanup |
| paint_occlusion | Content has the expected box but is covered/clipped | stacking context, overflow or incorrect layer ownership |
| verifier_error | Assertion does not measure the stated contract | route-inappropriate guard, stale selector, observer overhead or rAF phase |

These are raw diagnostic labels, not a requirement to replicate source HTML/DOM. A `missing`, `extra` or `rehrefed` finding can describe framework-generated elements/attributes or an optimized URL without establishing a genuine application defect. Idiomatic Next.js APIs and maintainable React take priority over tag/class equality; do not abandon Image, Link or appropriate semantics to reduce these counts.

Review each finding as a genuine application failure, an expected implementation difference or unresolved. An expected framework difference needs an explicit selector or exact attribute/element rule, an exact reason and source-facing visual/content/responsive/behaviour/motion proof. Record this reviewed classification separately; it does not add a new emitted comparator type, remove a raw failure, authorise a pixel mask or exclude an application failure. A failed raw comparator (exit 1) remains FAIL, not a formal profile PASS.

Source paint artifacts, runtime errors and registration-phase variability also need separate evidence; do not classify them away without proof. A verified harness correction requires a focused rerun and does not retroactively turn a failed run into a pass.

Third-party differences are not silently discarded. Add a narrow exclusion and record why the external node is outside application ownership. Expected framework implementation differences are not third-party exclusions.
