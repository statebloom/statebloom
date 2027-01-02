// States that #418 lists and no gallery demo shows, for the screen reader runs only:
// `/fixture.html?case=<name>`. Built beside the gallery by build-fixture.mjs.
import '@statebloom/ui/styles.css';
import { button } from '@statebloom/ui/button';
import { callout, defineCallout } from '@statebloom/ui/callout';
import { openDialog } from '@statebloom/ui/dialog';
import { emptyState } from '@statebloom/ui/empty-state';
import { defineErrorState } from '@statebloom/ui/error-state';
import { contextMenuTriggerClass, menuContentClass, menuItemClass } from '@statebloom/ui/menu';
import { popoverContentClass, popoverTriggerClass } from '@statebloom/ui/popover';
import { segmentedControlClass, segmentedItemClass } from '@statebloom/ui/segmented-control';
import { spinner } from '@statebloom/ui/spinner';
import { defineToggleGroup } from '@statebloom/view/primitives';
import {
  defineContextMenu,
  definePopover,
  defineToaster,
  toast,
  type PopoverElement,
} from '@statebloom/view/overlays';
import { createTable } from '@statebloom/view/table';
import { effect, html, nothing, render, signal, type TemplateResult } from '@statebloom/view';

const menu = (): TemplateResult =>
  html`<div data-context-menu-content aria-label="Row actions" class=${menuContentClass()}>
    <button type="button" data-context-menu-item class=${menuItemClass()}>Open</button>
    <button type="button" data-context-menu-item class=${menuItemClass()}>Rename</button>
  </div>`;

const WRITTEN_ERROR_STATE = `<sb-error-state>
    <p data-error-state-message>Members did not load.</p>
    <div data-error-state-actions><a href="#members">Retry</a></div>
  </sb-error-state>`;

const CASES: Record<string, () => TemplateResult> = {
  // A popover that a control inside it closes with `close()`.
  'popover-close': () => {
    definePopover();
    const done = (event: Event): void =>
      void (event.currentTarget as HTMLElement).closest<PopoverElement>('sb-popover')!.close();
    return html`<sb-popover>
      <button type="button" data-popover-trigger class=${popoverTriggerClass()}>Share</button>
      <div
        data-popover-content
        role="dialog"
        aria-label="Share this document"
        class=${popoverContentClass()}
      >
        ${button({ size: 'sm' }, 'Copy link')}
        ${button({ size: 'sm', variant: 'outline', onClick: done }, 'Done')}
      </div>
    </sb-popover>`;
  },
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
              heading: 'No matches',
              headingLevel: 2,
            })
          : html`<p>Three members (${count})</p>`,
        host
      );
    });
    return html`${button({ onClick: () => empty.set(true) }, 'Filter members')}
    ${button({ onClick: () => renders.set(renders() + 1) }, 'Render again')} ${host}`;
  },
  // A callout that answers an action is announced once, and not again by the next render.
  callout: () => {
    const saved = signal(false);
    const renders = signal(0);
    const host = document.createElement('div');
    effect(() => {
      const count = renders();
      render(
        saved()
          ? callout({ announce: true, heading: 'Invitation sent', tone: 'success' })
          : html`<p>No invitation yet (${count})</p>`,
        host
      );
    });
    return html`${button({ onClick: () => saved.set(true) }, 'Save')}
    ${button({ onClick: () => renders.set(renders() + 1) }, 'Render again')} ${host}`;
  },
  // The same callout with its lines written inside the tag.
  'written-callout': () => {
    defineCallout();
    const saved = signal(false);
    const renders = signal(0);
    const host = document.createElement('div');
    effect(() => {
      const count = renders();
      render(
        html`<p>Renders: ${count}</p>
          ${
            saved()
              ? html`<sb-callout announce tone="success">
                  <h2 data-callout-heading>Invitation sent</h2>
                  <p data-callout-description>They have seven days to accept.</p>
                </sb-callout>`
              : nothing
          }`,
        host
      );
    });
    return html`${button({ onClick: () => saved.set(true) }, 'Save')}
    ${button({ onClick: () => renders.set(renders() + 1) }, 'Render again')} ${host}`;
  },
  // An error state with written lines that a script adds to the page.
  'written-error-state': () => {
    defineErrorState();
    const host = document.createElement('div');
    const load = (): void => {
      host.innerHTML = WRITTEN_ERROR_STATE;
    };
    return html`${button({ onClick: load }, 'Load members')} ${host}`;
  },
  // One that came with the page: it turns into an alert when the element is registered.
  'written-error-state-upgrade': () => {
    // Parsed, as in a page from a server: WebKit never upgrades a tag that lit-html cloned before its
    // element was defined.
    const host = document.createElement('div');
    host.innerHTML = WRITTEN_ERROR_STATE;
    return html`${button({ onClick: () => defineErrorState() }, 'Run the scripts')} ${host}`;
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
          onClick: () => {
            loading.set(true);
            toast.success('Changes saved.', { duration: 60_000 });
          },
        },
        'Save and reload'
      )}
      ${host}<sb-toaster></sb-toaster>`;
  },
  // A success toast on a toaster whose timer is off stays, and is not said again.
  'toast-off': () => {
    defineToaster();
    return html`${button({ onClick: () => toast.success('Draft stored.') }, 'Store draft')}
      <sb-toaster duration="off"></sb-toaster>`;
  },
  // A toast raised inside an open modal dialog is heard once and can be reached with F6.
  'toast-in-dialog': () => {
    defineToaster();
    const open = (): void => {
      const handle = openDialog({
        heading: 'Edit member',
        actions: [
          {
            label: 'Apply',
            onSelect: () => void toast.error('Could not apply the change.', { duration: 60_000 }),
          },
        ],
        onClose: () => handle.dispose(),
      });
    };
    return html`${button({ onClick: open }, 'Edit member…')}<sb-toaster></sb-toaster>`;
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
    return html`<sb-toggle-group aria-label="Formatting" class=${segmentedControlClass()} multiple>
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
    container.className = 'gallery-virtual-list';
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
      table.apply({ result: { count: rows.length, rows, start: 0 }, kind: 'reset' });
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

/**
 * Plain controls whose state changes on click, written with ARIA alone. They show which changes a
 * reader says by itself, for the same comparison.
 */
CASES['reference-states'] = () => {
  const flip = (attribute: string, on: string, off: string) => (event: Event) => {
    const control = event.currentTarget as HTMLElement;
    control.setAttribute(attribute, control.getAttribute(attribute) === on ? off : on);
  };
  return html`<button
      type="button"
      aria-pressed="false"
      @click=${flip('aria-pressed', 'true', 'false')}
    >
      Reference toggle
    </button>
    <button type="button" aria-current="false" @click=${flip('aria-current', 'page', 'false')}>
      Reference page
    </button>
    <label for="reference-field">Reference field</label>
    <input
      id="reference-field"
      value="reference value"
      aria-invalid="true"
      aria-describedby="reference-error"
    />
    <p id="reference-error">Reference error text.</p>
    <label for="reference-alert-field">Reference alert field</label>
    <input
      id="reference-alert-field"
      value="reference value"
      aria-invalid="true"
      aria-describedby="reference-alert"
    />
    <p id="reference-alert" role="alert">Reference alert text.</p>
    <label for="reference-disabled">Reference disabled</label>
    <input id="reference-disabled" role="combobox" aria-expanded="false" disabled value="Lisbon" />
    <span id="reference-label">Reference date</span>
    <button
      type="button"
      aria-labelledby="reference-label reference-value"
      @click=${(event: Event) => {
        (event.currentTarget as HTMLElement).firstElementChild!.textContent = 'June 1';
      }}
    >
      <span id="reference-value">No date</span>
    </button>
    <div role="toolbar" aria-label="Reference tools">
      <button type="button" aria-pressed="true">Reference tool</button>
    </div>
    <table>
      <tr>
        <th scope="col" aria-sort="none">
          <button
            type="button"
            @click=${(event: Event) => {
              (event.currentTarget as HTMLElement).parentElement!.ariaSort = 'ascending';
            }}
          >
            Reference column
          </button>
        </th>
      </tr>
      <tr>
        <td>Reference cell</td>
      </tr>
    </table>`;
};

/** Text that a script turns into an alert, as a written error state is when its element is registered. */
CASES['reference-alert'] = () =>
  html`<button
      type="button"
      @click=${(event: Event) =>
        (event.currentTarget as HTMLElement).nextElementSibling!.setAttribute('role', 'alert')}
    >
      Reference alert
    </button>
    <div><p>Reference alert text.</p></div>`;

/** A select with none of the package's code around it. */
CASES['reference-select'] = () =>
  html`<label>
    Reference city
    <select>
      <option value="">Choose a city</option>
      <option value="bgo">Bergen</option>
    </select>
  </label>`;

/** A group of links as the side navigation's, written with `<details>` alone and no styles. */
CASES['reference-details'] = () =>
  html`<details>
    <summary>Reference group</summary>
    <ul>
      ${['Reference one', 'Reference two', 'Reference three', 'Reference four'].map(
        (label) => html`<li><a href="#reference">${label}</a></li>`
      )}
    </ul>
  </details>`;

/**
 * File inputs with each way to a label, with and without a description, for the authored form of the file
 * input. The last four have their label around them and are named a second time.
 */
CASES['reference-files'] = () =>
  html`<p>
      <label>Reference around <input type="file" /></label>
    </p>
    <p>
      <label>
        Reference around described <input type="file" aria-describedby="reference-file-hint" />
      </label>
    </p>
    <p>
      <label for="reference-file-for">Reference apart</label>
      <input type="file" id="reference-file-for" />
    </p>
    <p>
      <label for="reference-file-described">Reference apart described</label>
      <input type="file" id="reference-file-described" aria-describedby="reference-file-hint" />
    </p>
    <p>
      <label for="reference-file-both">
        Reference both <input type="file" id="reference-file-both" />
      </label>
    </p>
    <p>
      <label id="reference-file-label">
        Reference labelledby <input type="file" aria-labelledby="reference-file-label" />
      </label>
    </p>
    <p>
      <label>
        <span id="reference-file-text">Reference text</span>
        <input type="file" aria-labelledby="reference-file-text" />
      </label>
    </p>
    <p>
      <label>Reference aria <input type="file" aria-label="Reference aria" /></label>
    </p>
    <p id="reference-file-hint">Reference file hint.</p>`;

/** A popup that closes as the package's do: the state is set, the popup hidden, then focus returns. */
CASES['reference-popup'] = () => {
  const show = (event: Event): void => {
    const trigger = event.currentTarget as HTMLElement;
    const popup = trigger.nextElementSibling as HTMLElement;
    trigger.ariaExpanded = 'true';
    popup.hidden = false;
    popup.querySelector('button')?.focus();
  };
  const hide = (event: KeyboardEvent): void => {
    if (event.key !== 'Escape') return;
    const popup = event.currentTarget as HTMLElement;
    const trigger = popup.previousElementSibling as HTMLElement;
    trigger.ariaExpanded = 'false';
    popup.hidden = true;
    trigger.focus();
  };
  return html`<button type="button" aria-expanded="false" @click=${show}>Reference popup</button>
    <div role="dialog" aria-label="Reference dialog" hidden @keydown=${hide}>
      <button type="button">Reference action</button>
    </div>
    <div role="menubar" aria-label="Reference bar">
      <button type="button" role="menuitem">Reference item</button>
    </div>`;
};

/** A popover tied to its button by HTML alone, with the button in a box of its own as the app shell's. */
CASES['reference-popover'] = () =>
  html`<div>
      <button type="button" popovertarget="reference-popover">Reference popover</button>
    </div>
    <p>Reference text between.</p>
    <div popover id="reference-popover"><button type="button">Reference inside</button></div>`;

/** Native modal dialogs: one that opens on a field with a value, and an alert dialog with a message. */
CASES['reference-dialogs'] = () => {
  const show = (event: Event): void =>
    (event.currentTarget as HTMLElement).nextElementSibling!.closest('dialog')!.showModal();
  return html`<button type="button" @click=${show}>Reference form</button>
    <dialog aria-labelledby="reference-form-title" aria-describedby="reference-form-text">
      <h2 id="reference-form-title">Reference form title</h2>
      <p id="reference-form-text">Reference form text.</p>
      <label>Reference name <input autofocus value="Quarterly report" /></label>
    </dialog>
    <button type="button" @click=${show}>Reference warning</button>
    <dialog
      role="alertdialog"
      aria-labelledby="reference-warning-title"
      aria-describedby="reference-warning-text"
    >
      <h2 id="reference-warning-title">Reference warning title</h2>
      <p id="reference-warning-text">Reference warning text.</p>
      <button type="button" autofocus>Reference answer</button>
    </dialog>`;
};

/** A grid whose active descendant is the whole row, as the virtual list's is, with no live region. */
CASES['reference-rows'] = () => {
  const move = (event: KeyboardEvent): void => {
    const grid = event.currentTarget as HTMLElement;
    const at = Number(grid.getAttribute('aria-activedescendant')?.split('-').at(-1));
    const next = at + ({ ArrowDown: 1, ArrowUp: -1 }[event.key] ?? 0);
    if (!document.getElementById(`reference-row-${next}`)) return;
    event.preventDefault();
    grid.setAttribute('aria-activedescendant', `reference-row-${next}`);
  };
  return html`<div
    role="grid"
    tabindex="0"
    aria-label="Reference rows"
    aria-activedescendant="reference-row-1"
    @keydown=${move}
  >
    ${['Apple', 'Lemon', 'Plum'].map(
      (label, index) =>
        html`<div role="row" id=${`reference-row-${String(index + 1)}`}>
          <span role="gridcell">${label}</span> <span role="gridcell">Fruit</span>
        </div>`
    )}
  </div>`;
};

/** The three ways to write an assertive region, each filled by its button. */
CASES['reference-alerts'] = () => {
  const fill = (text: string) => (event: Event) => {
    const region = (event.currentTarget as HTMLElement).nextElementSibling!;
    region.textContent = text;
  };
  return html`<button type="button" @click=${fill('Both were set.')}>Role and live</button>
    <div role="alert" aria-live="assertive" aria-atomic="true"></div>
    <button type="button" @click=${fill('Role was set.')}>Role only</button>
    <div role="alert"></div>
    <button type="button" @click=${fill('Live was set.')}>Live only</button>
    <div aria-live="assertive" aria-atomic="true"></div>`;
};

/** A status that fills itself soon after the page has loaded, and a range input. */
CASES['reference-load'] = () => {
  const status = document.createElement('div');
  status.setAttribute('role', 'status');
  setTimeout(() => {
    status.textContent = 'Reference status after load.';
  }, 1500);
  return html`${status}
    <label>Reference range <input type="range" min="0" max="100" value="40" /></label>
    <p>Reference text after the range.</p>
    <table role="grid" aria-label="Reference days">
      <tr>
        <td role="gridcell" tabindex="0" aria-selected="true">Reference day one</td>
        <td role="gridcell" tabindex="-1" aria-selected="false">Reference day two</td>
      </tr>
    </table>`;
};

/** A grid driven by aria-activedescendant, without a live region of its own. */
CASES['reference-grid'] = () => {
  const move = (event: KeyboardEvent): void => {
    const grid = event.currentTarget as HTMLElement;
    const [, row, column] = (grid.getAttribute('aria-activedescendant') ?? '').split('_');
    const by = { ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [-1, 0] }[
      event.key
    ];
    if (by === undefined) return;
    event.preventDefault();
    const id = `reference_${Number(row) + by[0]!}_${Number(column) + by[1]!}`;
    if (document.getElementById(id)) grid.setAttribute('aria-activedescendant', id);
  };
  return html`<div
    role="grid"
    tabindex="0"
    aria-label="Reference grid"
    aria-activedescendant="reference_1_0"
    @keydown=${move}
  >
    <div role="row">
      ${['Fruit', 'Colour'].map((label) => html`<span role="columnheader">${label} </span>`)}
    </div>
    ${[
      ['Apple', 'Red'],
      ['Lemon', 'Yellow'],
      ['Plum', 'Purple'],
    ].map(
      (cells, row) =>
        html`<div role="row">
          ${cells.map(
            (label, column) =>
              html`<span role="gridcell" id=${`reference_${String(row + 1)}_${String(column)}`}
                >${label}
              </span>`
          )}
        </div>`
    )}
  </div>`;
};

/**
 * Two changes at once, of which a reader may cut off the first: plain controls that do what the
 * package's do at the moments where that was seen (#464).
 */
CASES['reference-interruptions'] = () => {
  const host = document.createElement('div');
  host.innerHTML = `
    <div role="menu" aria-label="Reference menu">
      <button type="button" role="menuitem" aria-haspopup="menu" aria-expanded="false" id="ref-owner">Reference owner</button>
      <div role="menu" aria-labelledby="ref-owner" id="ref-submenu" hidden>
        <button type="button" role="menuitem">Reference subitem</button>
        <button type="button" role="menuitem">Reference other</button>
      </div>
    </div>
    <button type="button" id="ref-open-value">Reference value dialog</button>
    <dialog aria-labelledby="ref-value-title" id="ref-value-dialog">
      <h2 id="ref-value-title">Reference value title</h2>
      <span id="ref-folder">Reference folder</span>
      <button type="button">Close</button>
      <div role="combobox" tabindex="0" aria-haspopup="listbox" aria-expanded="false" aria-labelledby="ref-folder" id="ref-folder-value">Choose</div>
    </dialog>
    <button type="button" id="ref-open-command">Reference command dialog</button>
    <dialog aria-labelledby="ref-command-title" id="ref-command-dialog">
      <h2 id="ref-command-title">Reference command title</h2>
      <input role="combobox" autofocus aria-label="Reference commands" aria-haspopup="grid" aria-expanded="true" aria-controls="ref-command-grid" />
      <div role="grid" aria-label="Reference commands" id="ref-command-grid">
        <div role="row"><span role="gridcell" aria-selected="true">Reference first command</span></div>
        <div role="row"><span role="gridcell" aria-selected="false">Reference second command</span></div>
      </div>
    </dialog>
    <label>Reference city <input role="combobox" aria-haspopup="listbox" aria-expanded="false" aria-controls="ref-cities" id="ref-city" /></label>
    <div role="listbox" aria-label="Reference cities" id="ref-cities" hidden>
      <div role="option" aria-selected="true" id="ref-berlin">Berlin</div>
    </div>
    <div role="status" id="ref-count"></div>
    <label>Reference email <input aria-invalid="true" aria-describedby="ref-email-error" /></label>
    <p role="alert" id="ref-email-error">Reference email error, a sentence.</p>
    <label>Reference topic <select><option>Choose a topic</option></select></label>
    <label>Reference password <input type="password" /></label>
    <h2 aria-live="polite" id="ref-month">December 2026</h2>
    <div role="grid" aria-label="Reference days" id="ref-days">
      <div role="row"><button type="button" role="gridcell">Reference December day</button></div>
      <div role="row"><button type="button" role="gridcell" aria-disabled="true">Reference January day</button></div>
    </div>`;
  const get = (id: string): HTMLElement => host.querySelector<HTMLElement>(`#${id}`)!;
  const onKey = (id: string, key: string, run: () => void): void =>
    get(id).addEventListener('keydown', (event) => {
      if (event.key !== key) return;
      event.preventDefault();
      run();
    });
  // By script, as a component does: Safari then puts the caret at the end of the value.
  (get('ref-city') as HTMLInputElement).value = 'Berlin';
  onKey('ref-owner', 'ArrowRight', () => {
    get('ref-submenu').hidden = false;
    get('ref-owner').ariaExpanded = 'true';
    get('ref-submenu').querySelector('button')!.focus();
  });
  get('ref-open-value').addEventListener('click', () => {
    (get('ref-value-dialog') as HTMLDialogElement).showModal();
    get('ref-folder-value').focus();
    // A custom element's trigger writes its state and label once more after it took the focus.
    get('ref-folder-value').ariaExpanded = 'false';
    get('ref-folder-value').textContent = 'Reference inbox';
  });
  get('ref-open-command').addEventListener('click', () =>
    (get('ref-command-dialog') as HTMLDialogElement).showModal()
  );
  onKey('ref-city', 'ArrowDown', () => {
    get('ref-cities').hidden = false;
    get('ref-city').ariaExpanded = 'true';
    get('ref-city').setAttribute('aria-activedescendant', 'ref-berlin');
    setTimeout(() => {
      get('ref-count').textContent = '1 result';
    }, 400);
  });
  onKey('ref-days', 'PageDown', () => {
    get('ref-month').textContent = 'January 2027';
    get('ref-days').querySelectorAll('button')[1]!.focus();
  });
  return html`${host}`;
};

const name = new URLSearchParams(location.search).get('case') ?? '';
const demo = document.querySelector<HTMLElement>('.gallery-demo');
const build = Object.hasOwn(CASES, name) ? CASES[name] : undefined;
if (!demo || !build) throw new Error(`fixture: unknown case "${name}"`);
render(build(), demo);
