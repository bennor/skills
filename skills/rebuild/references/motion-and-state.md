# Motion and state verification

Keep motion recipes, notes, source modules, fixtures, frames, traces and reports inside the project `.fidelity` directory, fully ignored by default.

## Establish the source contract

Inventory every important moving layer before implementing the component. A hero background, typed title, wordmark, discovery CTA and first-visit overlay may have different clocks. Hover cards can animate text, imagery, badges and descriptions independently. Inspect subordinate layers as well as the most obvious effect.

Record each track:

| Field | Evidence to collect |
| --- | --- |
| Definition and caller | Actual rendered component/branch, selector and public asset/module provenance. An unused definition is not wiring. |
| Trigger | Mount, image decode, overlay release, pointer/focus, intersection or scroll registration. |
| Clock | Start event, duration/delay, easing, keyframe offsets, stagger and repeat/replay rules. |
| Composition | Layer order, transform origin, clipping, geometry and responsive variants. |
| Lifecycle | Reverse/unhover, interruption, preference changes, hide/unmount and return navigation. |

Use publicly available source scripts as read-only evidence when needed. Do not execute archived production modules inside the clone. Reimplement the observed behaviour with the project's stack; do not assume an effect needs a particular animation library. Source-facing motion is the contract, not identical DOM selectors. Adapt controllers, refs and image readiness to actual Next Image components; motion hooks are not a reason to substitute native `img` or `getImageProps` for Image. Preserve the visible track, crop and timing while using idiomatic framework APIs.

A library value tween feeding a CSS transition is not necessarily equivalent to one tween with their combined duration. Linear scroll mapping is not necessarily a missing time-based easing animation. Randomised typing needs an observed timing envelope, not invented deterministic frame equality.

## Keep two capture modes

1. Settled geometry: pinned DOM/full-page PNG/control artifacts and unchanged thresholds.
2. Natural motion: animations allowed, no fake timers, animation overrides or forced endpoint styles. Save intermediate frames/video and track data from before hydration through completion and reversal.

Label capture mode explicitly. The bundled readiness wait is capped and does not establish animation completion. It harvests DOM before taking the animation-disabled PNG, so those artifacts can represent different phases. Use an explicit settled-state gate before both measurements when claiming endpoint geometry.

`animations: "disabled"` can fast-forward or suppress animations, while JavaScript-driven motion may continue. Neither that setting nor a final screenshot proves the natural timeline. `getAnimations()` alone also misses JavaScript-written transforms.

Pair source and candidate at the same viewport, visit state and trigger. Record actual event times and image/font readiness. Align the relevant track clock rather than inserting an arbitrary navigation sleep to compensate for different network speeds. Keep readiness latency separate from motion duration.

## State matrix

Test the relevant combinations, documenting anything untested:

- Required widths and adjacent breakpoint boundaries.
- First visit, returning visit, direct deep link and real client navigation.
- Normal and reduced motion, including live preference changes and interrupted motion.
- Pointer enter/leave and keyboard focus/blur for every distinct card variant, including items without links.
- Cold/cached or delayed image readiness, image failure and late fonts.
- Dismissal, Escape, focus containment, repeated activation, storage denial and late component mounting.
- Forward/backward scroll histories, retained-route hide/reactivation and browser Back.

A dismissal request, overlay fade start, visual exit completion, native close and persistence write are separate events. Match the source's release point. A transient event alone can strand a component mounted later; use a small stateful signal where needed. Cleanup must not fabricate a completed user acknowledgement.

Keep server-rendered content readable. Check for a pre-hydration flash from the completed pose back to the initial pose. Any initial-state CSS or readiness gate must have a no-JavaScript/reduced-motion path and must not leave meaningful content permanently hidden after enhancement failure. Failure fallbacks are not source animation timings.

## Measure without changing the result

- Record `performance.now()`, rAF timestamps, animation `startTime`, effect timing, native event timestamps/`elapsedTime`, and event ordering where relevant.
- CSS duration is not click-to-dismiss wall time. Separate debounce, style activation, animation duration, native event delivery, observer work, application completion and persistence.
- Keep native event listeners lightweight. Do not synchronously inventory hundreds of descendant animations before the application's handler. Collect metadata outside that dispatch path and record observer overhead.
- rAF callback order matters. A sampler registered before a controller can observe the preceding delivered frame's inline value, especially after a dropped frame. Establish the callback order and render phase before comparing curves; do not always assume either the current or previous timestamp is correct.
- Derive uncertainty from measured frame cadence and the effect's curve. Record stalls. Do not widen a tolerance simply because a check failed, or rebase the clock to whichever sample makes it pass.
- Assert native animation timing and synchronous completion/event ordering separately. A next-task checkpoint can test whether completion adds a timer/task; a microtask is not a reliable universal end-of-event-dispatch marker.
- Test the verifier against bad fixtures such as stationary motion, a wrong start offset and a doubled duration. An offline replay validates assertions, not the current production integration.

## Scroll, paint and visual review

Full-page averages can hide severe local defects. Compare unmasked viewport frames at identical absolute Y positions, including overlapping forward/backward samples around triggers. Save actual scroll positions, viewport dimensions and registration geometry. Document clamping and source phase variability instead of treating mismatched histories as equal.

For heading/photo or sticky-header overlap, inspect affected glyph ranges and paint order with hit-testing as well as screenshots. Check horizontal overflow and adjacent widths. A correct z-index value alone cannot establish visibility.

Inspect natural intermediate frames or clips visually. Geometry/state arrays do not prove that the correct asset, layer composition, text or crop is painted. Record any frames extracted from video as derived diagnostic evidence, with time offsets; never substitute them for canonical PNGs.

## Report boundaries

Separate candidate contract checks, source-paired temporal comparisons, visual frame review and formal profile acceptance. A candidate can satisfy an implemented contract that still omits a source layer. A focused motion review can find those omissions before a full matrix, but it is not final-site acceptance.
