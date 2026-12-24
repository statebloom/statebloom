// States that #418 lists and no gallery demo shows, for the screen reader runs only:
// `/fixture.html?case=<name>`. Built beside the gallery by build-fixture.mjs.
import '@statebloom/ui/styles.css';
import { button } from '@statebloom/ui/button';
import { dialog } from '@statebloom/ui/dialog';
import { emptyState } from '@statebloom/ui/emptyState';
import { contextMenuTriggerClass, menuContentClass, menuItemClass } from '@statebloom/ui/menu';
import { segmentedControlClass, segmentedItemClass } from '@statebloom/ui/segmented-control';
import { spinner } from '@statebloom/ui/spinner';
import { defineToggleGroup } from '@statebloom/view';
import { defineContextMenu, defineToaster, toast } from '@statebloom/view/overlays';
import { createTable } from '@statebloom/view/table';
import { effect, html, render, signal, type TemplateResult } from '@statebloom/view/view';

const menu = (): TemplateResult =>
  html`<div data-context-menu-content aria-label="Row actions" class=${menuContentClass()}>
    <button type="button" data-context-menu-item class=${menuItemClass()}>Open</button>
    <button type="button" data-context-menu-item class=${menuItemClass()}>Rename</button>
  </div>`;

const CASES: Record<string, () => TemplateResult> = {
  // An empty state that answers a filter is announced once, and not again by the next render.
  'empty-state': () => {
    const empty = signal(false);
    const renders = signal(0);
    const host = document.createElement('div');
    effect(() => {
      const count = renders();
      render(
        empty()
          ? emptyState({
              announce: true,
              description: 'No members match the filter.',
              title: 'No matches',
            })
          : html`<p>Three members (${count})</p>`,
        host
      );
    });
    return html`${button({ on: { click: () => empty.set(true) } }, 'Filter members')}
    ${button({ on: { click: () => renders.set(renders() + 1) } }, 'Render again')} ${host}`;
  },
  // One click shows a spinner and raises a toast; both are heard.
  'spinner-and-toast': () => {
    defineToaster();
    const loading = signal(false);
    const host = document.createElement('div');
    effect(() => {
      render(loading() ? spinner({ label: 'Loading members' }) : html`<p>Ready</p>`, host);
    });
    return html`${button(
        {
          on: {
            click: () => {
              loading.set(true);
              toast.success('Changes saved.', { duration: 60_000 });
            },
          },
        },
        'Save and reload'
      )}
      ${host}<sb-toaster></sb-toaster>`;
  },
  // A success toast on a toaster whose timer is off stays, and is not said again.
  'toast-off': () => {
    defineToaster();
    return html`${button({ on: { click: () => toast.success('Draft stored.') } }, 'Store draft')}
      <sb-toaster duration="off"></sb-toaster>`;
  },
  // A toast raised inside an open modal dialog is heard once and can be reached with F6.
  'toast-in-dialog': () => {
    defineToaster();
    const open = (): void => {
      const handle = dialog({
        title: 'Edit member',
        actions: [
          {
            label: 'Apply',
            onSelect: () => toast.error('Could not apply the change.', { duration: 60_000 }),
          },
        ],
        onClose: () => handle.destroy(),
      });
    };
    return html`${button({ on: { click: open } }, 'Edit member…')}<sb-toaster></sb-toaster>`;
  },
  // A card with a link keeps its link; a table row keeps its role.
  'context-menu': () => {
    defineContextMenu();
    return html`<sb-context-menu>
        <div
          data-context-menu-trigger
          role="group"
          aria-label="Budget card"
          class=${contextMenuTriggerClass()}
        >
          <a href="#budget">Open the budget</a>
        </div>
        ${menu()}
      </sb-context-menu>
      <sb-context-menu>
        <table>
          <caption>
            Files
          </caption>
          <thead>
            <tr>
              <th scope="col">Name</th>
              <th scope="col">Size</th>
            </tr>
          </thead>
          <tbody>
            <tr data-context-menu-trigger>
              <td>Notes.txt</td>
              <td>4 KB</td>
            </tr>
          </tbody>
        </table>
        ${menu()}
      </sb-context-menu>`;
  },
  // A nested role="group" is not a second toolbar.
  'toggle-group': () => {
    defineToggleGroup();
    const item = (value: string, label: string): TemplateResult =>
      html`<sb-toggle class=${segmentedItemClass()} value=${value}>${label}</sb-toggle>`;
    return html`<sb-toggle-group
      aria-label="Formatting"
      class=${segmentedControlClass()}
      type="multiple"
    >
      <div role="group" aria-label="Weight">${item('bold', 'Bold')} ${item('light', 'Light')}</div>
      <div role="group" aria-label="Slant">${item('italic', 'Italic')}</div>
    </sb-toggle-group>`;
  },
  // A cell cut off with an ellipsis is read in full, and a cell with a button says so.
  table: () => {
    const rows = Array.from({ length: 40 }, (_, index) => ({
      id: `row-${index}`,
      title: `Annual calibration summary for the northern facility, part ${index + 1}`,
    }));
    const container = document.createElement('div');
    container.className = 'gallery-vlist';
    container.style.cssText = 'position: relative; overflow: auto; height: 252px; width: 280px;';
    queueMicrotask(() => {
      const table = createTable<(typeof rows)[number]>({
        caption: 'Reports',
        columns: [
          { key: 'title', header: 'Title', cell: (row) => row.title, sortable: true },
          {
            key: 'action',
            header: 'Action',
            cell: (row) => html`<button type="button">Archive ${row.id}</button>`,
          },
        ],
        container,
        rowHeight: 36,
        rowId: (row) => row.id,
        viewportHeight: 216,
      });
      table.apply({ result: { count: rows.length, rows, start: 0 }, type: 'reset' });
    });
    return html`${container}`;
  },
};

/**
 * A listbox written straight from the WAI-ARIA pattern, with none of the package's code. When a reader
 * leaves a state out here too, the omission is the reader's and says nothing about `sb-select`.
 */
const reference = (): TemplateResult => {
  const move = (event: KeyboardEvent): void => {
    const list = event.currentTarget as HTMLElement;
    const options = [...list.querySelectorAll<HTMLElement>('[role=option]')];
    const at = options.findIndex(({ id }) => id === list.getAttribute('aria-activedescendant'));
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (step !== undefined) {
      event.preventDefault();
      const next = options[Math.min(Math.max(at + step, 0), options.length - 1)];
      if (next) list.setAttribute('aria-activedescendant', next.id);
    } else if (event.key === ' ') {
      event.preventDefault();
      const option = options[at];
      option?.setAttribute('aria-selected', String(option.ariaSelected !== 'true'));
    }
  };
  return html`<div
    role="listbox"
    tabindex="0"
    aria-label="Reference topics"
    aria-multiselectable="true"
    aria-activedescendant="reference-0"
    @keydown=${move}
  >
    ${['Billing', 'Security', 'Releases'].map(
      (label, index) =>
        html`<div role="option" id=${`reference-${index}`} aria-selected=${String(index === 1)}>
          ${label}
        </div>`
    )}
  </div>`;
};
CASES['reference-listbox'] = reference;

const name = new URLSearchParams(location.search).get('case') ?? '';
const demo = document.querySelector<HTMLElement>('.gallery-demo');
const build = CASES[name];
if (!demo || !build) throw new Error(`fixture: unknown case "${name}"`);
render(build(), demo);
