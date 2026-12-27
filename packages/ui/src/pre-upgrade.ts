// The elements of this package in the stylesheet for the time before they are defined (ADR-0017).
// The sheet covers the elements of `@statebloom/view` too, so an application links one file.
// Heights are in units of the spacing scale and are what `styles.css` gives each element:
// pre-upgrade.browser.test.ts measures them in a browser.

import {
  preUpgradeStylesheet,
  VIEW_PRE_UPGRADE,
  type PreUpgradeElements,
  type PreUpgradeRule,
} from '@statebloom/view/pre-upgrade';

const ATTRIBUTE_FORM = ':not(:has(> *))';
const FIELD_FORM = ':is(:not(:has(> *)), :has(> label))';

const block = (units: number): readonly string[] => [
  'display: block',
  `min-height: calc(var(--sb-unit) * ${units})`,
];

/** A tag that keeps its place in a line of text or a row of controls. */
const inline = (units: number): readonly string[] => [
  'display: inline-block',
  `min-height: calc(var(--sb-unit) * ${units})`,
];

const square = (units: number): readonly string[] => [
  `width: calc(var(--sb-unit) * ${units})`,
  `height: calc(var(--sb-unit) * ${units})`,
];

const height = (units: number): readonly string[] => [`height: calc(var(--sb-unit) * ${units})`];

/** A label in the text of the page: its line height, and never less than the library's own. */
const row = (units: number) => `max(1lh, calc(var(--sb-unit) * ${units}))`;

/** A label that is a block of its own, so the line height of the page does not reach it. */
const fixed = (units: number) => `calc(var(--sb-unit) * ${units})`;

/**
 * A form field: a label row, a control and the notes under it, in spacing units. It applies to the
 * attribute form and to a `<label>` the author wrote. A rule per attribute changes its own row.
 */
function field(
  label: string,
  sizes: { lg: number; md: number; sm: number },
  unless = ''
): PreUpgradeRule[] {
  const at = (attributes: string) => `${unless}${attributes}${FIELD_FORM}`;
  const units = (name: string, value: number) => `--sb-${name}: calc(var(--sb-unit) * ${value})`;
  return [
    {
      at: at(''),
      style: [
        `--sb-label: ${label}`,
        units('control', sizes.md),
        '--sb-hint: 0px',
        '--sb-error: 0px',
        'display: block',
        'min-height: calc(var(--sb-label) + var(--sb-control) + var(--sb-hint) + var(--sb-error))',
      ],
    },
    { at: at("[size='sm']"), style: [units('control', sizes.sm)] },
    { at: at("[size='lg']"), style: [units('control', sizes.lg)] },
    { at: at('[hide-label]'), style: ['--sb-label: 0px'] },
    { at: at('[hint]'), style: [units('hint', 5)] },
    { at: at('[invalid][error-message]'), style: [units('error', 5)] },
    { at: at('[hint][invalid][error-message]'), style: [units('error', 7)] },
  ];
}

/** The elements of `@statebloom/ui`. */
export const UI_PRE_UPGRADE: PreUpgradeElements = {
  avatar: [
    { style: ['display: block', ...square(10)] },
    { at: "[size='sm']", style: square(8) },
    { at: "[size='lg']", style: square(12) },
  ],
  badge: [{ at: ':not([root-class])', style: inline(5.5) }],
  // Its items are data that a script sets.
  breadcrumb: [],
  button: [
    { at: ':not([root-class])', style: inline(9) },
    { at: "[size='sm']:not([root-class])", style: inline(8) },
    { at: "[size='lg']:not([root-class])", style: inline(11) },
  ],
  // The padding and border of the card, around the content the author wrote.
  card: [
    {
      style: [
        'display: block',
        'border: 1px solid transparent',
        'padding: calc(var(--sb-unit) * 4)',
      ],
    },
    { at: "[size='sm']", style: ['padding: calc(var(--sb-unit) * 3)'] },
    { at: "[size='lg']", style: ['padding: calc(var(--sb-unit) * 6)'] },
  ],
  // Its options are data that a script sets.
  'checkbox-group': [],
  checkbox: [
    { style: ['display: block', `min-height: ${row(5)}`] },
    { at: `[layout='card']${ATTRIBUTE_FORM}`, style: block(11.5) },
  ],
  'data-list': [],
  'date-picker': [
    ...field(fixed(7), { sm: 8, md: 10, lg: 12 }),
    // The typed field adds its format hint under the control. A typed range has two fields, which
    // wrap with the width of the page.
    {
      at: `[text-entry]:not([mode='range'])${ATTRIBUTE_FORM}`,
      style: ['--sb-hint: calc(var(--sb-unit) * 5)'],
    },
  ],
  // The empty state, error state, item and reject notice hold text that wraps and regions that
  // may or may not be filled.
  'empty-state': [],
  'error-state': [],
  // It renders the fields a script gives it.
  'declarative-form': [],
  'input-otp': field(fixed(5), { sm: 8.5, md: 8.5, lg: 8.5 }),
  input: [
    ...field(row(5), { sm: 8, md: 10, lg: 12 }),
    { at: ':has(> input):not(:has(> label))', style: block(10) },
  ],
  item: [],
  // Its rows wrap with the number of pages and with the width of the page.
  pagination: [],
  progress: [
    { at: ':not([root-class])', style: ['display: block', ...height(2)] },
    { at: "[size='sm']:not([root-class])", style: height(1) },
    { at: "[size='lg']:not([root-class])", style: height(3) },
  ],
  'reject-notice': [],
  skeleton: [
    { at: ':not([root-class])', style: ['display: block', ...height(4)] },
    { at: "[shape='circle']:not([root-class])", style: square(10) },
  ],
  slider: [
    { at: ATTRIBUTE_FORM, style: block(9) },
    { at: `[hide-label]${ATTRIBUTE_FORM}`, style: block(2) },
    { at: ':has(> label)', style: block(11) },
  ],
  // It draws nothing until a script gives it points.
  sparkline: [],
  spinner: [
    { style: ['display: inline-block', ...square(8)] },
    { at: "[size='sm']", style: square(4) },
    { at: "[size='lg']", style: square(12) },
  ],
  switch: [{ style: ['display: block', `min-height: ${row(6)}`] }],
  // It shows nothing while there is nothing to report.
  'sync-status': [],
  // The tabs and the data list hold data that a script sets.
  tabs: [],
  // `rows` sets the height itself, and CSS cannot compute with it.
  textarea: field(row(5), { sm: 20, md: 27.5, lg: 36 }, ':not([rows]):not(:has(textarea[rows]))'),
};

/**
 * `@statebloom/ui/pre-upgrade.css` for the elements registered under `prefix`, the value given to
 * `configureTagPrefix`.
 */
export function preUpgradeCss(prefix = 'sb'): string {
  return preUpgradeStylesheet({ ...VIEW_PRE_UPGRADE, ...UI_PRE_UPGRADE }, prefix);
}
