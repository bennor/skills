# Remediation Playbook

## Diagnose Before Editing

- Group defects by route, viewport, component, tag, and repeated delta.
- Inspect the first divergence in document order; later vertical drift is often downstream.
- Compare raw live/local artifacts for the affected route.
- Confirm the baseline response and node count are trustworthy for that route/template, not against an unrelated page's minimum.
- Separate app defects from source artifacts and verifier errors. Reconcile the latest terminal result before retrying.
- Follow a component's definition through imports and actual callers. Archived source code can establish timings, but an unused definition cannot establish visible behaviour.
- Validate new selectors and assumptions on a focused live case before launching a matrix. Use actual headings/roles, not guessed markup.

## Prefer Shared Fixes

- Same delta on many routes: global shell or shared component.
- Same mismatch within one content type: template or renderer.
- Missing/extra text around inline marks: rich-text semantics.
- Images fail to pair: inspect `alt`, source identity and rendition normalization. Preserve the raw diagnostic, then prove actual Next Image use, selected asset and crop; do not replace Image with native markup to make pairing pass.
- Motion selectors break after framework adoption: adapt the controller/refs and readiness gate to Next Image, then recheck the natural timeline. Old selectors or closer source classes are not a native-image exception.
- Correct DOM but screenshot mismatch: backgrounds, pseudo-elements, crop, effects, or font rendering.

## Behavioral Failures

- Missing control: verify semantic role, accessible name, and visibility.
- No state change: inspect `aria-expanded`, `aria-selected`, `checked`, hidden content, and URL.
- Different effect: add an explicit scenario rather than weakening automatic comparison.
- Flaky animation: inspect trigger clocks, native timeline, frame cadence and observer phase before changing duration or tolerance. Read [motion and state verification](motion-and-state.md).
- Dismissal: distinguish request, fade start, visual completion, native close and persistence. Wait on the required state rather than assuming immediate completion.
- First/return visits: check readiness and pre-hydration poses, storage denial and late mounting. Keep no-JavaScript and reduced-motion content readable.
- Client navigation: test real links and Back, retained-route cleanup/reactivation and late image/font callbacks. Direct-load success is not lifecycle proof.
- Clipping: inspect parent overflow and stacking contexts, then verify painted glyphs at affected widths. Do not remove necessary clipping or shift content to conceal the cause.
- Semantic wrappers: remove duplicate landmarks rather than hiding presentation layers. Retain visible named keyboard targets and mobile disclosure semantics.
- Form-related control: test validation and field state, never submit.

## Regression Policy

- Shared change: targeted routes, then full matrix.
- Route-only change: targeted route, then full matrix before completion.
- If genuine source-facing defects rise, fix the regression in the same iteration or discard only the agent-owned attempted change. A rise in raw DOM diagnostics alone must not force a rollback of idiomatic Image, Link or semantic architecture. Review expected framework differences using the evidence ledger instead.
- Never improve the score by raising tolerances during remediation.
- Freeze app files/build output during scored captures. Compare with the last non-regressing same-scope candidate, not just the latest failed iteration.
- Batch related fixes and validate the harness with focused cases before the full matrix. Do not rerun every route after each selector or measurement-only correction.
- After two non-improving iterations, escalate the specific saved failure. Preserve raw failures and source artifacts; supplemental viewport evidence does not overwrite canonical results.
- Report capture validity, candidate contracts, raw comparator results, reviewed source-facing acceptance and architecture acceptance separately. Expected framework differences need an explicit selector or exact rule, exact reason and paired proof, not automatic pixel masks or application-failure exclusions. Exit 1 remains a raw FAIL, never a formal comparator pass. Use [evidence and run management](evidence-and-runs.md) for status and retry decisions.
