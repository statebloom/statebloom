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
import { announce, mountAnnouncer } from '@statebloom/view/announcer';
import { createTable } from '@statebloom/view/table';
import { effect, html, nothing, render, signal, type TemplateResult } from '@statebloom/view/view';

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

/** `&v=a,b`: which of the ways below a variant case is built. */
const flags = new Set(new URLSearchParams(location.search).get('v')?.split(','));

/** An alert dialog opened in the ways ours could be: which part keeps VoiceOver from its message? */
CASES['variant-dialog'] = () => {
  const show = (event: Event): void => {
    const element = (event.currentTarget as HTMLElement).nextElementSibling as HTMLDialogElement;
    const answer = element.querySelector<HTMLElement>('[data-answer]')!;
    answer.toggleAttribute('autofocus', flags.has('autofocus'));
    element.showModal();
    if (flags.has('refocus')) answer.focus();
  };
  const answer = html`<button type="button" data-answer>Variant answer</button>`;
  return html`<button type="button" @click=${show}>Variant warning</button>
    <dialog
      role="alertdialog"
      aria-labelledby="variant-dialog-title"
      aria-describedby="variant-dialog-text"
    >
      <h2 id="variant-dialog-title">Variant title</h2>
      <p id="variant-dialog-text">Variant message.</p>
      ${flags.has('close') ? html`<button type="button" aria-label="Close">x</button>` : ''}
      ${
        flags.has('bare')
          ? answer
          : html`<div
              data-content
              role=${flags.has('generic') ? nothing : 'group'}
              aria-labelledby=${flags.has('named') ? 'variant-dialog-title' : nothing}
              aria-label=${flags.has('other') ? 'Variant content' : nothing}
              tabindex="0"
            >
              ${answer}
            </div>`
      }
    </dialog>`;
};

/** An error that appears under a field and describes it. */
CASES['variant-error'] = () => {
  const failed = signal(false);
  const host = document.createElement('div');
  const text = 'Variant error text.';
  const error = (): TemplateResult => {
    if (flags.has('self')) return html`<p id="variant-error" role="alert">${text}</p>`;
    if (flags.has('inner'))
      return html`<p id="variant-error"><span role="alert">${text}</span></p>`;
    if (flags.has('outer')) return html`<div role="alert"><p id="variant-error">${text}</p></div>`;
    if (flags.has('hidden'))
      return html`<p role="alert">${text}</p>
        <span hidden id="variant-error">${text}</span>`;
    return html`<p id="variant-error">${text}</p>`;
  };
  effect(() => {
    render(
      html`<label for="variant-field">Variant field</label>
        <input
          id="variant-field"
          value="variant value"
          aria-invalid=${String(failed())}
          aria-describedby="variant-error"
        />${failed() ? error() : ''}`,
      host
    );
  });
  const check = (): void => {
    failed.set(true);
    if (flags.has('announce')) announce(text);
  };
  return html`${host}<button type="button" @click=${check}>Variant check</button>`;
};

/** A trigger named by a label and its value, whose popup closes with a choice and an announcement. */
CASES['variant-trigger'] = () => {
  let open = false;
  let value = 'No date';
  const host = document.createElement('div');
  const trigger = (): HTMLElement => host.querySelector<HTMLElement>('[data-trigger]')!;
  const choose = (): void => {
    value = 'June 1';
    const delay = [...flags].find((flag) => flag.startsWith('delay'))?.slice(5);
    if (delay !== undefined) setTimeout(() => announce('Variant range chosen.'), Number(delay));
    if (flags.has('first')) trigger().focus();
    open = false;
    paint();
    if (!flags.has('first')) trigger().focus();
  };
  const paint = (): void => {
    render(
      html`${
          flags.has('span')
            ? html`<span id="variant-label">Variant date</span>`
            : html`<label id="variant-label" for=${flags.has('for') ? 'variant-trigger' : nothing}
                >Variant date</label
              >`
        }
        <button
          type="button"
          id="variant-trigger"
          data-trigger
          aria-haspopup=${flags.has('nopopup') ? nothing : 'dialog'}
          aria-expanded=${String(open)}
          aria-labelledby=${
            flags.has('self') ? 'variant-trigger variant-value' : 'variant-label variant-value'
          }
          aria-label=${flags.has('self') ? 'Variant date' : nothing}
          @click=${() => {
            open = true;
            paint();
            host.querySelector<HTMLElement>('[data-day]')?.focus();
          }}
        >
          <span id="variant-value">${value}</span>
        </button>
        ${
          open
            ? html`<div role="dialog" aria-label="Variant calendar">
                <button type="button" data-day @click=${choose}>Variant day</button>
              </div>`
            : ''
        }`,
      host
    );
  };
  paint();
  return html`${host}<button type="button">Variant other</button>`;
};

/** A grid that moves by row, in the ways a row could be read. */
CASES['variant-grid'] = () => {
  const rows = [
    ['Apple', 'Red'],
    ['Lemon', 'Yellow'],
    ['Plum', 'Purple'],
  ];
  const byCell = flags.has('cell') || flags.has('named');
  let at = 0;
  let onCell = false;
  const grid = (): HTMLElement => document.querySelector<HTMLElement>('[data-variant-grid]')!;
  const show = (): void => {
    const row = grid().querySelectorAll<HTMLElement>('[data-row]')[at]!;
    for (const cell of grid().querySelectorAll('[role=gridcell]')) {
      cell.removeAttribute('id');
      cell.removeAttribute('aria-labelledby');
    }
    const cell = row.firstElementChild!;
    if (!byCell && !onCell) {
      grid().setAttribute('aria-activedescendant', row.id);
    } else {
      cell.id = `${row.id}-${onCell ? 'cell' : 'lead'}`;
      if (flags.has('named') && !onCell) {
        const rest = row.lastElementChild!;
        rest.id = `${row.id}-rest`;
        cell.setAttribute('aria-labelledby', `${cell.id} ${rest.id}`);
      }
      grid().setAttribute('aria-activedescendant', cell.id);
    }
    if (flags.has('self')) {
      if (onCell) row.removeAttribute('aria-labelledby');
      else row.setAttribute('aria-labelledby', row.id);
    }
    if (flags.has('live') && !onCell) {
      document.querySelector('[data-variant-live]')!.textContent = `Row ${at + 1} of 3`;
    }
  };
  const move = (event: KeyboardEvent): void => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (step !== undefined) at = Math.min(Math.max(at + step, 0), 2);
    else if (event.key === 'ArrowRight') onCell = true;
    else return;
    event.preventDefault();
    show();
  };
  queueMicrotask(show);
  return html`<div
      data-variant-grid
      role=${flags.has('tree') ? 'treegrid' : 'grid'}
      tabindex="0"
      aria-label="Variant grid"
      @keydown=${move}
    >
      ${rows.map(
        (cells, index) =>
          html`<div
            data-row
            role="row"
            id=${`variant-row-${index}`}
            aria-selected=${flags.has('tree') ? 'false' : nothing}
            aria-label=${flags.has('rowlabel') ? cells.join(' ') : nothing}
            style="display: grid; grid-auto-flow: column"
          >
            ${cells.map((label) => html`<span role="gridcell">${label}</span>`)}
          </div>`
      )}
    </div>
    <div data-variant-live aria-live="polite" class="sr-only"></div>`;
};

/** Leaving a button in a cell for the grid, whose active descendant is that cell. */
CASES['variant-leave'] = () => {
  const leave = (event: KeyboardEvent): void => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    const grid = event.currentTarget as HTMLElement;
    const point = (): void => grid.setAttribute('aria-activedescendant', 'variant-leave-cell');
    if (flags.has('before')) grid.removeAttribute('aria-activedescendant');
    grid.focus();
    if (flags.has('sync')) grid.removeAttribute('aria-activedescendant');
    if (flags.has('sync') || flags.has('before')) point();
    if (flags.has('after')) {
      setTimeout(() => {
        grid.removeAttribute('aria-activedescendant');
        if (flags.has('frame')) requestAnimationFrame(point);
        else point();
      });
    }
  };
  return html`<div
    role="grid"
    tabindex="0"
    aria-label="Variant leave"
    aria-activedescendant="variant-leave-cell"
    @keydown=${leave}
  >
    <div role="row">
      <span role="gridcell" id="variant-leave-cell"
        ><button type="button" tabindex="-1">Variant archive</button></span
      >
    </div>
  </div>`;
};

/** A status written `at<ms>` after the page was built, into a region mounted at once. */
CASES['variant-load'] = () => {
  const at = Number([...flags].find((flag) => flag.startsWith('at'))?.slice(2));
  const text = 'Variant status at load.';
  const own = document.createElement('div');
  own.setAttribute('role', 'status');
  if (flags.has('own')) {
    setTimeout(() => (own.textContent = text), at);
  } else {
    mountAnnouncer();
    setTimeout(() => announce(text), at);
  }
  return html`${own}
    <label>Variant range <input type="range" min="0" max="100" value="40" /></label>
    <p>Variant page</p>
    <button type="button">Variant action</button>`;
};

const name = new URLSearchParams(location.search).get('case') ?? '';
const demo = document.querySelector<HTMLElement>('.gallery-demo');
const build = CASES[name];
if (!demo || !build) throw new Error(`fixture: unknown case "${name}"`);
render(build(), demo);
