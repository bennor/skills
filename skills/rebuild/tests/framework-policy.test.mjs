import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

const root = new URL("../", import.meta.url);
const files = [
  "SKILL.md",
  "references/next-react-review.md",
  "references/evidence-and-runs.md",
  "references/defect-taxonomy.md",
  "references/remediation-playbook.md",
  "references/motion-and-state.md",
  "references/report-template.md",
];
const docs = Object.fromEntries(await Promise.all(files.map(async (file) =>
  [file, await readFile(new URL(file, root), "utf8")])));
const skill = docs["SKILL.md"];
const review = docs["references/next-react-review.md"];
const evidence = docs["references/evidence-and-runs.md"];
const report = docs["references/report-template.md"];

// Check policy concepts in their owning sections, not exact sentences or line numbers.
function section(text, heading) {
  const match = text.split(/^## /m).find((part) => heading.test(part.split("\n")[0]));
  assert(match, `Missing policy section: ${heading}`);
  return match;
}
function requires(text, patterns) {
  for (const pattern of patterns) assert.match(text, pattern);
}

test("framework APIs and maintainability outrank literal DOM replication", () => {
  for (const text of [section(skill, /non.negotiable/i), review]) {
    requires(text, [
      /idiomatic[\s\S]{0,80}Next\.js 16/i,
      /maintainable React[\s\S]{0,90}priority over literal/i,
      /raw DOM[\s\S]{0,100}(?:must not|cannot) veto/i,
      /Image[\s\S]{0,40}Link[\s\S]{0,60}semantic/i,
      /visual[\s\S]{0,80}content[\s\S]{0,80}responsive/i,
    ]);
  }
});

test("content images require actual Next Image, not optimized native-image fingerprints", () => {
  const images = section(review, /image family/i);
  requires(images, [
    /actual `Image` component[\s\S]{0,60}`next\/image`[\s\S]{0,60}all content images/i,
    /getImageProps[\s\S]{0,80}does not satisfy/i,
    /getImageProps[\s\S]{0,50}not a default substitute/i,
    /static imports[\s\S]{0,70}real asset dimensions/i,
    /width[\s\S]{0,30}height[\s\S]{0,100}fill[\s\S]{0,80}containing bounds/i,
    /currentSrc[\s\S]{0,60}widths[\s\S]{0,20}DPR/i,
  ]);
  requires(section(skill, /framework and component review/i), [
    /actual `next\/image`[\s\S]{0,60}content images/i,
    /getImageProps[\s\S]{0,80}native `img`/i,
  ]);
});

test("native-image exceptions need unsupported-use evidence, not motion selectors", () => {
  const images = section(review, /image family/i);
  requires(images, [
    /native `img` exception[\s\S]{0,70}concrete unsupported use case/i,
    /evidence[\s\S]{0,70}Image API cannot/i,
    /user approval[\s\S]{0,70}architecture/i,
    /closer classes[\s\S]{0,90}motion selectors[\s\S]{0,30}not valid reasons/i,
    /adapt motion controllers[\s\S]{0,100}Next Image/i,
    /inline SVG[\s\S]{0,80}decorative CSS backgrounds[\s\S]{0,40}legitimate/i,
    /do not disguise content images/i,
  ]);
  requires(docs["references/motion-and-state.md"], [
    /adapt controllers[\s\S]{0,80}actual Next Image/i,
    /motion hooks are not a reason[\s\S]{0,80}getImageProps/i,
  ]);
});

test("decomposition uses component-named files and related feature children", () => {
  const components = section(review, /logical component/i);
  requires(components, [
    /each primary UI component[\s\S]{0,70}file named after the component/i,
    /feature folder[\s\S]{0,80}related children[\s\S]{0,80}component.named file/i,
    /small local helpers[\s\S]{0,50}stay with their owner/i,
    /do not split every tiny function/i,
    /do not group unrelated primary components[\s\S]{0,150}headers\.tsx[\s\S]{0,60}image-sections\.tsx[\s\S]{0,60}text-sections\.tsx/i,
    /dispatcher[\s\S]{0,60}imports and composes[\s\S]{0,100}must not define/i,
    /shared primitives have one purpose/i,
    /component\/import map[\s\S]{0,100}actual rendered callers/i,
  ]);
});

test("architecture proof checks imports and rendered Image use without raw-image suppression", () => {
  const gate = section(review, /required proof/i);
  requires(gate, [
    /component\/import map[\s\S]{0,100}actual Next Image imports and rendered use/i,
    /Next Image itself emits an `img`[\s\S]{0,100}markup alone cannot prove/i,
    /reject raw.image lint suppression/i,
    /framework representation/i,
    /do not[\s\S]{0,80}insist on source tag equality/i,
    /currentSrc[\s\S]{0,100}decode\(\)[\s\S]{0,100}intrinsic dimensions/i,
    /SSR[\s\S]{0,60}no.JavaScript[\s\S]{0,80}cache[\s\S]{0,90}navigation/i,
    /focused natural temporal/i,
    /freeze one[\s\S]{0,100}complete[\s\S]{0,100}unchanged pixel non.regression/i,
  ]);
});

test("raw comparator failures stay failures while reviewed acceptance is separate", () => {
  for (const text of [section(skill, /^comparison/i), evidence, review,
    docs["references/defect-taxonomy.md"], docs["references/remediation-playbook.md"], report]) {
    requires(text, [
      /(?:exit 1|exit code)[\s\S]{0,100}(?:raw|FAIL)/i,
      /(?:never|not a)[\s\S]{0,50}formal[\s\S]{0,50}(?:PASS|pass)/,
      /(?:explicit selector|exact attribute\/element rule)/i,
      /exact reason|exact implementation reason|exact framework reason/i,
    ]);
  }
  requires(evidence, [
    /retain all raw failures/i,
    /acceptance can coexist with raw FAIL only when all remaining findings/i,
    /unchanged pixel\/interaction\/motion checks pass/i,
    /does not authorise automatic pixel masking[\s\S]{0,60}application failures/i,
  ]);
});

test("acceptance requires source-facing proof and architecture, not zero raw DOM counts", () => {
  const acceptance = section(skill, /^acceptance/i);
  requires(acceptance, [
    /genuine application defects[\s\S]{0,160}resolved/i,
    /raw DOM diagnostics need not be zero/i,
    /framework\/component\/image review gate/i,
    /complete matrix ran on the frozen build/i,
    /unexplained findings[\s\S]{0,70}block reviewed acceptance/i,
    /screenshot difference[\s\S]{0,80}configured final threshold/i,
  ]);
  const all = Object.values(docs).join("\n");
  for (const obsolete of [
    /keep a change only when the aggregate score does not regress/i,
    /final.profile app.owned DOM defects are zero/i,
    /if aggregate defects rise, revert/i,
    /preserve IDs, classes, DOM semantics/i,
    /when motion hooks require a native image DOM contract/i,
    /heading levels are also source contracts/i,
    /progress through profiles only after the previous profile is clean/i,
  ]) assert.doesNotMatch(all, obsolete);
});

test("report separates comparator, architecture and reviewed source-facing verdicts", () => {
  requires(section(report, /^current status/i), [
    /reviewed source.facing acceptance verdict/i,
    /framework architecture gate verdict/i,
    /raw comparator terminal result[\s\S]{0,80}exact exit code/i,
  ]);
  requires(section(report, /framework and component gate/i), [
    /actual `next\/image` imports and rendered use/i,
    /component\/import map/i,
    /primary component\/file naming/i,
    /no raw.image lint suppression/i,
  ]);
  requires(section(report, /reviewed implementation differences/i), [
    /raw finding[\s\S]{0,60}run[\s\S]{0,60}build/i,
    /explicit selector or exact attribute\/element rule/i,
    /source.facing[\s\S]{0,80}proof/i,
    /unexplained raw findings[\s\S]{0,50}block acceptance/i,
  ]);
});

test("framework-first policy does not force caching adoption or change dependency authority", () => {
  requires(review, [
    /complete installed `SKILL\.md`[\s\S]{0,100}vercel-react-best-practices[\s\S]{0,80}vercel-composition-patterns/i,
    /next-cache-components-optimizer[\s\S]{0,60}applicability review, not automatic execution/i,
    /do not adopt caching[\s\S]{0,80}introduce Suspense/i,
    /dist\/docs\//i,
  ]);
});

test("edited policy prose uses plain punctuation", () => {
  for (const [file, text] of Object.entries(docs)) assert.doesNotMatch(text, /[\u2013\u2014]/u, file);
});
