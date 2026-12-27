// What each shipped component needs to be exercised by `component-spec.ts`: one entry per component,
// with the tags of a compound element (accordion, radio group, select, toggle group) in one entry.
// `coverage.json` lists the components, their parts and the events they declare; the type below makes
// a missing entry a compile error, and `check:component-elements` compares the list with the manifests.
import {
  defineAccordion,
  defineRadioGroup,
  defineResizable,
  defineTable,
  defineToggleGroup,
  defineVirtualList,
  registerIcons,
  svg,
  type VirtualListElement,
} from '@statebloom/view';
import {
  defineCombobox,
  defineCommand,
  defineContextMenu,
  defineMenu,
  defineMenubar,
  defineOverlay,
  definePopover,
  defineSelect,
  defineToaster,
  defineTooltip,
  toast,
} from '@statebloom/view/overlays';
import {
  defineAvatar,
  defineBadge,
  defineBreadcrumb,
  defineButton,
  defineCard,
  defineCheckbox,
  defineCheckboxGroup,
  defineDataList,
  defineDatePicker,
  defineEmptyState,
  defineErrorState,
  defineInput,
  defineInputOtp,
  defineItem,
  definePagination,
  defineProgress,
  defineRejectNotice,
  defineSkeleton,
  defineSlider,
  defineSparkline,
  defineSpinner,
  defineSwitch,
  defineSyncStatus,
  defineTabs,
  defineTextarea,
} from '@statebloom/ui';
import { defineDeclarativeForm } from '@statebloom/ui/forms';
import type coverage from './coverage.json';
import type { ElementNode, HostNode } from './types.js';

/** What the host sets, and what {@link ComponentCase.read} then answers. */
export interface ComponentState {
  readonly attributes?: Readonly<Record<string, string | true>>;
  /** Passed as the `configuration` property. */
  readonly configuration?: object;
  /** Other properties. */
  readonly properties?: Readonly<Record<string, unknown>>;
  readonly shows: string;
}

/** The hosts, by adapter name. */
export type HostName =
  | 'angular'
  | 'lit'
  | 'plain-dom'
  | 'preact'
  | 'react'
  | 'solid'
  | 'svelte'
  | 'vue';

export interface ComponentCase {
  /**
   * The user action behind the callback in the configuration, for a component whose callback has no
   * paired event. `report` below is what the case wires into the configuration.
   */
  readonly callback?: (element: HTMLElement) => void;
  /** Children the host renders. The nodes under `each` carry `data-item`. */
  readonly children?: readonly HostNode[];
  readonly define: () => void;
  /** The control that keeps focus while the host renders. */
  readonly focus?: string;
  /** What the user does before the host renders again, and how to see that it was kept. */
  readonly keeps?: {
    readonly change: (element: HTMLElement) => void;
    readonly read: (element: HTMLElement) => string;
  };
  /**
   * Hosts in which a render with equal input puts the host's value back over the user's change, with
   * the measured reason. The case then expects exactly that, so an entry that is out of date fails.
   */
  readonly overwrites?: Partial<Readonly<Record<HostName, string>>>;
  readonly read: (element: HTMLElement) => string;
  readonly states: (report: () => void) => readonly [ComponentState, ComponentState];
  /** The user action behind each event the host subscribes to: every declared one, at least. */
  readonly triggers?: Readonly<Record<string, (element: HTMLElement) => void>>;
}

const find = (root: ParentNode, selector: string): HTMLElement => {
  const found = root.querySelector<HTMLElement>(selector);
  if (found === null) throw new Error(`nothing matches ${selector}`);
  return found;
};
const text =
  (selector?: string) =>
  (element: HTMLElement): string =>
    (selector === undefined ? element : element.querySelector(selector))?.textContent?.trim() ?? '';
const attribute =
  (name: string, selector?: string) =>
  (element: HTMLElement): string =>
    (selector === undefined ? element : element.querySelector(selector))?.getAttribute(name) ?? '';
const property =
  (name: string, selector?: string) =>
  (element: HTMLElement): string =>
    String(Reflect.get(selector === undefined ? element : find(element, selector), name));
const click =
  (selector?: string) =>
  (element: HTMLElement): void =>
    (selector === undefined ? element : find(element, selector)).click();
/** A primary-button press on a grid row, which selects on `pointerup`. */
const pressRow =
  (rank: number) =>
  (element: HTMLElement): void => {
    const target = find(element, `[data-rowindex="${rank}"]`);
    for (const name of ['pointerdown', 'pointerup']) {
      target.dispatchEvent(
        new PointerEvent(name, { bubbles: true, button: 0, cancelable: true, isPrimary: true })
      );
    }
  };
const press =
  (key: string, selector: string, shiftKey = false) =>
  (element: HTMLElement): void => {
    const code = key === ' ' ? 'Space' : key;
    const target = find(element, selector);
    target.dispatchEvent(
      new KeyboardEvent('keydown', { bubbles: true, cancelable: true, code, key, shiftKey })
    );
    target.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true, code, key }));
  };
const type =
  (value: string, selector = 'input, textarea') =>
  (element: HTMLElement): void => {
    const control = find(element, selector) as HTMLInputElement;
    control.value = value;
    control.dispatchEvent(
      new InputEvent('input', { bubbles: true, data: value, inputType: 'insertText' })
    );
  };

/** Type, then leave the field, as far as a synthetic event can. */
const commit =
  (value: string) =>
  (element: HTMLElement): void => {
    type(value)(element);
    find(element, 'input, textarea').dispatchEvent(new Event('change', { bubbles: true }));
  };
/** The triggers of a value control: one user action for `input`, one for `change`. */
const valueTriggers = (
  input: (element: HTMLElement) => void,
  change: (element: HTMLElement) => void = input
): NonNullable<ComponentCase['triggers']> => ({ change, input });
/** Each action after the other. */
const then =
  (...actions: ReadonlyArray<(element: HTMLElement) => void>) =>
  (element: HTMLElement): void => {
    for (const action of actions) action(element);
  };

const node = (
  tag: string,
  attributes: Readonly<Record<string, string | true>>,
  content?: string | readonly HostNode[]
): ElementNode => ({
  attributes,
  tag,
  ...(typeof content === 'string' ? { text: content } : { children: content ?? [] }),
});
/** One node per host item, marked for the case to find. */
const each = (
  tag: string,
  attributes: Readonly<Record<string, string | true>>,
  content: string | readonly HostNode[] = '{item}'
): HostNode => ({ each: node(tag, { 'data-item': '{item}', ...attributes }, content) });

/** A trigger and a popup of items, as `sb-menu` and `sb-context-menu` name them. */
const menuChildren = (prefix: string): readonly HostNode[] => [
  node('button', { [`data-${prefix}-trigger`]: true, type: 'button' }, 'Actions'),
  node('div', { [`data-${prefix}-content`]: true }, [
    each('button', { [`data-${prefix}-item`]: true, type: 'button' }),
  ]),
];
/** Two states that differ in an attribute, for an element without properties of its own. */
const labelled = (): readonly [ComponentState, ComponentState] => [
  { attributes: { 'aria-label': 'First' }, shows: 'First' },
  { attributes: { 'aria-label': 'Second' }, shows: 'Second' },
];

const PREACT_VALUE: ComponentCase['overwrites'] = {
  preact:
    'Preact compares a `value` prop with the DOM property on every render and writes it when they ' +
    "differ, as for an input. Pass the `value` attribute for an initial value, or keep the user's " +
    'choice in state from `change`.',
};

interface Task {
  readonly id: string;
  readonly status: string;
}
const TASKS: readonly Task[] = Array.from({ length: 60 }, (_, i) => ({
  id: `t${i}`,
  status: 'open',
}));
const gridConfiguration = {
  columns: [
    { cell: (row: Task) => row.id, header: 'Task', key: 'id', sortable: true },
    {
      cell: (row: Task) => row.status,
      edit: {
        options: [
          { label: 'Open', value: 'open' },
          { label: 'Done', value: 'done' },
        ],
        value: (row: Task) => row.status,
      },
      header: 'Status',
      key: 'status',
    },
  ],
  keymap: { preview: { key: 'Space' } },
  multiselectable: true,
  rowHeight: 20,
  rowId: (row: Task) => row.id,
  rows: TASKS,
  viewportHeight: 100,
};
const row = (rank: number): string => `[data-rowindex="${rank}"]`;
const gridTriggers: NonNullable<ComponentCase['triggers']> = {
  'cursor-change': pressRow(1),
  'edit-commit': (element) => {
    (element as VirtualListElement).beginEdit('status');
    const editor = find(element, 'select') as HTMLSelectElement;
    editor.value = 'done';
    editor.dispatchEvent(new Event('change', { bubbles: true }));
    press('Enter', 'select')(element);
  },
  'row-activate': pressRow(2),
  'row-preview': press(' ', '[role="grid"]'),
  'selection-change': press('ArrowDown', '[role="grid"]', true),
  'window-change': (element) => {
    element.style.height = '100px'; // an adopter's stylesheet
    find(element, '[role="grid"]').scrollTop = 600;
  },
};
const grid = (define: () => void, name: 'caption' | 'label'): ComponentCase => ({
  define,
  focus: '[role="grid"]',
  // The cursor and the selection the user made.
  keeps: {
    change: pressRow(2),
    read: (element) =>
      [...element.querySelectorAll('[aria-selected="true"], [data-cursor]')]
        .map((cell) => cell.getAttribute('data-rowindex'))
        .join(),
  },
  read: (element) =>
    `${attribute('aria-label', '[role="grid"]')(element)}: ${text(row(0))(element)}`,
  states: () => [
    { configuration: { ...gridConfiguration, [name]: 'Tasks' }, shows: 'Tasks: t0open' },
    {
      configuration: {
        ...gridConfiguration,
        [name]: 'Work',
        rows: TASKS.with(0, { id: 't0', status: 'done' }),
      },
      shows: 'Work: t0done',
    },
  ],
  triggers:
    name === 'caption'
      ? { ...gridTriggers, 'sort-change': click('[role="columnheader"][aria-sort]') }
      : gridTriggers,
});

/** A control whose callback has no event, with a label the host changes. */
const labelledControl = (
  define: () => void,
  configuration: object,
  callbackName: string,
  control: string,
  triggers: NonNullable<ComponentCase['triggers']>,
  keeps?: ComponentCase['keeps']
): ComponentCase => ({
  define,
  triggers,
  focus: control,
  ...(keeps && { keeps }),
  read: (element) => (text()(element).includes('Second') ? 'Second' : text()(element).slice(0, 5)),
  states: (report) => [
    { configuration: { ...configuration, [callbackName]: report, label: 'First' }, shows: 'First' },
    {
      configuration: { ...configuration, [callbackName]: report, label: 'Second' },
      shows: 'Second',
    },
  ],
});
/** A form control with a label the host changes. */
const field = (
  define: () => void,
  control: string,
  triggers: NonNullable<ComponentCase['triggers']>,
  keeps: NonNullable<ComponentCase['keeps']>,
  properties: Readonly<Record<string, unknown>> = {}
): ComponentCase => ({
  define,
  focus: control,
  keeps,
  read: text('label'),
  states: () => [
    {
      attributes: { name: 'field' },
      properties: { ...properties, label: 'First' },
      shows: 'First',
    },
    {
      attributes: { name: 'field' },
      properties: { ...properties, label: 'Second' },
      shows: 'Second',
    },
  ],
  triggers,
});
/** A component that only shows what it is given. */
const shown = (
  define: () => void,
  read: (element: HTMLElement) => string,
  first: readonly [object, string],
  second: readonly [object, string],
  extra: Partial<ComponentCase> = {}
): ComponentCase => ({
  define,
  read,
  states: () => [
    { configuration: first[0], shows: first[1] },
    { configuration: second[0], shows: second[1] },
  ],
  ...extra,
});

const noop = (): void => {};

export const COMPONENTS: Readonly<Record<keyof typeof coverage, ComponentCase>> = {
  'sb-accordion': {
    children: [
      each('sb-accordion-item', { value: '{item}' }, [
        node('sb-accordion-trigger', {}, 'About {item}'),
        node('sb-accordion-panel', {}, 'Text of {item}'),
      ]),
    ],
    define: () => defineAccordion(),
    focus: '[data-item="a"] sb-accordion-trigger',
    keeps: {
      change: click('[data-item="b"] sb-accordion-trigger'),
      read: attribute('aria-expanded', '[data-item="b"] sb-accordion-trigger'),
    },
    overwrites: PREACT_VALUE,
    read: property('value'),
    states: () => [
      { attributes: { collapsible: true, type: 'single' }, properties: { value: 'a' }, shows: 'a' },
      { attributes: { collapsible: true, type: 'single' }, properties: { value: '' }, shows: '' },
    ],
    triggers: valueTriggers(click('[data-item="c"] sb-accordion-trigger')),
  },
  'sb-avatar': shown(
    defineAvatar,
    text(),
    [{ alt: 'Ada', initials: 'AL' }, 'AL'],
    [{ alt: 'Grace', initials: 'GH' }, 'GH']
  ),
  'sb-badge': shown(
    defineBadge,
    attribute('aria-label'),
    [{ ariaLabel: '3 unread' }, '3 unread'],
    [{ ariaLabel: '4 unread' }, '4 unread'],
    { children: [each('span', {})] }
  ),
  'sb-breadcrumb': shown(
    defineBreadcrumb,
    text('[aria-current]'),
    [{ items: [{ href: '#h', label: 'Home' }, { label: 'Reports' }], label: 'Path' }, 'Reports'],
    [{ items: [{ href: '#h', label: 'Home' }, { label: 'Users' }], label: 'Path' }, 'Users'],
    { focus: 'a' }
  ),
  // The host's own button, whose children the host changes too.
  'sb-button': {
    children: [node('button', { type: 'button' }, [each('span', {})])],
    define: defineButton,
    focus: 'button',
    read: (element) =>
      find(element, 'button').classList.contains('bg-info-strong') ? 'info' : 'warning',
    states: () => [
      { properties: { tone: 'info' }, shows: 'info' },
      { properties: { tone: 'warning' }, shows: 'warning' },
    ],
    triggers: { click: click('button') },
  },
  'sb-card': shown(
    defineCard,
    attribute('data-testid'),
    [{ testId: 'plan' }, 'plan'],
    [{ testId: 'bill' }, 'bill'],
    { children: [each('p', {})] }
  ),
  // The host's `disabled` binding: on at mount, off after an update. No `focus`, which a disabled
  // control cannot take; `sb-switch` covers focus.
  'sb-checkbox': {
    define: defineCheckbox,
    read: (element) => String(element.querySelector('[role="checkbox"]')?.hasAttribute('disabled')),
    states: (report) => {
      const state = (disabled: boolean): ComponentState => ({
        configuration: { checked: false, label: 'Done', onChange: report },
        properties: { disabled },
        shows: String(disabled),
      });
      return [state(true), state(false)];
    },
    triggers: valueTriggers(click('[role="checkbox"]')),
  },
  'sb-checkbox-group': {
    define: defineCheckboxGroup,
    focus: '[role="checkbox"]',
    read: text('legend'),
    states: (report) => [
      {
        configuration: {
          items: [{ checked: false, label: 'Mail', value: 'mail' }],
          label: 'Channels',
          onChange: report,
        },
        shows: 'Channels',
      },
      {
        configuration: {
          items: [{ checked: false, label: 'Mail', value: 'mail' }],
          label: 'Notify me',
          onChange: report,
        },
        shows: 'Notify me',
      },
    ],
    triggers: valueTriggers(click('[role="checkbox"]')),
  },
  'sb-combobox': labelledControl(
    defineCombobox,
    {
      options: [
        { label: 'Ada', value: 'ada' },
        { label: 'Bea', value: 'bea' },
      ],
    },
    'onChange',
    '[role="combobox"]',
    valueTriggers(
      then(type('Be', '[role="combobox"]'), click('[role="option"]')),
      then(type('Ad', '[role="combobox"]'), click('[role="option"]'))
    ),
    { change: type('Ad', '[role="combobox"]'), read: property('value', '[role="combobox"]') }
  ),
  'sb-command': {
    callback: click('[role="gridcell"]'),
    define: defineCommand,
    focus: 'input',
    keeps: { change: type('op', 'input'), read: property('value', 'input') },
    read: attribute('aria-label', 'input'),
    states: (report) =>
      ['Commands', 'Actions'].map((label) => ({
        configuration: { items: [{ id: 'open', label: 'Open', run: report }], label },
        shows: label,
      })) as unknown as readonly [ComponentState, ComponentState],
  },
  'sb-context-menu': {
    children: menuChildren('context-menu'),
    define: () => defineContextMenu(),
    focus: '[data-context-menu-trigger]',
    keeps: {
      change: (element) =>
        find(element, '[data-context-menu-trigger]').dispatchEvent(
          new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 })
        ),
      read: attribute('data-state', '[data-context-menu-content]'),
    },
    read: attribute('aria-label'),
    states: labelled,
  },
  'sb-data-list': shown(
    defineDataList,
    text('dd'),
    [{ items: [{ term: 'Owner', values: ['Ada'] }] }, 'Ada'],
    [{ items: [{ term: 'Owner', values: ['Grace'] }] }, 'Grace']
  ),
  'sb-date-picker': labelledControl(
    () => {
      const glyph = svg`<path d="M5 12h14" />`;
      registerIcons({ ArrowLeft: glyph, ArrowRight: glyph, Calendar: glyph });
      defineDatePicker();
    },
    { value: '2026-01-02' },
    'onChange',
    '[data-dp-trigger]',
    valueTriggers(
      then(click('[data-dp-trigger]'), click('[data-date="2026-01-15"]')),
      then(click('[data-dp-trigger]'), click('[data-date="2026-01-16"]'))
    ),
    { change: click('[data-dp-trigger]'), read: attribute('aria-expanded', '[data-dp-trigger]') }
  ),
  'sb-declarative-form': {
    callback: (element) =>
      [...element.querySelectorAll('button')]
        .find((button) => button.textContent.trim() === 'Cancel')!
        .click(),
    define: defineDeclarativeForm,
    focus: 'input',
    keeps: { change: type('Ada', 'input'), read: property('value', 'input') },
    read: (element) => (text()(element).includes('Surname') ? 'Surname' : 'Name'),
    states: (report) =>
      ['Name', 'Surname'].map((label) => ({
        configuration: {
          cancelLabel: 'Cancel',
          fields: [{ kind: 'input', label, name: 'name' }],
          initialValues: { name: '' },
          onCancel: report,
          onCommit: noop,
          parse: (data: unknown) => ({ data, success: true }),
          submitLabel: 'Save',
          title: 'Edit',
        },
        shows: label,
      })) as unknown as readonly [ComponentState, ComponentState],
  },
  'sb-empty-state': shown(
    defineEmptyState,
    text('h3'),
    [{ title: 'No members' }, 'No members'],
    [{ title: 'No matches' }, 'No matches']
  ),
  'sb-error-state': {
    callback: click('button'),
    define: defineErrorState,
    focus: 'button',
    read: (element) => (text()(element).includes('Save') ? 'Save failed' : 'Load failed'),
    states: (report) => [
      {
        configuration: { action: { label: 'Retry', onActivate: report }, message: 'Load failed' },
        shows: 'Load failed',
      },
      {
        configuration: { action: { label: 'Retry', onActivate: report }, message: 'Save failed' },
        shows: 'Save failed',
      },
    ],
    triggers: { 'error-state-action': click('button') },
  },
  'sb-input': field(defineInput, 'input', valueTriggers(type('Bergen'), commit('Tromso')), {
    change: type('Oslo'),
    read: property('value', 'input'),
  }),
  'sb-input-otp': labelledControl(
    defineInputOtp,
    {},
    'onInput',
    'input',
    valueTriggers(type('123'), commit('456')),
    { change: type('12'), read: property('value', 'input') }
  ),
  'sb-item': shown(
    defineItem,
    text(),
    [{ title: 'Report' }, 'Report'],
    [{ title: 'Invoice' }, 'Invoice']
  ),
  'sb-menu': {
    children: menuChildren('menu'),
    define: () => defineMenu(),
    focus: '[data-menu-trigger]',
    keeps: {
      change: click('[data-menu-trigger]'),
      read: attribute('data-state', '[data-menu-content]'),
    },
    read: attribute('aria-label'),
    states: labelled,
  },
  'sb-menubar': {
    children: [
      node('button', { 'data-menubar-item': true, type: 'button' }, 'File'),
      node('div', { 'data-menu-content': true }, [
        each('button', { 'data-menu-item': true, type: 'button' }),
      ]),
    ],
    define: () => defineMenubar(),
    focus: '[data-menubar-item]',
    keeps: {
      change: click('[data-menubar-item]'),
      read: attribute('aria-expanded', '[data-menubar-item]'),
    },
    read: attribute('aria-label'),
    states: labelled,
  },
  'sb-overlay': {
    callback: noop, // counted with the event below: closing calls `onClose` once
    define: () => defineOverlay(),
    focus: '[data-overlay-close]',
    read: text('h2'),
    states: (report) =>
      ['Edit city', 'Edit town'].map((title) => ({
        configuration: { content: document.createElement('p'), onClose: report, title },
        shows: title,
      })) as unknown as readonly [ComponentState, ComponentState],
    triggers: { 'overlay-close': click('[data-overlay-close]') },
  },
  'sb-pagination': {
    callback: click('[aria-current="page"] ~ button, li:last-child button, button:last-of-type'),
    define: definePagination,
    focus: 'button:not([disabled])',
    read: attribute('aria-current', '[aria-label*="2"]'),
    states: (report) => [
      { configuration: { onPageChange: report, page: 1, pageCount: 4 }, shows: '' },
      { configuration: { onPageChange: report, page: 2, pageCount: 4 }, shows: 'page' },
    ],
    triggers: { 'page-change': click('[aria-label*="3"]') },
  },
  'sb-popover': {
    children: [
      node('button', { 'data-popover-trigger': true, type: 'button' }, 'Share'),
      node('div', { 'aria-label': 'Share', 'data-popover-content': true, role: 'dialog' }, [
        each('button', { type: 'button' }),
      ]),
    ],
    define: () => definePopover(),
    focus: '[data-popover-trigger]',
    keeps: {
      change: click('[data-popover-trigger]'),
      read: attribute('aria-expanded', '[data-popover-trigger]'),
    },
    read: property('align'),
    states: () => [
      { properties: { align: 'start' }, shows: 'start' },
      { properties: { align: 'end' }, shows: 'end' },
    ],
  },
  'sb-progress': shown(
    defineProgress,
    attribute('aria-valuenow', '[role="progressbar"]'),
    [{ label: 'Upload', value: 30 }, '30'],
    [{ label: 'Upload', value: 60 }, '60']
  ),
  'sb-radio-group': {
    children: [each('sb-radio', { value: '{item}' })],
    define: () => defineRadioGroup(),
    focus: '[data-item="a"]',
    keeps: { change: click('[data-item="a"]'), read: attribute('aria-checked', '[data-item="a"]') },
    overwrites: PREACT_VALUE,
    read: property('value'),
    states: () => [
      { attributes: { 'aria-label': 'Plan' }, properties: { value: 'b' }, shows: 'b' },
      { attributes: { 'aria-label': 'Plan' }, properties: { value: '' }, shows: '' },
    ],
    triggers: valueTriggers(click('[data-item="c"]'), click('[data-item="a"]')),
  },
  'sb-reject-notice': {
    callback: (element) =>
      [...element.querySelectorAll('button')]
        .find((button) => /retry/i.test(button.textContent))!
        .click(),
    define: defineRejectNotice,
    focus: 'button',
    read: (element) => String(element.querySelectorAll('[data-reject-id]').length),
    states: (report) => {
      const store = { acknowledgeReject: noop };
      return [
        { configuration: { reapply: report, rejects: [{ intentId: 'a' }], store }, shows: '1' },
        {
          configuration: {
            reapply: report,
            rejects: [{ intentId: 'a' }, { intentId: 'b' }],
            store,
          },
          shows: '2',
        },
      ];
    },
  },
  'sb-resizable': {
    children: [
      node('div', { 'data-resizable-pane': true }, [each('p', {})]),
      node('div', { 'data-resizable-handle': true }),
      node('div', { 'data-resizable-pane': true }, 'Message'),
    ],
    define: () => defineResizable(),
    focus: '[data-resizable-handle]',
    keeps: {
      change: press('ArrowRight', '[data-resizable-handle]'),
      read: attribute('aria-valuenow', '[data-resizable-handle]'),
    },
    read: attribute('aria-valuemax', '[data-resizable-handle]'),
    states: () => [
      { attributes: { 'aria-label': 'Folders', max: '70' }, shows: '70' },
      { attributes: { 'aria-label': 'Folders', max: '80' }, shows: '80' },
    ],
    triggers: valueTriggers(press('ArrowRight', '[data-resizable-handle]')),
  },
  'sb-select': {
    children: [
      node('sb-select-trigger', { 'aria-label': 'City' }, 'Choose'),
      node('sb-select-content', { 'aria-label': 'City' }, [
        each('sb-select-item', { value: '{item}' }),
      ]),
    ],
    define: () => defineSelect(),
    focus: 'sb-select-trigger',
    keeps: {
      change: click('[data-item="b"]'),
      read: attribute('aria-selected', '[data-item="b"]'),
    },
    overwrites: PREACT_VALUE,
    read: property('value'),
    states: () => [
      { attributes: { name: 'city' }, properties: { value: 'a' }, shows: 'a' },
      { attributes: { name: 'city' }, properties: { value: '' }, shows: '' },
    ],
    triggers: valueTriggers(
      then(click('sb-select-trigger'), click('[data-item="c"]')),
      then(click('sb-select-trigger'), click('[data-item="a"]'))
    ),
  },
  'sb-skeleton': shown(
    defineSkeleton,
    (element) => String(element.innerHTML.includes('w-10')),
    [{ shape: 'block' }, 'false'],
    [{ shape: 'circle' }, 'true']
  ),
  'sb-slider': labelledControl(
    defineSlider,
    { max: 9, min: 0, value: 4 }, // `value` is controlled, so there is no change of the user's to keep
    'onChange',
    '[role="slider"]',
    valueTriggers(press('ArrowRight', '[role="slider"]'))
  ),
  'sb-sparkline': shown(
    defineSparkline,
    attribute('aria-label', 'svg'),
    [{ color: 'red', data: [1, 2], label: 'Rising' }, 'Rising'],
    [{ color: 'red', data: [2, 1], label: 'Falling' }, 'Falling']
  ),
  'sb-spinner': shown(
    defineSpinner,
    (element) => (element.innerHTML.includes('Loading files') ? 'files' : 'mail'),
    [{ label: 'Loading mail' }, 'mail'],
    [{ label: 'Loading files' }, 'files']
  ),
  'sb-switch': field(defineSwitch, '[role="switch"]', valueTriggers(click('[role="switch"]')), {
    change: click('[role="switch"]'),
    read: attribute('aria-checked', '[role="switch"]'),
  }),
  'sb-sync-status': shown(
    defineSyncStatus,
    text('p'),
    [{ online: true, pending: 1 }, 'Saving 1 change.'],
    [{ online: true, pending: 2 }, 'Saving 2 changes.']
  ),
  'sb-table': grid(() => defineTable(), 'caption'),
  'sb-tabs': {
    define: defineTabs,
    focus: '[role="tab"]',
    read: text('[role="tab"]'),
    states: (report) =>
      ['Files', 'Folders'].map((content) => ({
        configuration: {
          ariaLabel: 'Views',
          onChange: report,
          selected: 'a',
          tabs: [
            { content, value: 'a' },
            { content: 'Mail', value: 'b' },
          ],
        },
        shows: content,
      })) as unknown as readonly [ComponentState, ComponentState],
    triggers: valueTriggers(click('[data-tab-value="a"]'), click('[data-tab-value="b"]')),
  },
  'sb-textarea': field(defineTextarea, 'textarea', valueTriggers(type('More'), commit('Less')), {
    change: type('Notes'),
    read: property('value', 'textarea'),
  }),
  'sb-toaster': {
    define: () => defineToaster(),
    keeps: {
      change: () => void toast.success('Saved', { persistent: true }),
      read: (element) => String(text()(element).includes('Saved')),
    },
    read: attribute('duration'),
    states: () => [
      { attributes: { duration: '5000' }, shows: '5000' },
      { attributes: { duration: '6000' }, shows: '6000' },
    ],
  },
  'sb-toggle-group': {
    children: [each('sb-toggle', { value: '{item}' })],
    define: () => defineToggleGroup(),
    focus: '[data-item="a"]',
    keeps: { change: click('[data-item="a"]'), read: attribute('aria-pressed', '[data-item="a"]') },
    overwrites: PREACT_VALUE,
    read: property('value'),
    states: () => [
      {
        attributes: { 'aria-label': 'Range', orientation: 'horizontal', type: 'single' },
        properties: { value: 'b' },
        shows: 'b',
      },
      {
        attributes: { 'aria-label': 'Range', orientation: 'horizontal', type: 'single' },
        properties: { value: '' },
        shows: '',
      },
    ],
    triggers: valueTriggers(click('[data-item="c"]')),
  },
  'sb-tooltip': {
    children: [
      node('button', { 'data-tooltip-trigger': true, type: 'button' }, 'Save'),
      node('div', { 'data-tooltip-content': true }, [each('span', {})]),
    ],
    define: () => defineTooltip(),
    focus: '[data-tooltip-trigger]',
    keeps: {
      change: press('Escape', '[data-tooltip-trigger]'),
      read: attribute('data-state', '[data-tooltip-content]'),
    },
    read: property('placement'),
    states: () => [
      { properties: { placement: 'top' }, shows: 'top' },
      { properties: { placement: 'bottom' }, shows: 'bottom' },
    ],
  },
  'sb-virtual-list': grid(() => defineVirtualList(), 'label'),
};
