// The optional stylesheet for the time before the elements are defined, and for a page whose
// scripts fail (ADR-0017). This module is the source of `pre-upgrade.css`; it has no imports, so
// Node can run it to write the sheet for another tag prefix.

/** One rule for an element that is not defined yet. `at` narrows the host, as in `[size='sm']`, and
 * `part` names what the rule styles inside it, as in `> [data-card-body]`. */
export type PreUpgradeRule =
  /** Declarations on the host or on a `part` of it: the space the element will take. `coarse`: only
   * with a coarse pointer. */
  | {
      readonly at?: string;
      readonly coarse?: true;
      readonly part?: string;
      readonly style: readonly string[];
    }
  /** A popup the author wrote inside the host, or with `''` the host itself, to keep out of sight. */
  | { readonly at?: string; readonly hide: string };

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

/** The elements of `@statebloom/view`. */
export const VIEW_PRE_UPGRADE: PreUpgradeElements = {
  // The accordion, select, radio group and toggle parts are tags the author styles; being defined
  // adds nothing that changes their size.
  accordion: [],
  'accordion-item': [],
  'accordion-trigger': [],
  // CSS cannot tell which panel is open, and a closed one holds text a person can read.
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
  'context-menu': [{ hide: '[data-context-menu-content]' }, { hide: '[data-menu-content]' }],
  menu: [{ hide: '[data-menu-content]' }],
  menubar: [{ hide: '[data-menu-content]' }],
  // It renders its own closed dialog: there is nothing to hide and no space to keep.
  overlay: [],
  popover: [{ hide: '[data-popover-content]' }],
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
  // Its size depends on the panes and on the page.
  resizable: [],
  // The rows of both lists are data that a script sets.
  table: [],
  'virtual-list': [],
  'toggle-group': [],
  toggle: [],
};

/**
 * The stylesheet for `elements` under a tag prefix. Space is reserved in the `statebloom.base` layer
 * with no specificity, so any rule of the application wins. A popup is hidden with an animation:
 * its values beat every normal declaration, and it ends by itself.
 */
export function preUpgradeStylesheet(elements: PreUpgradeElements, prefix: string): string {
  const reserved: string[] = [];
  const coarse: string[] = [];
  const hidden: string[] = [];
  const hosts: string[] = [];
  for (const [name, rules] of Object.entries(elements)) {
    const tag = `${prefix}-${name}`;
    for (const rule of rules) {
      const host = `${tag}${rule.at ?? ''}:not(:defined)`;
      if ('hide' in rule) {
        hidden.push(rule.hide === '' ? host : `${host} ${rule.hide}`);
      } else {
        if (!hosts.includes(tag)) hosts.push(tag);
        (rule.coarse ? coarse : reserved).push(
          [
            rule.part === undefined
              ? `    :where(${host}:not([hidden])) {`
              : `    :where(${host} ${rule.part}:not([hidden])) {`,
            ...rule.style.map((line) => `      ${line};`),
            '    }',
          ].join('\n')
        );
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
  if (coarse.length > 0) {
    blocks.push(
      [
        '  @layer statebloom.base {',
        '    @media (any-pointer: coarse) {',
        coarse.join('\n\n').replaceAll(/^(?=.)/gm, '  '),
        '    }',
        '  }',
      ].join('\n')
    );
  }
  if (hidden.length > 0) {
    // not-ui-text: CSS
    blocks.push(
      [
        `  ${hidden.join(',\n  ')} {`,
        `    animation: sb-pre-upgrade-hide ${REVEAL_AFTER} step-end;`,
        '  }',
        '',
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
 * `configureTagPrefix`.
 */
export function preUpgradeCss(prefix = 'sb'): string {
  return preUpgradeStylesheet(VIEW_PRE_UPGRADE, prefix);
}
