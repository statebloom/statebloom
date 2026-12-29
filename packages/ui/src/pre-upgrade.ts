// The elements of this package in the stylesheet for the time before they are defined (ADR-0017).
// The sheet covers the elements of `@statebloom/view` too, so an application links one file.
// Heights are in units of the spacing scale, lines of text and the tokens of `tokens.css`, and are what
// `styles.css` gives each element:
// pre-upgrade.browser.test.ts measures them in a browser.

import {
  controlHeight,
  preUpgradeStylesheet,
  VIEW_PRE_UPGRADE,
  type PreUpgradeElements,
  type PreUpgradeRule,
} from '@statebloom/view/pre-upgrade';

const ATTRIBUTE_FORM = ':not(:has(> *))';
const FIELD_FORM = ':is(:not(:has(> *)), :has(> label))';

const block = (height: string): readonly string[] => ['display: block', `min-height: ${height}`];

/** A tag that keeps its place in a line of text or a row of controls. */
const inline = (height: string): readonly string[] => [
  'display: inline-block',
  `min-height: ${height}`,
];

/** An inline tag that is empty, or may be: on the baseline a line would add the room for descenders under it. */
const TOP = 'vertical-align: top';

const square = (units: number): readonly string[] => [
  `width: calc(var(--sb-unit) * ${units})`,
  `height: calc(var(--sb-unit) * ${units})`,
];

const height = (units: number): readonly string[] => [`height: calc(var(--sb-unit) * ${units})`];

/** A region of a card, by its hook. */
const region = (...names: string[]) =>
  `:is(${names.map((name) => `[data-card-${name}]`).join(', ')})`;
const textRegions = `> ${region('header', 'body', 'footer')}`;
const cover = ['display: block', 'width: 100%', 'height: auto'];

/** A label in the text of the page: its line height, and never less than the library's own. */
const row = (units: number) => `max(1lh, calc(var(--sb-unit) * ${units}))`;

/** With a coarse pointer, the row of a small box and its label. */
const targetRow = {
  coarse: true,
  style: ['min-height: max(1lh, var(--sb-target-min, 44px))'],
} as const;

const TARGET = 'var(--sb-target-min, 24px)';

const fixed = (units: number) => `calc(var(--sb-unit) * ${units})`;

/** Lines of the library's own text, `rem` high, and `units` of the space around them. */
const text = (rem: number, units: number) => `calc(${rem}rem + var(--sb-unit) * ${units})`;

/**
 * A form field: a label row, a control and the notes under it, in spacing units. It applies to the
 * attribute form and to a `<label>` the author wrote. A rule per attribute changes its own row. The
 * height is that of the control per `size`.
 */
function field(
  label: string,
  height: (size: 'lg' | 'md' | 'sm') => string,
  unless = ''
): PreUpgradeRule[] {
  const at = (attributes: string) => `${unless}${attributes}${FIELD_FORM}`;
  const control = (size: 'lg' | 'md' | 'sm') => `--sb-control: ${height(size)}`;
  return [
    {
      at: at(''),
      style: [
        `--sb-label: ${label}`,
        control('md'),
        '--sb-hint: 0px',
        '--sb-error: 0px',
        'display: block',
        'min-height: calc(var(--sb-label) + var(--sb-control) + var(--sb-hint) + var(--sb-error))',
      ],
    },
    { at: at("[size='sm']"), style: [control('sm')] },
    { at: at("[size='lg']"), style: [control('lg')] },
    { at: at('[hide-label]'), style: ['--sb-label: 0px'] },
    { at: at('[hint]'), style: [`--sb-hint: ${text(1, 1)}`] },
    { at: at('[invalid][error-message]'), style: [`--sb-error: ${text(1, 1)}`] },
    { at: at('[hint][invalid][error-message]'), style: [`--sb-error: ${text(1, 3)}`] },
  ];
}

const CONTROL_STEPS = { lg: 12, md: 10, sm: 8 } as const;
const controlOf = (size: 'lg' | 'md' | 'sm') => controlHeight(size, CONTROL_STEPS[size]);
const TEXTAREA_STEPS = { lg: 36, md: 27.5, sm: 20 } as const;

/** The elements of `@statebloom/ui`. */
export const UI_PRE_UPGRADE: PreUpgradeElements = {
  // The column, in reading order: header, navigation, main. It wraps at the width at which the shell opens
  // the narrow form, 15rem and 33rem, so the links show above the page there until the shell hides them.
  'app-shell': [
    { style: ['display: flex', 'flex-wrap: wrap', 'align-items: flex-start'] },
    { part: '> *', style: ['box-sizing: border-box', 'flex: 1 0 100%', 'min-width: 0'] },
    {
      part: '> header',
      style: [
        'display: flex',
        'flex-wrap: wrap',
        'align-items: center',
        'gap: calc(var(--sb-unit) * 3)',
        `min-height: calc(${controlHeight('md', 10)} + var(--sb-unit) * 4)`,
        'padding: calc(var(--sb-unit) * 2) calc(var(--sb-unit) * 4)',
        'border-bottom: 1px solid transparent',
      ],
    },
    { part: '> nav', style: ['flex: 1 0 15rem', 'padding: calc(var(--sb-unit) * 3)'] },
    { part: '> nav + *', style: ['flex: 9999 1 33rem'] },
  ],
  avatar: [
    { style: ['display: inline-block', TOP, ...square(10)] },
    { at: "[size='sm']", style: square(8) },
    { at: "[size='lg']", style: square(12) },
  ],
  badge: [{ at: ':not([root-class])', style: inline(fixed(5.5)) }],
  // Its items are data that a script sets.
  breadcrumb: [],
  button: [
    { at: ':not([root-class])', style: inline(controlOf('md')) },
    { at: "[size='sm']:not([root-class])", style: inline(controlOf('sm')) },
    { at: "[size='lg']:not([root-class])", style: inline(controlOf('lg')) },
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
    // With regions, each of them has the padding in place of the card.
    { at: `:has(> ${region('media', 'header', 'body', 'footer')})`, style: ['padding: 0'] },
    { part: `> ${region('media', 'header', 'body', 'footer')}`, style: ['margin: 0'] },
    { part: textRegions, style: ['padding: calc(var(--sb-unit) * 4)'] },
    { at: "[size='sm']", part: textRegions, style: ['padding: calc(var(--sb-unit) * 3)'] },
    { at: "[size='lg']", part: textRegions, style: ['padding: calc(var(--sb-unit) * 6)'] },
    { part: '> [data-card-header] + [data-card-body]', style: ['padding-top: 0'] },
    { part: '> [data-card-footer]', style: ['border-top: 1px solid transparent'] },
    { part: '> [data-card-media]:is(img, video)', style: cover },
    { part: '> [data-card-media] :is(img, video)', style: cover },
  ],
  // Its text wraps, and its action is set by a script.
  callout: [],
  // Its options are data that a script sets.
  'checkbox-group': [],
  checkbox: [
    { style: [...inline(row(5)), TOP] },
    targetRow,
    // The card fills its row.
    { at: "[layout='card']", style: ['display: block'] },
    {
      at: `[layout='card']${ATTRIBUTE_FORM}`,
      style: block('calc(1.25rem + var(--sb-unit) * 6 + 2px)'),
    },
  ],
  'data-list': [],
  'date-picker': [
    ...field(text(1.25, 2), controlOf),
    // The typed field adds its format hint under the control. A typed range has two fields, which
    // wrap with the width of the page.
    {
      at: `[text-entry]:not([mode='range'])${ATTRIBUTE_FORM}`,
      style: [`--sb-hint: ${text(1, 1)}`],
    },
  ],
  // The empty state, error state, item and reject notice hold text that wraps and regions that
  // may or may not be filled.
  'empty-state': [],
  'error-state': [],
  // It renders the fields a script gives it.
  'declarative-form': [],
  // The files are chosen later. The button is a step under its label.
  'file-input': field(`calc(${row(5)} + var(--sb-unit))`, () => controlOf('md')),
  'otp-input': field('1.25rem', () => 'calc(var(--sb-unit) * 12 + 6px - 1.25rem)'),
  input: [
    ...field(row(5), controlOf),
    {
      at: ':has(> input):not(:has(> label))',
      style: block(controlOf('md')),
    },
  ],
  item: [],
  'number-input': field(row(5), controlOf),
  // Its rows wrap with the number of pages and with the width of the page.
  pagination: [],
  progress: [
    { at: ':not([root-class])', style: ['display: block', ...height(2)] },
    { at: "[size='sm']:not([root-class])", style: height(1) },
    { at: "[size='lg']:not([root-class])", style: height(3) },
  ],
  'reject-notice': [],
  // The list as it will be, without the mark on the current link.
  'side-nav': [
    { style: ['display: block', 'font-size: 0.875rem', 'line-height: 1.25rem'] },
    { part: 'ul', style: ['margin: 0', 'padding: 0', 'list-style: none'] },
    { part: 'li + li', style: ['margin-top: var(--sb-unit)'] },
    {
      part: 'details > ul',
      style: ['margin-top: var(--sb-unit)', 'padding-inline-start: calc(var(--sb-unit) * 4)'],
    },
    {
      part: ':is(a, summary)',
      style: [
        'box-sizing: border-box',
        `min-height: ${TARGET}`,
        'padding: calc(var(--sb-unit) * 2) calc(var(--sb-unit) * 3)',
      ],
    },
    {
      coarse: true,
      part: ':is(a, summary)',
      style: ['padding-block: calc(var(--sb-unit) * 3)'],
    },
    { part: 'a', style: ['display: flex', 'align-items: center'] },
  ],
  skeleton: [
    { at: ':not([root-class])', style: ['display: block', ...height(4)] },
    { at: "[shape='circle']:not([root-class])", style: square(10) },
  ],
  // The band around the track that takes a press is as high as the smallest target.
  slider: [
    { at: ATTRIBUTE_FORM, style: block(`calc(1.25rem + var(--sb-unit) - 12px + ${TARGET})`) },
    {
      at: `[hide-label]${ATTRIBUTE_FORM}`,
      style: block(`calc(var(--sb-unit) * 2 - 24px + ${TARGET})`),
    },
    { at: ':has(> label)', style: block(`calc(1.25rem + max(var(--sb-unit) * 6, ${TARGET}))`) },
  ],
  // It draws nothing until a script gives it points.
  sparkline: [],
  spinner: [
    { style: ['display: inline-block', ...square(8)] },
    { at: "[size='sm']", style: square(4) },
    { at: "[size='lg']", style: square(12) },
  ],
  switch: [{ style: [...inline(row(6)), TOP] }, targetRow],
  // It shows nothing while there is nothing to report.
  'sync-status': [],
  // The tabs and the data list hold data that a script sets.
  tabs: [],
  // `rows` sets the height itself, and CSS cannot compute with it.
  textarea: field(
    row(5),
    (size) => fixed(TEXTAREA_STEPS[size]),
    ':not([rows]):not(:has(textarea[rows]))'
  ),
};

/**
 * `@statebloom/ui/pre-upgrade.css` for the elements registered under `prefix`, the value given to
 * `configureTagPrefix`.
 */
export function preUpgradeCss(prefix = 'sb'): string {
  return preUpgradeStylesheet({ ...VIEW_PRE_UPGRADE, ...UI_PRE_UPGRADE }, prefix);
}
