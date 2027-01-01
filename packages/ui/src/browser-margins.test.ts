// A page with `styles.css` alone has no CSS reset, so an element keeps the browser's margin, padding and
// border unless the component's classes set them (#657). Each component is rendered twice, with that
// stylesheet and with Tailwind's preflight in an earlier layer: what it rendered has the same place and
// size both times. What an author writes inside a component is plain text here, so every element is one
// the component rendered or styles.
//
// A new element or gallery section fails this file until it is rendered here.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import { html, registerIcons, render, svg, type TemplateResult } from '@statebloom/view';
import { field, fieldArray, formErrorSummary } from '@statebloom/view/forms';
import {
  command,
  combobox,
  defineCombobox,
  defineCommand,
  defineContextMenu,
  defineMenu,
  defineMenubar,
  definePopover,
  defineSelect,
  defineToaster,
  defineTooltip,
  toast,
  type ContextMenuElement,
} from '@statebloom/view/overlays';
import {
  defineAccordion,
  defineRadioGroup,
  defineResizable,
  defineToggleGroup,
} from '@statebloom/view/primitives';
import { defineReorderList, reorderList } from '@statebloom/view/reorder-list';
import { createTable, defineTable } from '@statebloom/view/table';
import { createVirtualList, defineVirtualList } from '@statebloom/view/virtual-list';
import viewManifest from '../../view/custom-elements.json' with { type: 'json' };
import uiManifest from '../custom-elements.json' with { type: 'json' };
import {
  accordionClass,
  accordionHeadingClass,
  accordionItemClass,
  accordionPanelClass,
  accordionTriggerClass,
} from './accordion.js';
import { appShell, defineAppShell } from './app-shell.js';
import { avatar, defineAvatar } from './avatar.js';
import { badge, defineBadge } from './badge.js';
import { breadcrumb, defineBreadcrumb } from './breadcrumb.js';
import { button, buttonClass, defineButton } from './button.js';
import { card, defineCard } from './card.js';
import { checkboxGroup, defineCheckboxGroup } from './checkbox-group.js';
import { checkbox, defineCheckbox } from './checkbox.js';
import { dataList, defineDataList } from './data-list.js';
import { datePicker, defineDatePicker } from './date-picker.js';
import { openAlertDialog, openDialog } from './dialog.js';
import { openDrawer } from './drawer.js';
import { callout, defineCallout } from './callout.js';
import { defineEmptyState, emptyState } from './empty-state.js';
import { defineErrorState, errorState } from './error-state.js';
import { declarativeForm, defineDeclarativeForm } from './forms/index.js';
import { defineFileInput, fileInput } from './file-input.js';
import { defineNumberInput, numberInput } from './number-input.js';
import { defineOtpInput, otpInput } from './otp-input.js';
import { defineInput, input } from './input.js';
import { defineItem, item } from './item.js';
import {
  contextMenuTriggerClass,
  menubarClass,
  menubarTriggerClass,
  menuContentClass,
  menuItemClass,
  menuLabelClass,
  menuSeparatorClass,
  menuTriggerClass,
} from './menu.js';
import { definePagination, pagination } from './pagination.js';
import { popoverContentClass, popoverTriggerClass } from './popover.js';
import { defineProgress, progress } from './progress.js';
import { radioCardClass, radioGroupCardClass } from './radio-card.js';
import { conflictNotice, defineConflictNotice } from './conflict-notice.js';
import { defineRejectNotice, rejectNotice } from './reject-notice.js';
import {
  resizableClass,
  resizableGutterClass,
  resizableHandleClass,
  resizablePaneClass,
  resizableStepClass,
} from './resizable.js';
import { segmentedControlClass, segmentedItemClass } from './segmented-control.js';
import { selectClass, selectContentClass, selectItemClass, selectTriggerClass } from './select.js';
import { defineSideNav, sideNav } from './side-nav.js';
import { defineSkeleton, skeleton } from './skeleton.js';
import { defineSlider, slider } from './slider.js';
import { defineSparkline, sparkline } from './sparkline.js';
import { defineSpinner, spinner } from './spinner.js';
import { defineSwitch, switchControl } from './switch.js';
import { defineSyncStatus, syncStatus } from './sync-status.js';
import { defineTabs } from './tabs.js';
import { defineTextarea, textarea } from './textarea.js';
import { taskEnd } from './declared.test.support.js';
import { scaledTimeout } from './timeout-scale.test.support.js';
import { tooltipContentClass } from './tooltip.js';

declare global {
  interface ImportMeta {
    glob(
      pattern: string,
      options?: { readonly eager: true; readonly import: 'default'; readonly query: '?raw' }
    ): Readonly<Record<string, unknown>>;
  }
}

/** Fills `host`, and opens what has to be open to be seen. */
type Scene = (host: HTMLElement) => void | Promise<void>;

const cleanups: (() => void)[] = [];

/** Two frames: the layout is done and every resize observer has run. */
async function frames(): Promise<void> {
  const { promise, resolve } = Promise.withResolvers<number>();
  requestAnimationFrame(() => requestAnimationFrame(resolve));
  await promise;
}

async function settle(): Promise<void> {
  await taskEnd();
  await frames();
  // A drawer slides in with a Web Animation, which the style that stops CSS animations leaves alone.
  for (const animation of document.getAnimations()) animation.finish();
  await Promise.all(Array.from(document.images, (image) => image.decode().catch(() => undefined)));
  await frames();
}

async function click(selector: string): Promise<void> {
  await settle();
  const target = document.querySelector<HTMLElement>(selector);
  if (target === null) throw new Error(`no element matches ${selector}`);
  target.click();
}

async function submit(host: HTMLElement): Promise<void> {
  await settle();
  host.querySelector<HTMLFormElement>('form')!.requestSubmit();
}

const note = { hint: 'A hint.', errorMessage: 'An error.', invalid: true } as const;
const range = ['2026-03-10', '2026-03-20'] as const;
const picture =
  'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" width="8" height="8"/%3E';

const crumbs = [
  { href: '#home', label: 'Home' },
  { href: '#projects', label: 'Projects' },
  { href: '#report', label: 'Report' },
];

const dialogContent = {
  heading: 'Rename',
  description: 'Give it a new name.',
  message: 'The old name stays in the history.',
  actions: [
    { label: 'Cancel', variant: 'outline', onSelect: () => undefined },
    { label: 'Save', onSelect: () => undefined },
  ],
  onClose: () => undefined,
} as const;

const menuItems = (attribute: 'context-menu' | 'menu'): TemplateResult => {
  const entry = (label: string): TemplateResult =>
    attribute === 'menu'
      ? html`<button type="button" data-menu-item class=${menuItemClass()}>${label}</button>`
      : html`<button type="button" data-context-menu-item class=${menuItemClass()}>
          ${label}
        </button>`;
  return html`${entry('Open')} ${entry('Rename')}
    <div role="separator" class=${menuSeparatorClass()}></div>
    ${entry('Delete')}`;
};

const gridRows = Array.from({ length: 20 }, (_, index) => ({ id: `row-${index}`, name: 'Task' }));
const gridColumns = [
  {
    key: 'name',
    header: 'Name',
    cell: (row: (typeof gridRows)[number]) => row.name,
    sortable: true,
  },
  {
    key: 'id',
    header: 'Id',
    cell: (row: (typeof gridRows)[number]) => row.id,
    edit: {
      options: [{ label: 'One', value: 'one' }],
      value: () => 'one',
    },
  },
];
const grid = {
  columns: gridColumns,
  multiselectable: true,
  rowHeight: 36,
  rowId: (row: (typeof gridRows)[number]) => row.id,
  rowLabel: (row: (typeof gridRows)[number]) => row.name,
  selectionColumn: true,
  viewportHeight: 144,
};

// The names before the first `/` are the files of the gallery's sections.
const scenes: Record<string, Scene> = {
  accordion: (host) => {
    defineAccordion();
    render(
      html`<sb-accordion class=${accordionClass()} value="a">
        ${['a', 'b'].map(
          (value) =>
            html`<sb-accordion-item class=${accordionItemClass()} value=${value}>
              <h3 class=${accordionHeadingClass()}>
                <sb-accordion-trigger class=${accordionTriggerClass()}>Title</sb-accordion-trigger>
              </h3>
              <sb-accordion-panel class=${accordionPanelClass()}>Text</sb-accordion-panel>
            </sb-accordion-item>`
        )}
      </sb-accordion>`,
      host
    );
  },
  'app-shell': async (host) => {
    defineAppShell();
    const shell = (id: string): TemplateResult =>
      appShell(
        {},
        html`<header>Acme</header>
          <nav id=${id} aria-label="Main">Links</nav>
          <main>Text</main>`
      );
    render(
      html`${shell('wide')}
        <div style="width: 400px">${shell('narrow')}</div>`,
      host
    );
    await click('[data-app-shell-toggle]');
  },
  avatar: (host) => {
    defineAvatar();
    render(
      html`${avatar({ initials: 'MO' })} ${avatar({ alt: 'Picture', src: picture })}
      ${avatar({ alt: 'Guest' })}`,
      host
    );
  },
  badge: (host) => {
    defineBadge();
    render(html`${badge({ tone: 'success' }, 'Active')} ${badge({ label: '3 new' }, '3')}`, host);
    host.append(element('sb-badge', { label: '3 new' }));
  },
  breadcrumb: (host) => {
    defineBreadcrumb();
    render(breadcrumb({ items: crumbs, label: 'Location' }), host);
    host.append(element('sb-breadcrumb', { items: crumbs, label: 'Element' }));
  },
  button: (host) => {
    defineButton();
    render(
      html`${button({}, 'Save')} ${button({ loading: true, variant: 'outline' }, 'Saving')}
        <sb-button label="Element"></sb-button>`,
      host
    );
  },
  card: (host) => {
    defineCard();
    render(
      html`${card({}, 'Text')}
      ${card({ header: 'Title', media: html`Media`, footer: 'Footer' }, 'Body')}`,
      host
    );
    host.append(element('sb-card', {}));
  },
  'checkbox-group': (host) => {
    defineCheckboxGroup();
    const items = [
      { checked: true, label: 'Email', value: 'email' },
      { label: 'Text message', value: 'sms' },
    ];
    render(
      html`${checkboxGroup({ items, label: 'Notify me by', required: true })}
      ${checkboxGroup({ items, label: 'Teams', layout: 'card' })}`,
      host
    );
  },
  checkbox: (host) => {
    defineCheckbox();
    render(
      html`${checkbox({ label: 'Accept' })}
      ${checkbox({ label: 'Accept', required: true, ...note })}`,
      host
    );
  },
  combobox: async (host) => {
    defineCombobox();
    const options = [{ label: 'Berlin', value: 'ber' }];
    render(
      html`${combobox({ label: 'City', options })}
      ${combobox({ label: 'None', options: [], emptyLabel: 'No city' })}`,
      host
    );
    await settle();
    const field = host.querySelector<HTMLInputElement>('[data-combobox-input]')!;
    field.focus();
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
  },
  command: (host) => {
    defineCommand();
    render(
      html`${command({
        items: [
          { id: 'new', label: 'New', shortcut: 'Ctrl+N', group: 'Projects' },
          { id: 'open', label: 'Open', disabled: true },
        ],
        label: 'Commands',
      })}
      ${command({ items: [], label: 'Saved', emptyLabel: 'No commands' })}`,
      host
    );
  },
  'context-menu': async (host) => {
    defineContextMenu();
    render(
      html`<sb-context-menu>
        <div data-context-menu-trigger class=${contextMenuTriggerClass()}>Report</div>
        <div data-context-menu-content aria-label="Actions" class=${menuContentClass()}>
          ${menuItems('context-menu')}
        </div>
      </sb-context-menu>`,
      host
    );
    await settle();
    host.querySelector<ContextMenuElement>('sb-context-menu')!.show();
  },
  'data-list': (host) => {
    defineDataList();
    render(
      dataList({
        items: [
          { term: 'Name', values: ['Maya'] },
          { term: 'Phone', values: ['1', '2'] },
        ],
      }),
      host
    );
    host.append(element('sb-data-list', { items: [{ term: 'Name', values: ['Maya'] }] }));
  },
  'date-picker': (host) => {
    defineDatePicker();
    render(
      html`${datePicker({ label: 'Due', value: range[0], ...note })}
      ${datePicker({ label: 'Due', disabled: true, hint: 'A hint.' })}`,
      host
    );
  },
  'date-picker/open': async (host) => {
    defineDatePicker();
    render(datePicker({ label: 'Due', value: range[0] }), host);
    await click('[data-date-picker-trigger]');
  },
  'date-picker/range': async (host) => {
    defineDatePicker();
    render(
      datePicker({
        label: 'Period',
        mode: 'range',
        value: range,
        presets: [{ label: 'March', range }],
        hint: 'A hint.',
      }),
      host
    );
    await click('[data-date-picker-trigger]');
  },
  'declarative-form': async (host) => {
    defineDeclarativeForm();
    const options = [{ label: 'One', value: 'one' }];
    const hint = 'A hint.';
    render(
      declarativeForm({
        fields: [
          { kind: 'input', label: 'Name', name: 'name', hint },
          { kind: 'textarea', label: 'Message', name: 'message', hint },
          { kind: 'number', label: 'Count', name: 'count', hint },
          { kind: 'select', label: 'Topic', name: 'topic', options, hint },
          { kind: 'checkbox', label: 'Accept', name: 'accept', hint, required: true },
          { kind: 'checkboxes', label: 'Tags', name: 'tags', options, hint, required: true },
        ],
        initialValues: { accept: false, count: '', message: '', name: '', tags: [], topic: 'one' },
        parse: () => ({
          success: false,
          error: {
            issues: ['name', 'message', 'count', 'topic', 'accept', 'tags'].map((name) => ({
              message: 'An error.',
              path: [name],
            })),
          },
        }),
        commit: () => undefined,
        submitLabel: 'Save',
      }),
      host
    );
    await submit(host);
  },
  // The form parts of `@statebloom/view/forms`, which have no gallery section of their own.
  'declarative-form/parts': (host) => {
    render(
      html`${field(
        { id: 'part', label: 'Name', hint: 'A hint.', errorMessage: 'An error.' },
        () => html`Control`
      )}
      ${formErrorSummary({ errors: [{ fieldId: 'part', label: 'Name', message: 'An error.' }] })}
      ${fieldArray({
        legend: 'Members',
        items: ['a', 'b'],
        onAdd: () => undefined,
        onRemove: () => undefined,
        renderItem: () => html`Item`,
      })}`,
      host
    );
  },
  'dialog/message': () => {
    cleanups.push(
      openDialog({ heading: 'Saved', message: 'Nothing else to do.', onClose: () => undefined })
        .dispose
    );
  },
  dialog: () => {
    cleanups.push(openDialog(dialogContent).dispose);
  },
  'dialog/alert': () => {
    cleanups.push(openAlertDialog(dialogContent).dispose);
  },
  drawer: () => {
    cleanups.push(openDrawer({ ...dialogContent, placement: 'inline-end' }).dispose);
  },
  callout: (host) => {
    defineCallout();
    render(
      html`${callout({
        heading: 'Plain title',
        description: 'It shows here.',
        action: button({}, 'Undo'),
        dismissible: true,
      })}
      ${([2, 3, 4, 5, 6] as const).map((headingLevel) =>
        callout({ heading: 'Heading', headingLevel, tone: 'info' })
      )}`,
      host
    );
    host.append(element('sb-callout', { heading: 'Element', description: 'It shows here.' }));
  },
  'empty-state': (host) => {
    defineEmptyState();
    render(
      html`${([2, 3, 4, 5, 6] as const).map((headingLevel) =>
        emptyState({
          heading: 'Nothing yet',
          headingLevel,
          description: 'It shows here.',
          action: button({}, 'Add'),
        })
      )}
      ${emptyState({ heading: 'Nothing', headingLevel: 3, size: 'sm' })}`,
      host
    );
    host.append(element('sb-empty-state', { heading: 'Element', description: 'It shows here.' }));
  },
  'error-state': (host) => {
    defineErrorState();
    render(
      html`${errorState({
        message: 'It failed.',
        actionLabel: 'Retry',
        secondaryActionLabel: 'Back',
      })}
      ${errorState({ message: 'It failed.', layout: 'banner', actionLabel: 'Retry' })}`,
      host
    );
    host.append(element('sb-error-state', { message: 'It failed.', actionLabel: 'Retry' }));
  },
  'file-input': (host) => {
    defineFileInput();
    const [sending, done, failed, wrong] = ['a.txt', 'b.txt', 'c.txt', 'd.png'].map(
      (name) => new File(['text'], name)
    ) as [File, File, File, File];
    render(
      html`${fileInput({
          accept: '.txt',
          files: [sending, done, failed, wrong],
          fileStates: new Map([
            [sending, { progress: 40, status: 'uploading' }],
            [done, { status: 'done' }],
            [failed, { message: 'The connection was lost.', status: 'error' }],
          ]),
          label: 'Attachments',
          multiple: true,
          required: true,
          ...note,
        })}<sb-file-input hint="A hint."
          ><label>Photo <input type="file" /></label
        ></sb-file-input>`,
      host
    );
  },
  'number-input': (host) => {
    defineNumberInput();
    render(numberInput({ label: 'Seats', required: true, value: 1234.5, ...note }), host);
  },
  'otp-input': (host) => {
    defineOtpInput();
    render(
      html`${otpInput({ label: 'Code', ...note })}
      ${otpInput({ label: 'Code', disabled: true, value: '12' })}`,
      host
    );
  },
  input: (host) => {
    defineInput();
    render(
      html`${input({ label: 'Name', required: true, ...note })}
      ${input({ label: 'Password', type: 'password', hint: 'A hint.' })}
      ${input({ label: 'Search', type: 'search', hideLabel: true })}`,
      host
    );
  },
  item: (host) => {
    defineItem();
    render(
      html`${item({ heading: 'Report' })}
      ${item({
        heading: 'Team',
        description: 'Changed yesterday.',
        media: avatar({ initials: 'RT', size: 'sm' }),
        actions: button({ size: 'sm' }, 'Edit'),
      })}`,
      host
    );
    host.append(element('sb-item', { heading: 'Element', description: 'Changed.' }));
  },
  menu: async (host) => {
    defineMenu();
    render(
      html`<sb-menu>
        <button type="button" data-menu-trigger class=${menuTriggerClass()}>Actions</button>
        <div data-menu-content class=${menuContentClass()}>
          <div role="group" aria-labelledby="edit">
            <div id="edit" class=${menuLabelClass()}>Edit</div>
            ${menuItems('menu')}
          </div>
        </div>
      </sb-menu>`,
      host
    );
    await click('[data-menu-trigger]');
  },
  menubar: async (host) => {
    defineMenubar();
    render(
      html`<sb-menubar aria-label="Document" class=${menubarClass()}>
        <button type="button" data-menubar-item class=${menubarTriggerClass()}>File</button>
        <div data-menu-content class=${menuContentClass()}>${menuItems('menu')}</div>
      </sb-menubar>`,
      host
    );
    await click('[data-menubar-item]');
  },
  'nested-layers': async () => {
    defineSelect();
    cleanups.push(
      openDialog({
        heading: 'Move',
        body: html`<sb-select class=${selectClass()} value="inbox">
          <sb-select-trigger aria-label="Folder" class=${selectTriggerClass()}
            >Folder</sb-select-trigger
          >
          <sb-select-content aria-label="Folder" class=${selectContentClass()}>
            <sb-select-item class=${selectItemClass()} value="inbox">Inbox</sb-select-item>
          </sb-select-content>
        </sb-select>`,
        onClose: () => undefined,
      }).dispose
    );
    await click('sb-select-trigger');
  },
  pagination: (host) => {
    definePagination();
    render(
      html`<div style="width: 800px">${pagination({ page: 6, pageCount: 12 })}</div>
        <div style="width: 240px">${pagination({ page: 6, pageCount: 12 })}</div>`,
      host
    );
    host.append(element('sb-pagination', { page: 2, pageCount: 4 }));
  },
  popover: async (host) => {
    definePopover();
    render(
      html`<sb-popover>
        <button type="button" data-popover-trigger class=${popoverTriggerClass()}>Share</button>
        <div data-popover-content role="dialog" aria-label="Share" class=${popoverContentClass()}>
          Text
        </div>
      </sb-popover>`,
      host
    );
    await click('[data-popover-trigger]');
  },
  progress: (host) => {
    defineProgress();
    render(
      html`${progress({ label: 'Upload', value: 40 })}
      ${progress({ label: 'Sync', indeterminate: true })}`,
      host
    );
    host.append(element('sb-progress', { label: 'Element', value: 40 }));
  },
  'radio-card': (host) => {
    defineRadioGroup();
    render(
      html`<sb-radio-group aria-label="Delivery" class=${radioGroupCardClass()} value="a">
        <sb-radio class=${radioCardClass()} value="a">Standard</sb-radio>
        <sb-radio class=${radioCardClass()} value="b" disabled>Express</sb-radio>
      </sb-radio-group>`,
      host
    );
  },
  'conflict-notice': (host) => {
    defineConflictNotice();
    const conflicts = (intentId: string) => [
      { fields: [{ attempted: 'Mine', current: 'Theirs', field: 'title' }], intentId },
    ];
    const options = { keepMine: () => undefined, store: { clearConflict: () => undefined } };
    render(conflictNotice({ ...options, conflicts: conflicts('one') }), host);
    host.append(element('sb-conflict-notice', { ...options, conflicts: conflicts('two') }));
  },
  'reject-notice': (host) => {
    defineRejectNotice();
    render(
      rejectNotice({
        rejects: [{ intentId: 'one' }, { intentId: 'two', reason: 'unanswered' }],
        describe: () => 'Not saved.',
        reapply: () => undefined,
        store: {
          acknowledgeReject: () => undefined,
          discardUnanswered: () => undefined,
          retryUnanswered: () => undefined,
        },
      }),
      host
    );
    host.append(
      element('sb-reject-notice', {
        rejects: [{ intentId: 'three' }],
        describe: () => 'Not saved.',
        reapply: () => undefined,
        store: { acknowledgeReject: () => undefined },
      })
    );
  },
  'reorder-list': async (host) => {
    defineReorderList();
    const items = ['First', 'Second'].map(
      (name) => html`<li data-reorder-list-item=${name}>${name}</li>`
    );
    render(
      html`${reorderList(
        {},
        html`<ol style="margin: 0; padding: 0 0 0 20px">
          ${items}
        </ol>`
      )}
      ${reorderList(
        {},
        html`<ul style="margin: 0; padding: 0; list-style: none">
          <li data-reorder-list-item="own">
            <button type="button" data-reorder-list-handle hidden></button>Own
          </li>
        </ul>`
      )}`,
      host
    );
    await settle();
    host.querySelector<HTMLElement>('[data-reorder-list-handle]')!.click();
  },
  resizable: (host) => {
    defineResizable();
    render(
      (['vertical', 'horizontal'] as const).map(
        (orientation) =>
          html`<sb-resizable
            class=${resizableClass()}
            aria-label="Size"
            orientation=${orientation}
            value="40"
          >
            <div data-resizable-pane class=${resizablePaneClass()}>One</div>
            <div data-resizable-gutter class=${resizableGutterClass()}>
              <div data-resizable-handle class=${resizableHandleClass()}></div>
              <button
                type="button"
                data-resizable-step="decrease"
                aria-label="Smaller"
                class=${resizableStepClass()}
              >
                −
              </button>
            </div>
            <div data-resizable-pane class=${resizablePaneClass()}>Two</div>
          </sb-resizable>`
      ),
      host
    );
  },
  'segmented-control': (host) => {
    defineToggleGroup();
    render(
      html`<sb-toggle-group aria-label="Range" class=${segmentedControlClass()} value="day">
        <sb-toggle class=${segmentedItemClass()} value="day">Day</sb-toggle>
        <sb-toggle class=${segmentedItemClass()} value="week">Week</sb-toggle>
      </sb-toggle-group>`,
      host
    );
  },
  select: async (host) => {
    defineSelect();
    render(
      html`<sb-select class=${selectClass()} name="country" value="de">
        <sb-select-trigger aria-label="Country" class=${selectTriggerClass()}
          >Country</sb-select-trigger
        >
        <sb-select-content aria-label="Country" class=${selectContentClass()}>
          <sb-select-item class=${selectItemClass()} value="de">Germany</sb-select-item>
          <sb-select-item class=${selectItemClass()} value="fr">France</sb-select-item>
        </sb-select-content>
      </sb-select>`,
      host
    );
    await click('sb-select-trigger');
  },
  'side-nav': (host) => {
    defineSideNav();
    render(
      html`<nav aria-label="Main">
        ${sideNav(
          {},
          html`<ul>
            <li><a href="#home" aria-current="page">Home</a></li>
            <li>
              <details open>
                <summary>Reports</summary>
                <ul>
                  <li><a href="#sales">Sales</a></li>
                  <li><a href="#costs">Costs</a></li>
                </ul>
              </details>
            </li>
          </ul>`
        )}
      </nav>`,
      host
    );
  },
  skeleton: (host) => {
    defineSkeleton();
    render(
      html`${skeleton()} ${skeleton({ shape: 'block' })} ${skeleton({ shape: 'circle' })}`,
      host
    );
    host.append(element('sb-skeleton', {}));
  },
  slider: (host) => {
    defineSlider();
    render(
      html`${slider({ label: 'Volume', value: 40 })}
      ${slider({ label: 'Price', mode: 'range', value: [20, 70] })}
      ${slider({
        label: 'Size',
        value: 30,
        min: 10,
        max: 50,
        marks: [
          { label: '10', value: 10 },
          { label: '50', value: 50 },
        ],
      })}`,
      host
    );
  },
  sparkline: (host) => {
    defineSparkline();
    render(
      html`${sparkline({ color: 'red', data: [1, 3, 2], label: 'Trend' })}
      ${sparkline({ color: 'red', data: [1] })}`,
      host
    );
    host.append(element('sb-sparkline', { color: 'red', data: [1, 3, 2], label: 'Element' }));
  },
  spinner: (host) => {
    defineSpinner();
    render(spinner({ label: 'Loading' }), host);
    host.append(element('sb-spinner', { label: 'Element' }));
  },
  switch: (host) => {
    defineSwitch();
    render(
      html`${switchControl({ label: 'On', defaultChecked: true })}
      ${switchControl({ label: 'Off', required: true, ...note })}`,
      host
    );
  },
  'sync-status': (host) => {
    defineSyncStatus();
    render(syncStatus({ pending: 1, unanswered: 1 }), host);
    host.append(element('sb-sync-status', { pending: 1 }));
  },
  table: (host) => {
    defineTable();
    const container = document.createElement('div');
    const element = document.createElement('sb-table');
    Object.assign(element, { ...grid, caption: 'Element', rows: gridRows });
    host.append(container, element);
    const table = createTable({ ...grid, caption: 'Factory', container });
    table.apply({ result: { count: gridRows.length, rows: gridRows, start: 0 }, kind: 'reset' });
    cleanups.push(() => table.dispose());
  },
  tabs: (host) => {
    defineTabs();
    const element = document.createElement('sb-tabs');
    Object.assign(element, {
      label: 'Sections',
      value: 'one',
      tabs: [
        { content: 'One', id: 'one-tab', value: 'one' },
        { content: 'Two', id: 'two-tab', value: 'two' },
      ],
    });
    host.append(element);
  },
  textarea: (host) => {
    defineTextarea();
    render(textarea({ label: 'Notes', required: true, ...note }), host);
  },
  toast: async (host) => {
    defineToaster();
    render(html`<sb-toaster></sb-toaster>`, host);
    await settle();
    const ids = [
      toast.success('Saved.', { duration: 60_000, action: { label: 'Undo', onClick: () => {} } }),
      toast.critical('Sync stopped.'),
    ];
    cleanups.push(() => {
      for (const id of ids) toast.retract(id);
    });
  },
  tooltip: async (host) => {
    defineTooltip();
    render(
      html`<sb-tooltip>
        <button type="button" data-tooltip-trigger class=${buttonClass()}>Save</button>
        <div data-tooltip-content class=${tooltipContentClass()}>Ctrl+S</div>
      </sb-tooltip>`,
      host
    );
    await settle();
    host.querySelector<HTMLElement>('[data-tooltip-trigger]')!.focus();
  },
  'virtual-list': (host) => {
    defineVirtualList();
    const container = document.createElement('div');
    container.setAttribute('aria-label', 'Factory');
    const element = document.createElement('sb-virtual-list');
    Object.assign(element, { ...grid, label: 'Element', rows: gridRows });
    host.append(container, element);
    const list = createVirtualList({ ...grid, container });
    list.apply({ result: { count: gridRows.length, rows: gridRows, start: 0 }, kind: 'reset' });
    cleanups.push(() => list.dispose());
  },
};

interface Measured {
  readonly box: readonly [x: number, y: number, width: number, height: number];
  readonly element: string;
}

/** An element with its properties set, as a page without a template writes it. */
function element(tag: string, properties: object): HTMLElement {
  return Object.assign(document.createElement(tag), properties);
}

/** Every element on the page, with its place in its parent, so that one difference is reported once. */
function measure(): Measured[] {
  return Array.from(document.body.querySelectorAll('*'))
    .filter((element) => !element.matches('svg *, script, style'))
    .map((element) => {
      const box = element.getBoundingClientRect();
      const parent = element.parentElement!.getBoundingClientRect();
      const hooks = element
        .getAttributeNames()
        .filter((name) => name.startsWith('data-'))
        .map((name) => `[${name}]`)
        .join('');
      return {
        element: `${element.parentElement!.localName} > ${element.localName}${hooks}`,
        box: [box.x - parent.x, box.y - parent.y, box.width, box.height],
      };
    });
}

const tags = new Set<string>();

async function shoot(scene: Scene): Promise<Measured[]> {
  const host = document.createElement('div');
  host.style.width = '900px';
  document.body.append(host);
  await scene(host);
  await settle();
  // What a scene shows may be placed a frame or more later: wait until the layout holds still.
  let measured = measure();
  await expect
    .poll(
      async () => {
        const before = JSON.stringify(measured);
        await settle();
        measured = measure();
        return JSON.stringify(measured) === before;
      },
      { timeout: scaledTimeout(10_000) }
    )
    .toBe(true);
  for (const element of document.body.querySelectorAll('*')) tags.add(element.localName);
  for (const cleanup of cleanups.splice(0)) cleanup();
  document.body.replaceChildren();
  await settle();
  return measured;
}

/** What differs by more than a pixel, as `element: [x, y, width, height]` without and with preflight. */
function differences(plain: readonly Measured[], reset: readonly Measured[]): string[] {
  expect(plain.map(({ element }) => element)).toEqual(reset.map(({ element }) => element));
  const round = (box: Measured['box']): string => box.map((n) => Math.round(n)).join(' ');
  return plain.flatMap(({ element, box }, index) =>
    box.some((value, side) => Math.abs(value - reset[index]!.box[side]!) > 1)
      ? [`${element}: ${round(box)} | ${round(reset[index]!.box)}`]
      : []
  );
}

const added: Element[] = [];
const preflight = document.createElement('style');

beforeAll(async () => {
  await page.viewport(1000, 900);
  registerIcons({
    ArrowLeft: svg`<path d="M19 12H5" />`,
    ArrowRight: svg`<path d="M5 12h14" />`,
    Calendar: svg`<path d="M3 5h18v16H3z" />`,
    User: svg`<circle cx="12" cy="8" r="4" />`,
  });
  const sheet = document.createElement('link');
  sheet.rel = 'stylesheet';
  sheet.href = new URL('../styles.css', import.meta.url).href;
  const loaded = Promise.withResolvers<Event>();
  sheet.onload = loaded.resolve;
  sheet.onerror = loaded.reject;
  // What the page itself sets, the same both times: it is unlayered, so preflight loses to it.
  const own = document.createElement('style');
  own.textContent =
    'html { font-family: sans-serif; line-height: 1.5 } body { margin: 0; padding: 0 }' +
    '*, ::before, ::after { animation: none !important; transition: none !important }';
  document.head.append(sheet, own);
  added.push(sheet, own);
  await loaded.promise;

  const [source] = Object.values(
    import.meta.glob('../../../node_modules/tailwindcss/preflight.css', {
      eager: true,
      import: 'default',
      query: '?raw',
    })
  ) as [string];
  // `--theme()` is for Tailwind's compiler, which does not run here.
  preflight.textContent = `@layer preflight { ${source.replaceAll(/--theme\([^;]*\)/g, 'inherit')} }`;
});

afterAll(async () => {
  for (const element of added) element.remove();
  await page.viewport(414, 896);
});

describe('styles.css without a CSS reset places and sizes what a component renders like preflight', () => {
  // A scene is mounted and measured twice.
  it.each(Object.entries(scenes))(
    '%s',
    { timeout: scaledTimeout(30_000) },
    async (_name, scene) => {
      const plain = await shoot(scene);
      // First in the document, so its layer is the first one.
      document.head.prepend(preflight);
      // Without this a preflight that did not load would leave both sides equal.
      const probe = document.createElement('p');
      document.body.append(probe);
      expect(getComputedStyle(probe).marginBlockEnd).toBe('0px');
      probe.remove();
      const reset = await shoot(scene).finally(() => preflight.remove());

      expect(differences(plain, reset)).toEqual([]);
    }
  );
});

describe('the comparison renders every component', () => {
  it('has a scene for every section of the gallery', () => {
    const sections = Object.keys(
      import.meta.glob('../../../examples/gallery/src/sections/*.ts')
    ).map((path) => path.slice(path.lastIndexOf('/') + 1, -'.ts'.length));

    expect([...new Set(Object.keys(scenes).map((name) => name.split('/')[0]))].sort()).toEqual(
      sections.sort()
    );
  });

  it('has rendered every element of both packages', () => {
    const declared = [uiManifest, viewManifest]
      .flatMap(({ modules }) => modules as { declarations?: { tagName?: string }[] }[])
      .flatMap(({ declarations }) => declarations ?? [])
      .flatMap(({ tagName }) => tagName ?? []);

    expect(declared.length).toBeGreaterThan(40);
    // The elements a factory or a scene creates, so this follows the scenes above.
    expect(declared.filter((tag) => !tags.has(tag))).toEqual([]);
  });
});
