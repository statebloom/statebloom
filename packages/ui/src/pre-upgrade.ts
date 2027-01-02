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

/** The width under which `sb-app-shell` hides its links behind a button. */
const NARROW_SHELL = '48rem';

/** The text of an attribute, so that it takes the room, and the lines, it will take. */
const content = (attribute: string): readonly string[] => [
  `content: attr(${attribute})`,
  'display: block',
];

/** Text of the library's size `sm`. */
const SMALL_TEXT = ['font-size: 0.875rem', 'line-height: 1.25rem'];

const borderedMessage = ['display: block', 'border: 1px solid transparent'];

/**
 * A form field: a label row, a control and the notes under it, in spacing units. It applies to the
 * attribute form and to a `<label>` the author wrote. A rule per attribute changes its own row. The
 * height is that of the control per `size`.
 */
function field(label: string, height: (size: 'lg' | 'md' | 'sm') => string): PreUpgradeRule[] {
  const at = (attributes: string) => `${attributes}${FIELD_FORM}`;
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
/** The padding above and under the text of a textarea, in spacing units. */
const TEXTAREA_PADDING = { lg: 5, md: 4, sm: 2 } as const;
/** The line of a textarea: `text-base`, and from 48rem `md:text-sm`. */
const TEXTAREA_LINE = 'clamp(1.25rem, (48rem - 100vw) * 999, 1.5rem)';
/** `rows` above this many are not reserved: CSS cannot compute with an attribute. */
const TEXTAREA_ROWS = 20;

/** The higher of the textarea's smallest height and its `rows` (`--sb-rows`) lines with their space. */
const textareaControl = (size: 'lg' | 'md' | 'sm') => {
  const line = size === 'lg' ? '1.5rem' : TEXTAREA_LINE;
  const space = `var(--sb-unit) * ${TEXTAREA_PADDING[size]} + 2px`;
  return `max(${fixed(TEXTAREA_STEPS[size])}, calc(var(--sb-rows, 0) * ${line} + ${space}))`;
};

const ROOMY_RANGE = "[mode='range']:not([data-density='compact'] *)";
const COMPACT_RANGE = "[mode='range']:is([data-density='compact'] *)";
/** What a typed range adds when its button, or its second field, is on a row of its own. */
const TRIGGER_ROW = 'var(--sb-control) + var(--sb-unit) * 2';
const FIELD_ROW = `${text(1, 3)} + var(--sb-control)`;

/** The height of a typed date field, with `more` under it. */
const typed = (more: string): string =>
  `calc(var(--sb-label) + var(--sb-control) + var(--sb-hint) + var(--sb-error) + ${text(1, 1)} + ${more})`;

/** The same, where the picker is narrower than `below`: an empty box as high as all of it. */
const typedAt = (below: string, at: string, more: string): PreUpgradeRule => ({
  at: `[text-entry]${at}${ATTRIBUTE_FORM}`,
  below,
  part: '::after',
  style: ["content: ''", 'display: block', `height: ${typed(more)}`],
});

/** The elements of `@statebloom/ui`. */
export const UI_PRE_UPGRADE: PreUpgradeElements = {
  // The column, in reading order: header, navigation, main. It wraps at the width at which the shell opens
  // the narrow form, 15rem and 33rem, where the links are out of sight as in the defined shell.
  'app-shell': [
    {
      style: [
        'display: flex',
        'flex-wrap: wrap',
        'align-items: flex-start',
        // For the narrow form below.
        'container-type: inline-size',
      ],
    },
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
    // Narrow, the links are behind a button. Beside a header it takes no room of its own.
    { below: NARROW_SHELL, hide: '> nav' },
    {
      at: ':not(:has(> header))',
      below: NARROW_SHELL,
      part: '> nav + *',
      style: [`margin-top: calc(${controlHeight('md', 10)} + var(--sb-unit) * 2)`],
    },
  ],
  avatar: [
    { style: ['display: inline-block', TOP, ...square(10)] },
    { at: "[size='sm']", style: square(8) },
    { at: "[size='lg']", style: square(12) },
    // The `<img>` the author wrote, in the shape it will have.
    { at: ':has(> img)', style: ['border-radius: 50%', 'overflow: hidden'] },
    { part: '> img', style: [...cover.slice(0, 2), 'height: 100%', 'object-fit: cover'] },
  ],
  badge: [{ at: ':not([root-class])', style: inline(fixed(5.5)) }],
  // The list the author wrote, as it will be. `items` are data that a script sets.
  breadcrumb: [
    { at: ':has(ol, ul)', style: ['display: block'] },
    {
      part: ':is(ol, ul)',
      style: [
        'display: flex',
        'flex-wrap: wrap',
        'align-items: center',
        'gap: var(--sb-unit)',
        'margin: 0',
        'padding: 0',
        'list-style: none',
        ...SMALL_TEXT,
      ],
    },
    { part: 'li', style: ['display: flex', 'align-items: center', 'gap: var(--sb-unit)'] },
    // The separator takes its room.
    {
      part: 'li:not(:last-child)::after',
      style: ["content: ''", 'margin-inline: calc(var(--sb-unit) * 0.5)', 'width: 1px'],
    },
    { part: 'a', style: ['display: inline-flex', 'align-items: center', 'min-height: 24px'] },
  ],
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
  // The text is in attributes, drawn here as the element will draw it, beside the space of the icon.
  // An action is set by a script.
  callout: [
    {
      style: [
        ...borderedMessage,
        ...SMALL_TEXT,
        'overflow-wrap: anywhere',
        'padding: calc(var(--sb-unit) * 3)',
        'padding-inline-start: calc(var(--sb-unit) * 6 + 1.25rem)',
      ],
    },
    {
      at: '[dismissible]',
      style: [
        `padding-inline-end: calc(var(--sb-unit) * 6 + ${controlHeight('sm', 8)})`,
        `min-height: calc(${controlHeight('sm', 8)} + var(--sb-unit) * 6 + 2px)`,
        'box-sizing: border-box',
      ],
    },
    { at: '[heading]', part: '::before', style: [...content('heading'), 'font-weight: 600'] },
    {
      at: '[description]',
      part: '::after',
      style: [...content('description'), 'margin-top: var(--sb-unit)'],
    },
    { part: '> [data-callout-heading]', style: ['margin: 0', ...SMALL_TEXT, 'font-weight: 600'] },
    { part: '> [data-callout-description]', style: ['margin: var(--sb-unit) 0 0'] },
    {
      part: '> [data-callout-action]',
      style: [
        'display: flex',
        'flex-wrap: wrap',
        'gap: calc(var(--sb-unit) * 2)',
        'margin-top: calc(var(--sb-unit) * 3)',
      ],
    },
  ],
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
  // It shows the conflicts a script gives it.
  'conflict-notice': [],
  'data-list': [],
  'date-picker': [
    ...field(text(1.25, 2), controlOf),
    // The typed field adds its format hint under the control.
    // A typed range labels each of its two fields. They stand side by side where there is room.
    {
      at: `[text-entry]${ATTRIBUTE_FORM}`,
      style: ['container-type: inline-size', `min-height: ${typed('0px')}`],
    },
    {
      at: `[text-entry][mode='range']${ATTRIBUTE_FORM}`,
      style: [`--sb-label: ${text(2.25, 3)}`],
    },
    // Narrow, the button and then the second field go to rows of their own, and the format hint to a
    // second line under 20rem. The fields and the button are steps of the spacing scale, so the widths
    // are those of each density. The later rule wins, so they go from wide to narrow.
    typedAt('23.5rem', ROOMY_RANGE, TRIGGER_ROW),
    typedAt('20.5rem', ROOMY_RANGE, FIELD_ROW),
    typedAt('20rem', '', '1rem'),
    typedAt('20rem', ROOMY_RANGE, `${FIELD_ROW} + 1rem`),
    typedAt('18.8rem', COMPACT_RANGE, `${TRIGGER_ROW} + 1rem`),
    typedAt('16.4rem', COMPACT_RANGE, `${FIELD_ROW} + 1rem`),
  ],
  // Heading and description are in attributes. An icon and an action are set by a script.
  'empty-state': [
    { style: [...borderedMessage, 'text-align: center', 'padding: calc(var(--sb-unit) * 12)'] },
    { at: "[size='sm']", style: ['padding: calc(var(--sb-unit) * 6)'] },
    {
      at: '[heading]',
      part: '::before',
      style: [
        ...content('heading'),
        'font-size: 1.125rem',
        'line-height: 1.75rem',
        'font-weight: 600',
        'margin-bottom: calc(var(--sb-unit) * 2)',
      ],
    },
    { at: "[size='sm'][heading]", part: '::before', style: [...SMALL_TEXT, 'margin-bottom: 0'] },
    {
      at: '[description]',
      part: '::after',
      style: [
        ...content('description'),
        ...SMALL_TEXT,
        'max-width: 60ch',
        'margin-inline: auto',
        'text-align: start',
      ],
    },
    {
      at: ':has(> [data-empty-state-heading])',
      style: ['display: flex', 'flex-direction: column', 'align-items: center'],
    },
    {
      part: '> [data-empty-state-heading]',
      style: [
        'margin: 0 0 calc(var(--sb-unit) * 2)',
        'font-size: 1.125rem',
        'line-height: 1.75rem',
        'font-weight: 600',
      ],
    },
    {
      at: "[size='sm']",
      part: '> [data-empty-state-heading]',
      style: ['margin: 0', ...SMALL_TEXT],
    },
    {
      part: '> [data-empty-state-description]',
      style: ['margin: 0', ...SMALL_TEXT, 'max-width: 60ch', 'text-align: start'],
    },
    { part: '> [data-empty-state-icon]', style: ['margin-bottom: calc(var(--sb-unit) * 4)'] },
    { part: '> [data-empty-state-action]', style: ['margin-top: calc(var(--sb-unit) * 4)'] },
  ],
  // The message is in an attribute, and each action that has a label is a button under it.
  'error-state': [
    { style: ['display: block', 'text-align: center', 'padding: calc(var(--sb-unit) * 8)'] },
    {
      at: "[layout='banner']",
      style: [...SMALL_TEXT, 'text-align: start', 'padding: calc(var(--sb-unit) * 3)'],
    },
    { at: '[message]', part: '::before', style: content('message') },
    { part: '> [data-error-state-message]', style: ['margin: 0'] },
    {
      part: '> [data-error-state-actions]',
      style: [
        'display: flex',
        'flex-wrap: wrap',
        'justify-content: center',
        'gap: calc(var(--sb-unit) * 2)',
        'margin-top: calc(var(--sb-unit) * 3)',
      ],
    },
    {
      at: ':is([action-label], [secondary-action-label])',
      part: '::after',
      style: [
        "content: ''",
        'display: block',
        `height: ${controlHeight('sm', 8)}`,
        'margin-top: calc(var(--sb-unit) * 3)',
      ],
    },
  ],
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
  // Heading and description are in attributes, and media and actions are set by a script. Lines the author
  // wrote are a grid, where the actions are beside the text on a page of 48rem.
  item: [
    { style: ['display: block'] },
    { at: '[heading]', part: '::before', style: [...content('heading'), 'font-weight: 600'] },
    { at: '[description]', part: '::after', style: [...content('description'), ...SMALL_TEXT] },
    { part: '> [data-item-heading]', style: ['margin: 0', 'font-weight: 600'] },
    { part: '> [data-item-description]', style: ['margin: 0', ...SMALL_TEXT] },
    {
      at: ':has(> [data-item-heading])',
      style: [
        'display: grid',
        'grid-template-columns: auto minmax(0, 1fr) auto',
        'align-items: start',
      ],
    },
    { part: '> *', style: ['grid-column-start: 2'] },
    {
      part: '> [data-item-media]',
      style: [
        'grid-area: 1 / 1 / span 2',
        'margin-inline-end: calc(var(--sb-unit) * 4)',
        'padding: calc(var(--sb-unit) * 2)',
      ],
    },
    {
      part: '> [data-item-actions]',
      style: ['display: flex', 'align-items: center', 'gap: calc(var(--sb-unit) * 6)'],
    },
    {
      from: '48rem',
      part: '> [data-item-actions]',
      style: [
        'grid-area: 1 / 3 / span 2',
        'align-self: center',
        'margin-inline-start: calc(var(--sb-unit) * 4)',
      ],
    },
  ],
  'number-input': field(row(5), controlOf),
  // One row of small buttons: where it is narrow it shows the previous and next page only.
  // Links the author wrote are a row of the same height, which wraps.
  pagination: [
    { style: block(controlHeight('sm', 8)) },
    {
      part: ':is(ul, ol)',
      style: [
        'display: flex',
        'flex-wrap: wrap',
        'gap: var(--sb-unit)',
        'margin: 0',
        'padding: 0',
        'list-style: none',
        ...SMALL_TEXT,
      ],
    },
    {
      part: 'a',
      style: [
        'display: flex',
        'align-items: center',
        `min-height: ${controlHeight('sm', 8)}`,
        'padding-inline: calc(var(--sb-unit) * 3)',
      ],
    },
  ],
  progress: [
    { at: ':not([root-class])', style: ['display: block', ...height(2)] },
    { at: "[size='sm']:not([root-class])", style: height(1) },
    { at: "[size='lg']:not([root-class])", style: height(3) },
  ],
  // It shows the changes a script gives it.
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
  // With `root-class` the page sizes it, and this keeps the size of its shape until then.
  skeleton: [
    { style: ['display: block', ...height(4)] },
    { at: "[shape='block']", style: height(24) },
    { at: "[shape='circle']", style: square(10) },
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
  // One line of its own, whether it has anything to report or not.
  'sync-status': [{ style: [...inline(fixed(5)), TOP] }],
  // Its tabs are data that a script sets.
  tabs: [],
  textarea: [
    ...field(row(5), textareaControl),
    ...Array.from({ length: TEXTAREA_ROWS - 1 }, (_, i): PreUpgradeRule => ({
      at: `:is([rows='${i + 2}'], :has(> label textarea[rows='${i + 2}']))`,
      style: [`--sb-rows: ${i + 2}`],
    })),
  ],
};

/**
 * `@statebloom/ui/pre-upgrade.css` for the elements registered under `prefix`, the value given to
 * `setTagPrefix`.
 */
export function preUpgradeCss(prefix = 'sb'): string {
  return preUpgradeStylesheet({ ...VIEW_PRE_UPGRADE, ...UI_PRE_UPGRADE }, prefix);
}
