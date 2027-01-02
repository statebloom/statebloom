// What each shipped component needs to be exercised by `component-spec.ts`: one entry per component,
// with the tags of a compound element (accordion, radio group, select) in one entry. A toggle is a
// control on its own too, so it and the toggle group each have one.
// `coverage.json` lists the components, their parts and the events they declare; the type below makes
// a missing entry a compile error, and `check:component-elements` compares the list with the manifests.
import {
  defineAccordion,
  defineRadioGroup,
  defineResizable,
  defineToggleGroup,
} from '@statebloom/view/primitives';
import { defineReorderList } from '@statebloom/view/reorder-list';
import { enableReorderableRows } from '@statebloom/view/reorderable-rows';
import { defineTable } from '@statebloom/view/table';
import { defineVirtualList, type VirtualListElement } from '@statebloom/view/virtual-list';
import {
  defineCombobox,
  defineCommand,
  defineContextMenu,
  defineMenu,
  defineMenubar,
  defineDialog,
  definePopover,
  defineSelect,
  defineToaster,
  defineTooltip,
  toast,
} from '@statebloom/view/overlays';
import {
  defineAppShell,
  defineAvatar,
  defineBadge,
  defineBreadcrumb,
  defineButton,
  defineCallout,
  defineCard,
  defineCheckbox,
  defineCheckboxGroup,
  defineConflictNotice,
  defineDataList,
  defineDatePicker,
  defineEmptyState,
  defineErrorState,
  defineInput,
  defineFileInput,
  defineOtpInput,
  defineItem,
  defineNumberInput,
  definePagination,
  defineProgress,
  defineRejectNotice,
  defineSideNav,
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
   * The user action behind a function the case passes in, for one that has no paired event. `report`
   * below is that function.
   */
  readonly callback?: (element: HTMLElement) => void;
  /** Children the host renders. The nodes under `each` carry `data-item`. */
  readonly children?: readonly HostNode[];
  readonly define: () => void;
  /** The control that keeps focus while the host renders: a descendant, or the element itself. */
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
  readonly triggers?: Readonly<Record<string, (element: HTMLElement) => Promise<void> | void>>;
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
/** A choice in a file dialog, which no script can open. */
const choose =
  (name: string) =>
  (element: HTMLElement): void => {
    const input = find(element, 'input') as HTMLInputElement;
    const transfer = new DataTransfer();
    transfer.items.add(new File(['text'], name));
    input.files = transfer.files;
    for (const type of ['input', 'change']) input.dispatchEvent(new Event(type, { bubbles: true }));
  };
/** The triggers of a value control: one user action for `input`, one for `change`. */
const valueTriggers = (
  input: (element: HTMLElement) => void,
  change: (element: HTMLElement) => void = input
): NonNullable<ComponentCase['triggers']> => ({ change, input });
/** One action after another. What the first changes is drawn before the next one looks for it. */
const then =
  (...actions: ReadonlyArray<(element: HTMLElement) => void>) =>
  async (element: HTMLElement): Promise<void> => {
    for (const action of actions) {
      action(element);
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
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
const menuChildren = (
  prefix: string,
  content: Readonly<Record<string, string>> = {}
): readonly HostNode[] => [
  node('button', { [`data-${prefix}-trigger`]: true, type: 'button' }, 'Actions'),
  node('div', { ...content, [`data-${prefix}-content`]: true }, [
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
    'choice in state from the event that reports it.',
};

interface Task {
  readonly id: string;
  readonly status: string;
}
const TASKS: readonly Task[] = Array.from({ length: 60 }, (_, i) => ({
  id: `t${i}`,
  status: 'open',
}));
const gridOptions = {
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
  reorderColumn: true,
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
  'item-move': (element) => {
    // Sorted, no row moves.
    Object.assign(element, { sort: null });
    (element as VirtualListElement).selectIndex(0);
    find(element, '[role="grid"]').dispatchEvent(
      new KeyboardEvent('keydown', {
        altKey: true,
        bubbles: true,
        cancelable: true,
        key: 'ArrowDown',
      })
    );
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
  define: () => {
    enableReorderableRows();
    define();
  },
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
    { properties: { ...gridOptions, [name]: 'Tasks' }, shows: 'Tasks: t0open' },
    {
      properties: {
        ...gridOptions,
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
  first: readonly [Readonly<Record<string, unknown>>, string],
  second: readonly [Readonly<Record<string, unknown>>, string],
  extra: Partial<ComponentCase> = {}
): ComponentCase => ({
  define,
  read,
  states: () => [
    { properties: first[0], shows: first[1] },
    { properties: second[0], shows: second[1] },
  ],
  ...extra,
});

const noop = (): void => {};
const COMMANDS = [{ id: 'open', label: 'Open' }];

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
      { attributes: { collapsible: true }, properties: { value: 'a' }, shows: 'a' },
      { attributes: { collapsible: true }, properties: { value: '' }, shows: '' },
    ],
    triggers: { 'open-change': click('[data-item="c"] sb-accordion-trigger') },
  },
  'sb-app-shell': shown(
    defineAppShell,
    attribute('data-testid'),
    [{ testId: 'shell' }, 'shell'],
    [{ testId: 'frame' }, 'frame'],
    {
      children: [
        node('header', {}, 'Acme'),
        node('nav', { 'aria-label': 'Main' }, [each('a', { href: '#page' })]),
        node('section', {}, 'Page'),
      ],
    }
  ),
  'sb-avatar': shown(
    defineAvatar,
    text(),
    [{ alt: 'Ada', initials: 'AL' }, 'AL'],
    [{ alt: 'Grace', initials: 'GH' }, 'GH']
  ),
  'sb-badge': shown(
    defineBadge,
    attribute('aria-label'),
    [{ label: '3 unread' }, '3 unread'],
    [{ label: '4 unread' }, '4 unread'],
    { children: [each('span', {})] }
  ),
  'sb-breadcrumb': shown(
    defineBreadcrumb,
    text('[aria-current]'),
    [{ items: [{ href: '#h', label: 'Home' }, { label: 'Reports' }], label: 'Path' }, 'Reports'],
    [{ items: [{ href: '#h', label: 'Home' }, { label: 'Users' }], label: 'Path' }, 'Users'],
    {
      focus: 'a',
      triggers: {
        'item-activate': (element) => {
          // Cancelled, so that the crumb is not followed.
          element.addEventListener('item-activate', (event) => event.preventDefault(), {
            once: true,
          });
          find(element, 'a').click();
        },
      },
    }
  ),
  // The host's own button, whose children the host changes too.
  'sb-button': {
    children: [node('button', { type: 'button' }, [each('span', {})])],
    define: defineButton,
    focus: 'button',
    read: (element) =>
      find(element, 'button').classList.contains('sb:bg-info-strong') ? 'info' : 'warning',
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
  'sb-callout': shown(
    defineCallout,
    text('[data-callout-text]:not(span)'),
    [{ dismissible: true, heading: 'Saved' }, 'Saved'],
    [{ dismissible: true, heading: 'Not saved' }, 'Not saved'],
    { focus: 'button', triggers: { dismiss: click('button') } }
  ),
  'sb-checkbox': {
    define: defineCheckbox,
    read: (element) => String(element.querySelector('[role="checkbox"]')?.hasAttribute('disabled')),
    states: () => {
      const state = (disabled: boolean): ComponentState => ({
        properties: { disabled, label: 'Done' },
        shows: String(disabled),
      });
      return [state(true), state(false)];
    },
    triggers: valueTriggers(click('[role="checkbox"]')),
  },
  'sb-checkbox-group': {
    ...field(
      defineCheckboxGroup,
      '[role="checkbox"]',
      valueTriggers(click('[role="checkbox"]')),
      { change: click('[role="checkbox"]'), read: attribute('aria-checked', '[role="checkbox"]') },
      { items: [{ label: 'Mail', value: 'mail' }] }
    ),
    read: text('legend'),
  },
  'sb-combobox': field(
    defineCombobox,
    '[role="combobox"]',
    valueTriggers(
      then(type('Be', '[role="combobox"]'), click('[role="option"]')),
      then(type('Ad', '[role="combobox"]'), click('[role="option"]'))
    ),
    { change: type('Ad', '[role="combobox"]'), read: property('value', '[role="combobox"]') },
    {
      options: [
        { label: 'Ada', value: 'ada' },
        { label: 'Bea', value: 'bea' },
      ],
    }
  ),
  'sb-command': {
    ...shown(
      defineCommand,
      attribute('aria-label', 'input'),
      [{ items: COMMANDS, label: 'Commands' }, 'Commands'],
      [{ items: COMMANDS, label: 'Actions' }, 'Actions']
    ),
    focus: 'input',
    keeps: { change: type('op', 'input'), read: property('value', 'input') },
    triggers: { 'item-activate': click('[role="gridcell"]'), 'query-change': type('ope', 'input') },
  },
  'sb-context-menu': {
    // The trigger of a context menu is an area whose text does not name the menu.
    children: menuChildren('context-menu', { 'aria-label': 'Actions' }),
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
  'sb-date-picker': field(
    defineDatePicker,
    '[data-date-picker-trigger]',
    valueTriggers(
      then(click('[data-date-picker-trigger]'), click('[data-date="2026-01-15"]')),
      then(click('[data-date-picker-trigger]'), click('[data-date="2026-01-16"]'))
    ),
    {
      change: click('[data-date-picker-trigger]'),
      read: attribute('aria-expanded', '[data-date-picker-trigger]'),
    },
    { value: '2026-01-02' }
  ),
  'sb-declarative-form': {
    define: defineDeclarativeForm,
    focus: 'input',
    keeps: { change: type('Ada', 'input'), read: property('value', 'input') },
    read: text('label'),
    states: () => {
      const state = (label: string): ComponentState => ({
        properties: {
          // Never settles, so the form turns busy once and reports one `loading-change`.
          commit: () => new Promise<void>(() => {}),
          fields: [{ kind: 'input', label, name: 'name' }],
          initialValues: { name: '' },
          parse: (data: unknown) => ({ data, success: true }),
          submitLabel: 'Save',
        },
        shows: label,
      });
      return [state('Name'), state('Surname')];
    },
    triggers: {
      'draft-change': type('Bea', 'input'),
      'form-cancel': (element) =>
        [...element.querySelectorAll('button')]
          .find((button) => button.textContent.trim() === 'Cancel')!
          .click(),
      // Last, since a busy form takes no other action.
      'loading-change': click('button[type="submit"]'),
    },
  },
  'sb-empty-state': shown(
    defineEmptyState,
    text('h2'),
    [{ heading: 'No members', headingLevel: 2 }, 'No members'],
    [{ heading: 'No matches', headingLevel: 2 }, 'No matches']
  ),
  'sb-error-state': {
    define: defineErrorState,
    focus: 'button',
    read: (element) => (text()(element).includes('Save') ? 'Save failed' : 'Load failed'),
    states: () => [
      { properties: { actionLabel: 'Retry', message: 'Load failed' }, shows: 'Load failed' },
      { properties: { actionLabel: 'Retry', message: 'Save failed' }, shows: 'Save failed' },
    ],
    triggers: { 'action-activate': click('button') },
  },
  'sb-file-input': field(
    defineFileInput,
    'input',
    valueTriggers(choose('a.txt'), choose('b.txt')),
    { change: choose('c.txt'), read: text('bdi') }
  ),
  'sb-input': field(defineInput, 'input', valueTriggers(type('Bergen'), commit('Tromso')), {
    change: type('Oslo'),
    read: property('value', 'input'),
  }),
  'sb-otp-input': field(defineOtpInput, 'input', valueTriggers(type('123'), commit('456')), {
    change: type('12'),
    read: property('value', 'input'),
  }),
  'sb-number-input': field(
    defineNumberInput,
    'input',
    valueTriggers(click('[data-number-step="1"]'), commit('7')),
    { change: type('8'), read: property('value', 'input') }
  ),
  'sb-item': shown(
    defineItem,
    text(),
    [{ heading: 'Report' }, 'Report'],
    [{ heading: 'Invoice' }, 'Invoice']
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
  'sb-dialog': {
    define: () => defineDialog(),
    focus: '[data-dialog-close]',
    read: text('h2'),
    states: () => [
      { properties: { body: 'Text', heading: 'Edit city', open: true }, shows: 'Edit city' },
      { properties: { body: 'Text', heading: 'Edit town', open: true }, shows: 'Edit town' },
    ],
    triggers: { 'dialog-close': click('[data-dialog-close]') },
  },
  'sb-pagination': {
    define: definePagination,
    focus: 'button:not([disabled])',
    // The element goes to the chosen page itself, and a render with the same `page` leaves it there.
    keeps: { change: click('[aria-label*="4"]'), read: property('page') },
    read: attribute('aria-current', '[aria-label*="2"]'),
    states: () => [
      { properties: { page: 1, pageCount: 4 }, shows: '' },
      { properties: { page: 2, pageCount: 4 }, shows: 'page' },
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
    read: property('placement'),
    states: () => [
      { properties: { placement: 'bottom-start' }, shows: 'bottom-start' },
      { properties: { placement: 'bottom-end' }, shows: 'bottom-end' },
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
  'sb-conflict-notice': {
    callback: (element) =>
      [...element.querySelectorAll('button')]
        .find((button) => /keep mine/i.test(button.textContent))!
        .click(),
    define: defineConflictNotice,
    focus: 'button',
    read: (element) => String(element.querySelectorAll('[data-conflict-id]').length),
    states: (report) => {
      const store = { clearConflict: noop };
      const conflict = (intentId: string) => ({ fields: [], intentId });
      return [
        { properties: { conflicts: [conflict('a')], keepMine: report, store }, shows: '1' },
        {
          properties: { conflicts: [conflict('a'), conflict('b')], keepMine: report, store },
          shows: '2',
        },
      ];
    },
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
        { properties: { reapply: report, rejects: [{ intentId: 'a' }], store }, shows: '1' },
        {
          properties: {
            reapply: report,
            rejects: [{ intentId: 'a' }, { intentId: 'b' }],
            store,
          },
          shows: '2',
        },
      ];
    },
  },
  'sb-reorder-list': {
    ...shown(
      defineReorderList,
      attribute('aria-label', '[data-item="a"] [data-reorder-list-handle]'),
      [{ itemLabel: (id: string) => `Task ${id}` }, 'Reorder Task a'],
      [{ itemLabel: (id: string) => `Job ${id}` }, 'Reorder Job a']
    ),
    children: [node('ul', {}, [each('li', { 'data-reorder-list-item': '{item}' })])],
    focus: '[data-item="a"] [data-reorder-list-handle]',
    keeps: {
      change: click('[data-item="a"] [data-reorder-list-handle]'),
      read: attribute('aria-expanded', '[data-item="a"] [data-reorder-list-handle]'),
    },
    triggers: {
      'item-move': (element) => {
        const isLast = find(element, '[data-item="a"]').nextElementSibling === null;
        find(element, '[data-item="a"] [data-reorder-list-handle]').dispatchEvent(
          new KeyboardEvent('keydown', {
            altKey: true,
            bubbles: true,
            cancelable: true,
            key: isLast ? 'ArrowUp' : 'ArrowDown',
          })
        );
      },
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
    triggers: { 'size-change': press('ArrowRight', '[data-resizable-handle]') },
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
  'sb-side-nav': shown(
    defineSideNav,
    attribute('data-testid'),
    [{ testId: 'links' }, 'links'],
    [{ testId: 'pages' }, 'pages'],
    { children: [each('a', { 'aria-current': 'page', href: '#page' })] }
  ),
  'sb-skeleton': shown(
    defineSkeleton,
    (element) => String(element.innerHTML.includes('w-10')),
    [{ shape: 'block' }, 'false'],
    [{ shape: 'circle' }, 'true']
  ),
  'sb-slider': field(
    defineSlider,
    '[role="slider"]',
    valueTriggers(press('ArrowRight', '[role="slider"]')),
    {
      change: press('ArrowRight', '[role="slider"]'),
      read: attribute('aria-valuenow', '[role="slider"]'),
    },
    { max: 9, min: 0 }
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
    [{ pending: 1 }, 'Saving 1 change.'],
    [{ pending: 2 }, 'Saving 2 changes.']
  ),
  'sb-table': grid(() => defineTable(), 'caption'),
  'sb-tabs': {
    define: defineTabs,
    focus: '[role="tab"]',
    read: text('[role="tab"]'),
    states: () =>
      ['Files', 'Folders'].map((content) => ({
        properties: {
          label: 'Views',
          tabs: [
            { content, value: 'a' },
            { content: 'Mail', value: 'b' },
          ],
          value: 'a',
        },
        shows: content,
      })) as unknown as readonly [ComponentState, ComponentState],
    triggers: { 'tab-change': click('[data-tab-value="b"]') },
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
    // Not reflected: a host that writes the property leaves no attribute (ADR-0041 §2).
    read: property('duration'),
    states: () => [
      { attributes: { duration: '5000' }, shows: '5000' },
      { attributes: { duration: '6000' }, shows: '6000' },
    ],
  },
  // Alone, outside a group: the element is the control and the host's listeners hear it.
  'sb-toggle': {
    children: [each('span', {})],
    define: () => defineToggleGroup(),
    focus: 'sb-toggle',
    keeps: { change: click(), read: attribute('aria-pressed') },
    read: attribute('aria-label'),
    states: labelled,
    triggers: valueTriggers(click()),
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
        attributes: { 'aria-label': 'Range', orientation: 'horizontal' },
        properties: { value: 'b' },
        shows: 'b',
      },
      {
        attributes: { 'aria-label': 'Range', orientation: 'horizontal' },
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
