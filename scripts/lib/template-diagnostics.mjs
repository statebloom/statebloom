// template-diagnostics.mjs: the fixtures that prove `statebloom-template-check` works, for two callers:
//   - `check-create-statebloom-smoke`'s `template-diagnostics` step, in a real install outside this workspace;
//   - scripts/statebloom-guards/templates.test.ts, against the package sources, in seconds.
//
// A green check is equally consistent with "the templates are right" and "nothing was looked at". So
// there are two halves. The code the scaffold's README teaches, taken from the README itself, must give
// no finding. A planted mistake per line must each be reported, on its line, under its rule, and
// nothing else.
//
// Pure: the callers own the processes and files.
import { namedFiles } from './doc-code.mjs';

/** Under `src/`, which the scaffold's tsconfig `include`s. */
export const FIXTURE_FINDINGS_PATH = 'src/diagnostics-fixture-findings.ts';

/** The modules the scaffold README shows, by path. Throws when it no longer shows them. */
export function readmeFiles(readme) {
  const files = namedFiles(readme);
  for (const path of ['src/color-field.ts', 'src/theme-panel.ts', 'src/acme-elements.ts']) {
    if (files[path] === undefined) {
      throw new Error(`the scaffold README has no code block that starts with "// ${path}"`);
    }
  }
  return files;
}

/**
 * One template line per mistake. Lines are generated from this table, so the expected line numbers
 * cannot drift from the fixture text. The elements are those of the README.
 *
 * `my-theme-panel` is not imported by the findings fixture on purpose: that is the missing import.
 */
export const FINDING_ROWS = Object.freeze([
  // Native elements.
  { rule: 'unknown-attribute', markup: '<input foo="bar" />' },
  { rule: 'unknown-property', markup: "<input .vaule=${'x'} />" },
  { rule: 'wrong-type', markup: '<input .value=${42} />' },
  { rule: 'unknown-event', markup: '<button type="button" @clik=${() => undefined}>typo</button>' },
  {
    rule: 'wrong-type',
    markup: '<button type="button" disabled=${false}>always disabled</button>',
  },
  { rule: 'wrong-type', markup: '<p class="a ${{ b: true }}">object</p>' },
  // A signal that is not called.
  { rule: 'bare-signal-read', markup: '<p>${count}</p>' },
  { rule: 'bare-signal-read', markup: '<p title="${count} left"></p>' },
  // Tags.
  { rule: 'unknown-tag', markup: '<sb-not-registered foo="bar"></sb-not-registered>' },
  { rule: 'missing-import', markup: '<my-theme-panel></my-theme-panel>' },
  // A `defineView` element.
  { rule: 'unknown-attribute', markup: '<my-color-field max-length="7"></my-color-field>' },
  { rule: 'wrong-type', markup: '<my-color-field maxlength="seven"></my-color-field>' },
  { rule: 'unknown-property', markup: "<my-color-field .vaule=${'x'}></my-color-field>" },
  { rule: 'wrong-type', markup: '<my-color-field .value=${5}></my-color-field>' },
  { rule: 'wrong-type', markup: "<my-color-field .swatches=${'#fff'}></my-color-field>" },
  {
    rule: 'unknown-event',
    markup: '<my-color-field @value-chnage=${() => undefined}></my-color-field>',
  },
  {
    rule: 'wrong-type',
    markup:
      '<my-color-field @value-change=${(event: CustomEvent<number>) => event.detail}></my-color-field>',
  },
  // An element of the library, and the same one under a prefix.
  { rule: 'unknown-attribute', markup: '<sb-combobox lable="Font"></sb-combobox>' },
  { rule: 'wrong-type', markup: '<sb-combobox label="Font" disabled="false"></sb-combobox>' },
  { rule: 'unknown-attribute', markup: '<sb-combobox ?requried=${true}></sb-combobox>' },
  { rule: 'unknown-property', markup: '<sb-combobox .configuration=${5}></sb-combobox>' },
  { rule: 'wrong-type', markup: '<sb-combobox .options=${5}></sb-combobox>' },
  { rule: 'unknown-attribute', markup: '<acme-combobox lable="Font"></acme-combobox>' },
  { rule: 'wrong-type', markup: '<acme-combobox .label=${5}></acme-combobox>' },
]);

/** Build the findings fixture and the `{ file, line, rule }` list (1-based lines) it must produce. */
export function buildFindingsFixture() {
  const header = [
    "import { html, signal } from '@statebloom/view';",
    "import './acme-elements.js';",
    "import './color-field.js';",
    '',
    'const count = signal(0);',
    '',
    'export const findings = html`',
  ];
  const expected = FINDING_ROWS.map((row, index) => ({
    file: FIXTURE_FINDINGS_PATH,
    line: header.length + index + 1,
    rule: row.rule,
  }));
  const lines = [...header, ...FINDING_ROWS.map((row) => `  ${row.markup}`), '`;', ''];
  return { source: lines.join('\n'), expected };
}

/** The `{ file, line, rule }` of each finding in the output of `statebloom-template-check`. */
export function parseTemplateFindings(output) {
  return [...output.matchAll(/^(.+?)\((\d+),\d+\): error ([a-z-]+): /gm)].map(
    ([, file, line, rule]) => ({ file: file.replaceAll('\\', '/'), line: Number(line), rule })
  );
}

const findingKey = (finding) => `${finding.file}:${finding.line}:${finding.rule}`;

/** Compare findings as multisets: what was expected and not reported, and what was reported and not
 * expected. Both empty means an exact match. */
export function compareFindings(actual, expected) {
  const remaining = new Map();
  for (const finding of expected) {
    const key = findingKey(finding);
    remaining.set(key, (remaining.get(key) ?? 0) + 1);
  }
  const unexpected = [];
  for (const finding of actual) {
    const key = findingKey(finding);
    const count = remaining.get(key) ?? 0;
    if (count > 0) remaining.set(key, count - 1);
    else unexpected.push(finding);
  }
  const missing = [];
  for (const finding of expected) {
    const key = findingKey(finding);
    const count = remaining.get(key) ?? 0;
    if (count > 0) {
      missing.push(finding);
      remaining.set(key, count - 1);
    }
  }
  return { missing, unexpected };
}
