// The optional stylesheet for the time before the elements are defined, and for a page whose
// scripts fail (ADR-0017). This module is the source of `pre-upgrade.css`; it has no imports, so
// Node can run it to write the sheet for another tag prefix.

/** One rule for an element that is not defined yet. `at` narrows the host, as in `[size='sm']`, and
 * `part` names what the rule styles inside it, as in `> [data-card-body]`, or a pseudo-element of the
 * host, as in `::before`. `below`: only while the nearest container, a host with `container-type`
 * above the part, is narrower than this length. `from`: only while the page is at least this wide. */
export type PreUpgradeRule =
  /** Declarations on the host or on a `part` of it: the space the element will take. `coarse`: only
   * with a coarse pointer, `'main'` only when that is the main one. A part that is `hidden` gets none. */
  | {
      readonly at?: string;
      readonly below?: string;
      readonly coarse?: 'main' | true;
      readonly from?: string;
      readonly part?: string;
      readonly style: readonly string[];
    }
  /** A popup the author wrote inside the host, or with `''` the host itself, to keep out of sight.
   * `{prefix}` in it stands for the tag prefix. */
  | { readonly at?: string; readonly below?: string; readonly hide: string };

/**
 * The rules of each element, keyed by its tag name without the prefix. An empty list is a decision to
 * have none, with its reason in a comment at the entry.
 */
export type PreUpgradeElements = Readonly<Record<string, readonly PreUpgradeRule[]>>;

/** How long a popup stays hidden when its element is never defined, such as after a failed load. */
const REVEAL_AFTER = '10s';

/**
 * The height of a field or a button, `steps` of the spacing scale at its size. The tokens are those of
 * `tokens.css`, as in the classes of the controls.
 */
export const controlHeight = (size: 'lg' | 'md' | 'sm', steps: number): string =>
  `max(var(--sb-control-${size}, calc(var(--sb-unit) * ${steps})), var(--sb-target-min, 24px))`;

/** An empty box as large as the handle of a reorder list. */
const HANDLE_ROOM: readonly string[] = [
  "content: ''",
  'display: inline-block',
  'flex-shrink: 0',
  `width: ${controlHeight('sm', 8)}`,
  `height: ${controlHeight('sm', 8)}`,
];

/** The elements of `@statebloom/view`. */
export const VIEW_PRE_UPGRADE: PreUpgradeElements = {
  // The accordion, select, radio group and toggle parts are tags the author styles; being defined
  // adds nothing that changes their size. A panel is closed once the accordion is defined, unless its
  // item is written `open`.
  accordion: [{ hide: '{prefix}-accordion-item:not([open]) {prefix}-accordion-panel' }],
  'accordion-item': [],
  'accordion-trigger': [],
  // The rule of the accordion hides it.
  'accordion-panel': [],
  combobox: [
    {
      at: ':not(:has(> *))',
      style: [
        'display: block',
        `min-height: calc(var(--sb-unit) * 6 + ${controlHeight('md', 10)})`,
      ],
    },
    { at: '[hide-label]:not(:has(> *))', style: [`min-height: ${controlHeight('md', 10)}`] },
  ],
  // Its rows are data that a script sets.
  command: [],
  // A popup with `popover` is the browser's to hide, and to show when the user opens it before the element is
  // defined.
  'context-menu': [
    { hide: '[data-context-menu-content]:not([popover])' },
    { hide: '[data-menu-content]:not([popover])' },
  ],
  menu: [{ hide: '[data-menu-content]:not([popover])' }],
  menubar: [{ hide: '[data-menu-content]:not([popover])' }],
  // It renders its own closed dialog: there is nothing to hide and no space to keep.
  dialog: [],
  popover: [{ hide: '[data-popover-content]:not([popover])' }],
  select: [],
  // It shows the placeholder the author wrote.
  'select-trigger': [],
  'select-content': [{ hide: '' }],
  // The list around it is hidden.
  'select-item': [],
  // It takes no space until a toast is raised.
  toaster: [],
  tooltip: [{ hide: '[data-tooltip-content]' }],
  'radio-group': [],
  radio: [],
  // The room for the handles. One the author wrote is `hidden` in the markup, so its item has an empty box.
  'reorder-list': [
    {
      at: ':not(:has([data-reorder-list-handle]))',
      part: '> * > [data-reorder-list-item]',
      style: [
        `padding-block: calc((${controlHeight('sm', 8)} - 1lh) / 2)`,
        `padding-inline-start: calc(${controlHeight('sm', 8)} + var(--sb-unit) * 2)`,
      ],
    },
    {
      at: ':not(:has([data-reorder-list-handle]))',
      coarse: 'main',
      part: '> * > [data-reorder-list-item]',
      style: [`padding-inline: 0 calc(${controlHeight('sm', 8)} + var(--sb-unit) * 2)`],
    },
    // Not on the button itself: Tailwind's preflight makes `hidden` `!important`.
    {
      part: '[data-reorder-list-item]:has(> [data-reorder-list-handle]:first-child)::before',
      style: HANDLE_ROOM,
    },
    {
      part: '[data-reorder-list-item]:has(> * ~ [data-reorder-list-handle])::after',
      style: HANDLE_ROOM,
    },
  ],
  // The row or column of panes and gutter. Across, `resizableClass()` gives it this height when it is
  // defined, since its panes are of a share of one. A pane's share is `value`, which CSS cannot read.
  resizable: [
    { style: ['display: flex', 'align-items: stretch'] },
    { part: '> [data-resizable-pane]', style: ['flex: 1 1 0'] },
    {
      at: "[orientation='horizontal']",
      style: ['flex-direction: column', 'height: calc(var(--sb-unit) * 64)'],
    },
  ],
  // The rows of both lists are data that a script sets.
  table: [],
  'virtual-list': [],
  'toggle-group': [],
  toggle: [],
};

/** A declaration whose room depends on `box-sizing`. */
const BOXED = /^(?:border|padding)/;

/**
 * The stylesheet for `elements` under a tag prefix. Space is reserved in the `statebloom.base` layer
 * with no specificity, so any rule of the application wins. A popup is hidden with an animation:
 * its values beat every normal declaration, and it ends by itself.
 */
export function preUpgradeStylesheet(elements: PreUpgradeElements, prefix: string): string {
  const reserved: string[] = [];
  const coarse = { any: [] as string[], main: [] as string[] };
  const wide = new Map<string, string[]>();
  const hidden: string[] = [];
  const narrow = new Map<string, { hidden: string[]; reserved: string[] }>();
  const narrowBelow = (width: string) => {
    let rules = narrow.get(width);
    if (rules === undefined) narrow.set(width, (rules = { reserved: [], hidden: [] }));
    return rules;
  };
  const wideFrom = (width: string) => {
    let rules = wide.get(width);
    if (rules === undefined) wide.set(width, (rules = []));
    return rules;
  };
  const hosts: string[] = [];
  for (const [name, rules] of Object.entries(elements)) {
    const tag = `${prefix}-${name}`;
    for (const rule of rules) {
      const host = `${tag}${rule.at ?? ''}:not(:defined)`;
      const below = rule.below === undefined ? undefined : narrowBelow(rule.below);
      if ('hide' in rule) {
        const part = rule.hide.replaceAll('{prefix}', prefix);
        (below?.hidden ?? hidden).push(part === '' ? host : `${host} ${part}`);
      } else {
        if (!hosts.includes(tag)) hosts.push(tag);
        const { part } = rule;
        // A pseudo-element cannot be inside `:where()`.
        const [, element = '', pseudo = ''] = /^(.*?)(::.*)?$/.exec(part ?? '')!;
        const target = element === '' ? host : `${host} ${element}`;
        const selector = `:where(${target}:not([hidden]))${pseudo}`;
        // The page sets no `box-sizing`, and the class that will is not there yet.
        const boxed = rule.style.some((line) => BOXED.test(line))
          ? [...new Set(['box-sizing: border-box', ...rule.style])]
          : rule.style;
        (
          below?.reserved ??
          (rule.from === undefined ? undefined : wideFrom(rule.from)) ??
          (rule.coarse ? coarse[rule.coarse === 'main' ? 'main' : 'any'] : reserved)
        ).push([`    ${selector} {`, ...boxed.map((line) => `      ${line};`), '    }'].join('\n'));
      }
    }
  }

  const blocks: string[] = [];
  if (hosts.length > 0) {
    const unit = [
      '    :where(',
      hosts.map((tag) => `      ${tag}:not(:defined)`).join(',\n'),
      '    ) {',
      '      --sb-unit: var(--spacing, 0.25rem);',
      '    }',
    ].join('\n');
    blocks.push(['  @layer statebloom.base {', [unit, ...reserved].join('\n\n'), '  }'].join('\n'));
  }
  for (const [query, rules] of [
    ['any-pointer: coarse', coarse.any],
    ['pointer: coarse', coarse.main],
    ...[...wide].map(([width, found]) => [`width >= ${width}`, found] as const),
  ] as const) {
    if (rules.length === 0) continue;
    blocks.push(
      [
        '  @layer statebloom.base {',
        `    @media (${query}) {`,
        rules.join('\n\n').replaceAll(/^(?=.)/gm, '  '),
        '    }',
        '  }',
      ].join('\n')
    );
  }
  const hide = (selectors: readonly string[]) =>
    [
      `  ${selectors.join(',\n  ')} {`,
      `    animation: sb-pre-upgrade-hide ${REVEAL_AFTER} step-end;`,
      '  }',
    ].join('\n');
  for (const [width, rules] of narrow) {
    const inside: string[] = [];
    if (rules.reserved.length > 0) {
      inside.push(['  @layer statebloom.base {', rules.reserved.join('\n\n'), '  }'].join('\n'));
    }
    if (rules.hidden.length > 0) inside.push(hide(rules.hidden));
    blocks.push(
      [
        `  @container (width < ${width}) {`,
        inside.join('\n\n').replaceAll(/^(?=.)/gm, '  '),
        '  }',
      ].join('\n')
    );
  }
  if (hidden.length > 0 || [...narrow.values()].some((rules) => rules.hidden.length > 0)) {
    if (hidden.length > 0) blocks.push(hide(hidden));
    // not-ui-text: CSS
    blocks.push(
      [
        '  @keyframes sb-pre-upgrade-hide {',
        '    from,',
        '    to {',
        '      position: absolute;',
        '      visibility: hidden;',
        '      overflow: hidden;',
        '      width: 1px;',
        '      height: 1px;',
        '      min-width: 0;',
        '      min-height: 0;',
        '      margin: 0;',
        '      padding: 0;',
        '      border-width: 0;',
        '    }',
        '  }',
      ].join('\n')
    );
  }
  // not-ui-text: CSS and its header comment
  return [
    '/*',
    ' * StateBloom: the page before its elements are defined. GENERATED FILE, DO NOT EDIT.',
    ' * Source: src/pre-upgrade.ts. No rule applies to a defined element, or with scripting off.',
    ' */',
    '@media (scripting: enabled) {',
    blocks.join('\n\n'),
    '}',
    '',
  ].join('\n');
}

/**
 * `@statebloom/view/pre-upgrade.css` for the elements registered under `prefix`, the value given to
 * `setTagPrefix`.
 */
export function preUpgradeCss(prefix = 'sb'): string {
  return preUpgradeStylesheet(VIEW_PRE_UPGRADE, prefix);
}
