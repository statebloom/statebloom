// The message catalog on the real elements of both packages, in each engine: a mounted element shows the
// new language at once, its `messages` win over the translation, and the English comes back.
//
// To add an element with built-in text, add one row to `rows`. "every element with a messages property
// has a row" fails for one whose manifest has the property and no row.
import './test-setup.js';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import viewManifest from '../../view/custom-elements.json' with { type: 'json' };
import uiManifest from '../custom-elements.json' with { type: 'json' };
import { effect, html, render } from '@statebloom/view';
import * as viewForms from '@statebloom/view/forms';
import { messageLocale, provideMessages } from '@statebloom/view/messages';
import * as overlays from '@statebloom/view/overlays';
import * as primitives from '@statebloom/view/primitives';
import * as reorderList from '@statebloom/view/reorder-list';
import * as table from '@statebloom/view/table';
import * as virtualList from '@statebloom/view/virtual-list';
import { taskEnd } from './declared.test.support.js';
import * as forms from './forms/index.js';
import * as ui from './index.js';
import { de } from './messages.de.test.support.js';
import type { MessageCatalog } from './messages.js';

type TextElement = HTMLElement & { messages: object | undefined };

interface Row {
  /** What the element says in English, and the same in German. */
  readonly english: string;
  readonly german: string;
  readonly html?: string;
  /** Bring the text on the page, once the element is there. */
  readonly open?: (el: TextElement) => void;
  /** The options of the element beside `messages`. */
  readonly options?: object;
  readonly own: object;
  /** What the element says with `own`. */
  readonly ownText: string;
  readonly read: (el: TextElement) => string | null | undefined;
  readonly tag: string;
}

const label =
  (selector: string) =>
  (el: Element): string | null | undefined =>
    el.querySelector(selector)?.getAttribute('aria-label');
const text =
  (selector: string) =>
  (el: Element): string | undefined =>
    el.querySelector(selector)?.textContent?.trim();
const required = (el: TextElement): void => el.setAttribute('required', '');
const validity = (el: TextElement): string =>
  (el as unknown as { validationMessage: string }).validationMessage;

/** A row for a control whose only built-in text is the one for a missing value. */
const control = (tag: string, options: object): Row => ({
  options,
  english: 'Terms is not valid.',
  german: 'Terms ist ungültig.',
  open: required,
  own: { invalid: () => 'Please fill this in.' },
  ownText: 'Please fill this in.',
  read: validity,
  tag,
});

const grid = {
  columns: [{ cell: (row: string) => row, header: 'Name', key: 'name', sortable: true }],
  rowHeight: 20,
  rowId: (row: string) => row,
  rows: ['Ada', 'Grace'],
  viewportHeight: 60,
};

const rows: readonly Row[] = [
  {
    english: 'Menu',
    german: 'Menü',
    html: '<nav aria-label="Main"></nav><main></main>',
    // This page has no stylesheet to make the shell a box, and a narrow one.
    open: (el) => {
      el.style.display = 'block';
      el.querySelector<HTMLElement>('[data-app-shell-measure]')!.style.width = '0';
      el.setAttribute('test-id', 'narrow');
    },
    own: { menu: 'Pages' },
    ownText: 'Pages',
    read: label('button'),
    tag: 'sb-app-shell',
  },
  {
    options: { items: [{ href: '/', label: 'Home' }] },
    english: 'Breadcrumb',
    german: 'Navigationspfad',
    own: { label: 'Trail' },
    ownText: 'Trail',
    read: label('nav'),
    tag: 'sb-breadcrumb',
  },
  {
    options: { dismissible: true, heading: 'Saved' },
    english: 'Dismiss',
    german: 'Schließen',
    own: { dismiss: 'Hide' },
    ownText: 'Hide',
    read: label('button'),
    tag: 'sb-callout',
  },
  control('sb-checkbox', { label: 'Terms' }),
  {
    options: { items: [{ label: 'Free', value: 'free' }], label: 'Plans' },
    english: 'Select all',
    german: 'Alle auswählen',
    own: { selectAll: 'Every plan' },
    ownText: 'Every plan',
    read: text('label'),
    tag: 'sb-checkbox-group',
  },
  {
    options: {
      label: 'City',
      options: [{ label: 'Berlin', value: 'b' }],
    },
    english: 'No matches',
    german: 'Keine Treffer',
    open: (el) => {
      const input = el.querySelector('input')!;
      input.value = 'zzz';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    },
    own: { empty: 'No such city' },
    ownText: 'No such city',
    read: text('[role="listbox"] li'),
    tag: 'sb-combobox',
  },
  {
    options: { items: [], label: 'Commands' },
    english: 'No matching commands',
    german: 'Keine passenden Befehle',
    own: { empty: 'Nothing to run' },
    ownText: 'Nothing to run',
    read: (el) => el.firstElementChild!.lastElementChild!.textContent?.trim(),
    tag: 'sb-command',
  },
  {
    options: {
      conflicts: [{ fields: [], intentId: 'a' }],
      keepMine: () => {},
      store: { clearConflict: () => {} },
    },
    english: 'Use theirs',
    german: 'Andere übernehmen',
    own: { useTheirs: 'Take the other' },
    ownText: 'Take the other',
    read: text('button:last-child'),
    tag: 'sb-conflict-notice',
  },
  {
    options: { label: 'Start' },
    english: 'Choose date',
    german: 'Datum wählen',
    own: { chooseDate: 'Pick a day' },
    ownText: 'Pick a day',
    read: (el) => el.querySelector('[data-date-picker-trigger] span')?.textContent,
    tag: 'sb-date-picker',
  },
  {
    options: {
      fields: [],
      initialValues: {},
      commit: () => {},
      parse: () => ({ data: {}, success: true }),
      submitLabel: 'Save',
    },
    english: 'Cancel',
    german: 'Abbrechen',
    own: { cancel: 'Back' },
    ownText: 'Back',
    read: text('button[type="button"]'),
    tag: 'sb-declarative-form',
  },
  {
    options: {
      body: 'Text',
      heading: 'Settings',
      open: true,
    },
    english: 'Close dialog',
    german: 'Dialog schließen',
    own: { close: 'Close settings' },
    ownText: 'Close settings',
    read: label('[data-dialog-close]'),
    tag: 'sb-dialog',
  },
  {
    options: { files: [new File(['a'], 'a.txt')], label: 'Files' },
    english: 'Remove a.txt',
    german: 'a.txt entfernen',
    own: { removeFile: (name: string) => `Take ${name} out` },
    ownText: 'Take a.txt out',
    read: label('[data-file-remove]'),
    tag: 'sb-file-input',
  },
  {
    options: { label: 'Seats' },
    english: 'Increase Seats',
    german: 'Seats erhöhen',
    own: { increase: (name: string) => `More ${name}` },
    ownText: 'More Seats',
    read: label('[data-number-step="1"]'),
    tag: 'sb-number-input',
  },
  {
    options: { page: 2, pageCount: 3 },
    english: 'Next',
    german: 'Weiter',
    own: { next: 'Older' },
    ownText: 'Older',
    read: text('li:last-child button'),
    tag: 'sb-pagination',
  },
  control('sb-radio-group', { ariaLabel: 'Terms' }),
  {
    options: { reapply: () => {}, rejects: [{ intentId: 'a' }], store: {} },
    english: 'Discard',
    german: 'Verwerfen',
    own: { discard: 'Forget' },
    ownText: 'Forget',
    read: text('button:last-child'),
    tag: 'sb-reject-notice',
  },
  {
    english: 'Reorder Ada',
    german: 'Ada verschieben',
    html: '<ul><li data-reorder-list-item="ada">Ada</li></ul>',
    own: { handle: (item: string) => `Move ${item}` },
    ownText: 'Move Ada',
    read: label('[data-reorder-list-handle]'),
    tag: 'sb-reorder-list',
  },
  {
    english: 'Decrease size',
    german: 'Verkleinern',
    html: '<div data-resizable-pane></div><div data-resizable-handle aria-label="Split"></div><div data-resizable-pane></div>',
    own: { decrease: 'Narrower' },
    ownText: 'Narrower',
    read: label('[data-resizable-step="decrease"]'),
    tag: 'sb-resizable',
  },
  control('sb-select', { ariaLabel: 'Terms' }),
  {
    options: { label: 'Price', mode: 'range' },
    english: 'Minimum',
    german: 'Minimum (von)',
    own: { lower: 'From' },
    ownText: 'From',
    read: label('[data-thumb-index="0"]'),
    tag: 'sb-slider',
  },
  {
    english: 'Loading',
    german: 'Wird geladen',
    own: { label: 'Fetching' },
    ownText: 'Fetching',
    read: text('[role="status"]'),
    tag: 'sb-spinner',
  },
  {
    ...control('sb-switch', {}),
    open: (el) => {
      el.setAttribute('label', 'Terms');
      required(el);
    },
  },
  {
    options: { online: true, pending: 1 },
    english: 'Saving 1 change.',
    german: 'Wird gespeichert: 1 Änderung.',
    own: { saving: () => 'Busy.' },
    ownText: 'Busy.',
    read: text('[data-sync-status]'),
    tag: 'sb-sync-status',
  },
  {
    options: { ...grid, caption: 'People' },
    english: 'Activate to sort',
    german: 'Zum Sortieren aktivieren',
    own: { sort: 'Press to sort' },
    ownText: 'Press to sort',
    read: (el) =>
      document.getElementById(
        el.querySelector('[role="columnheader"]')!.getAttribute('aria-describedby')!
      )?.textContent,
    tag: 'sb-table',
  },
  {
    english: 'Notifications',
    german: 'Benachrichtigungen',
    own: { region: 'Messages' },
    ownText: 'Messages',
    read: label('[role="region"]'),
    tag: 'sb-toaster',
  },
  {
    options: { ...grid, label: 'People' },
    english: 'Row 2 of 2',
    german: 'Zeile 2 von 2',
    own: { row: (position: number) => `Person ${position}` },
    ownText: 'Person 2',
    // The text is spoken, so each read moves the cursor again.
    read: (el) => {
      const list = el as unknown as virtualList.VirtualListElement;
      list.selectIndex(0);
      list.selectIndex(1);
      return text('[aria-live]')(el);
    },
    tag: 'sb-virtual-list',
  },
];

function mount({ html = '', open, options, tag }: Row): TextElement {
  const form = document.createElement('form');
  document.body.append(form);
  const el = document.createElement(tag) as TextElement;
  el.innerHTML = html;
  if (options !== undefined) Object.assign(el, options);
  form.append(el);
  open?.(el);
  return el;
}

beforeAll(() => {
  for (const module of [primitives, reorderList, table, virtualList, overlays, ui, forms]) {
    for (const [name, value] of Object.entries(module)) {
      // `defineView`, `defineElement` and the like take a definition.
      if (/^define[A-Z]/.test(name) && !/^define(?:Element|View)$/.test(name)) {
        (value as () => void)();
      }
    }
  }
});

afterEach(() => {
  document.body.replaceChildren();
  provideMessages(undefined);
  messageLocale.set(undefined);
  vi.restoreAllMocks();
});

describe('built-in text of a mounted element', () => {
  it.each(rows)('$tag follows the language, and its own messages first', async (row) => {
    provideMessages((locale) => (locale === 'de' ? de : undefined));
    const el = mount(row);
    await taskEnd();
    expect(row.read(el)).toBe(row.english);
    messageLocale.set('de');
    await taskEnd();
    expect(row.read(el)).toBe(row.german);
    el.messages = row.own;
    await taskEnd();
    expect(row.read(el)).toBe(row.ownText);
    el.messages = undefined;
    messageLocale.set('en');
    await taskEnd();
    expect(row.read(el)).toBe(row.english);
  });

  it.each(rows)('$tag follows a change it was out of the document for', async (row) => {
    provideMessages((locale) => (locale === 'de' ? de : undefined));
    const el = mount(row);
    const parent = el.parentElement!;
    el.remove();
    messageLocale.set('de');
    parent.append(el);
    // A dialog and a list come back closed.
    if (row.tag === 'sb-combobox') row.open!(el);
    await taskEnd();
    expect(row.read(el)).toBe(row.german);
  });

  it('every element with a messages property has a row', () => {
    const tags = [viewManifest, uiManifest].flatMap(({ modules }) =>
      modules.flatMap(({ declarations }) =>
        declarations.flatMap(({ members, tagName }) =>
          members.some(({ name }) => name === 'messages') ? [tagName] : []
        )
      )
    );
    expect(rows.map(({ tag }) => tag).sort()).toEqual(tags.sort());
  });
});

describe('the date picker', () => {
  it('formats its dates in the language of the catalog, unless it has a locale', async () => {
    const el = mount({ ...rows.find(({ tag }) => tag === 'sb-date-picker')! });
    Object.assign(el, { value: '2026-06-20' });
    messageLocale.set('de');
    await taskEnd();
    const value = (): string | null | undefined =>
      el.querySelector('[data-date-picker-trigger] span')?.textContent;
    expect(value()).toBe('20.06.2026');
    messageLocale.set('en-US');
    await taskEnd();
    expect(value()).toBe('Jun 20, 2026');
    Object.assign(el, { locale: 'de' });
    await taskEnd();
    expect(value()).toBe('20.06.2026');
  });
});

describe('the functions that render or open something', () => {
  const host = (): HTMLElement => {
    const element = document.createElement('div');
    document.body.append(element);
    return element;
  };

  it('follow the language in a template that a signal effect renders', () => {
    provideMessages((locale) => (locale === 'de' ? de : undefined));
    const element = host();
    const stop = effect(() => {
      render(
        html`${ui.spinner()}
        ${viewForms.fieldArray({
          items: ['a'],
          legend: 'Items',
          onAdd: () => {},
          onRemove: () => {},
          renderItem: () => html``,
        })}
        ${viewForms.formErrorSummary({ errors: [{ fieldId: 'a', label: 'A', message: 'No' }] })}`,
        element
      );
    });
    expect(element.textContent).toContain('Loading');
    messageLocale.set('de');
    expect(text('[role="status"]')(element)).toBe('Wird geladen');
    expect(label('[data-field-array-remove]')(element)).toBe('Eintrag 1 entfernen (Entfernen)');
    expect(text('[data-field-array-add]')(element)).toBe('Hinzufügen');
    expect(text('[role="alert"] p')(element)).toBe('Bitte prüfen Sie Folgendes');
    stop();
  });

  it('openDialog() and openDrawer() take messages, also in an update', async () => {
    provideMessages((locale) => (locale === 'de' ? de : undefined));
    for (const handle of [
      ui.openDialog({ messages: { close: 'Leave' }, onClose: () => {}, heading: 'A' }),
      ui.openDrawer({
        messages: { close: 'Leave' },
        onClose: () => {},
        placement: 'inline-end',
        heading: 'A',
      }),
    ]) {
      const close = (): string | null | undefined => label('[data-dialog-close]')(document.body);
      expect(close()).toBe('Leave');
      handle.update({ messages: {} });
      await taskEnd();
      expect(close()).toBe('Close dialog');
      messageLocale.set('de');
      await taskEnd();
      expect(close()).toBe('Dialog schließen');
      messageLocale.set(undefined);
      const overlay = document.querySelector('sb-dialog')!;
      handle.dispose();
      await expect.poll(() => overlay.isConnected).toBe(false);
    }
  });
});

describe('the errors of a form', () => {
  it('change language with it, and stay on the same fields', () => {
    provideMessages((locale) => (locale === 'de' ? de : undefined));
    const el = mount({
      options: {
        fields: [
          {
            kind: 'select',
            label: 'Plan',
            name: 'plan',
            options: [{ label: 'Free', value: 'free' }],
            required: true,
          },
          { kind: 'input', label: 'Name', name: 'name' },
        ],
        initialValues: { name: '', plan: '' },
        commit: () => {},
        parse: () => ({
          error: { issues: [{ message: '', path: ['name'] }] },
          success: false,
        }),
        submitLabel: 'Save',
      },
      tag: 'sb-declarative-form',
    } as unknown as Row);
    el.querySelector('form')!.requestSubmit();
    const summary = text('[data-validation-summary]');
    expect(summary(el)).toBe('Review the highlighted fields.');
    expect(el.textContent).toContain('Choose an option.');
    expect(el.textContent).toContain('Name is not valid.');
    messageLocale.set('de');
    expect(summary(el)).toBe('Prüfen Sie die markierten Felder.');
    expect(el.textContent).toContain('Wählen Sie eine Option.');
    expect(el.textContent).toContain('Name ist ungültig.');
    expect(el.textContent).not.toContain('Choose an option.');
    expect(validity(el)).toBe('Prüfen Sie die markierten Felder.');
  });
});

it('tsc reports a message that a translation lacks, in a group and as a group', () => {
  const { slider: _slider, ...withoutSlider } = de;
  // @ts-expect-error -- `slider` is missing
  const incomplete: MessageCatalog = withoutSlider;
  // @ts-expect-error -- `upper` is missing
  provideMessages(() => ({ slider: { lower: 'Von' } }));
  expect(incomplete).toBe(withoutSlider);
});
