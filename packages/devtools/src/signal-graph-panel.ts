// The dev signal-graph panel: a plain `HTMLElement` + lit-html overlay that owns the ⌥⇧G hotkey and,
// for one selected signal, computed or effect, shows what it read (sources), what reads it
// (dependents) and its last change (value and time). It answers "why did this update" and "what
// depends on this" from the live reactive graph, which the render HUD (counts and frame time) and the
// inspector's Components tab (declared inputs and state) do not.
//
// Data comes from `@statebloom/view/signals`' `inspectNode`/`getNamedNodes`/`subscribeNodeChanges`, which exist
// only in development builds (see `packages/view/src/signal-graph-inspect.ts`): in a production build
// they return nothing and this panel has nothing to show. A consumer mounts it behind their own dev
// gate via `installStatebloomDevtools`, so the whole subtree is tree-shaken from production.
//
// Standalone, like `RenderHudElement`: it needs no `StoreSource`, so it stays enableable with no
// store at all, and it holds no state outside the instance. Values are shown as the signal holds them,
// unredacted: this panel reads page-local signals in the developer's own browser, not the worker's
// redacted store snapshot the inspector shows.
//
// Authored as a plain owned element (not `defineView`) to match the sibling overlays in this package.
import { HTMLElementBase } from './html-element-base.js';
import { html, nothing, render } from '@statebloom/view';
import {
  getNamedNodes,
  inspectNode,
  subscribeNodeChanges,
  type NodeInspection,
  type NodeRef,
} from '@statebloom/view/signals';
import { isPanelShortcut } from './modifier-keys.js';
import { pushOpenPanel, removeOpenPanel } from './open-panels.js';
import { ensureSignalGraphStyles } from './styles.js';

const MAX_VALUE_CHARS = 200;

/** A one-line, never-throwing rendering of an arbitrary signal value. */
function formatSignalValue(value: unknown): string {
  let text: string;
  switch (typeof value) {
    case 'undefined':
      text = 'undefined';
      break;
    case 'function':
      text = `ƒ ${value.name || '(anonymous)'}`;
      break;
    case 'symbol':
      text = String(value);
      break;
    case 'bigint':
      text = `${value}n`;
      break;
    default:
      try {
        text = JSON.stringify(value) ?? String(value);
      } catch {
        text = '‹unserializable›';
      }
  }
  return text.length > MAX_VALUE_CHARS ? `${text.slice(0, MAX_VALUE_CHARS)}…` : text;
}

/** `HH:MM:SS.mmm` in the viewer's local time. */
function formatClock(at: number): string {
  const d = new Date(at);
  const pad = (n: number, width = 2): string => String(n).padStart(width, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`;
}

/**
 * Owned dev signal-graph element (registered under `tag('signal-graph-panel')`,
 * `sb-signal-graph-panel` by default). Closed by default, like the other overlays: while closed it
 * renders nothing and holds no subscription. Opening it subscribes to node changes, so the shown node
 * re-renders after a write or a recompute; closing releases the subscription.
 *
 * Select a node with `select(handle)` (the signal, computed or `effect()` dispose), with the node
 * picker (every named live node), or by activating a source or dependent in the lists.
 *
 * Like the render HUD it reads page-wide data (the reactive graph), so two panels show the same
 * graph; `label` tells concurrently mounted panels apart.
 */
export class SignalGraphPanelElement extends HTMLElementBase {
  /** Distinguishes this installation's panel when more than one is mounted on the page: surfaced in
   *  the accessible name and visible title. `null` (the default) is correct for a single-root page. */
  public label: string | null = null;
  private isOpen = false;
  private previousFocus: HTMLElement | null = null;
  private selected: (() => NodeInspection) | null = null;
  private selectedId: number | null = null;
  private changesUnsub: (() => void) | null = null;
  private refreshQueued = false;

  public connectedCallback(): void {
    ensureSignalGraphStyles();
    window.addEventListener('keydown', this.onGlobalKeyDown);
    // An open panel resumes its subscription when its host is moved.
    if (this.isOpen) {
      this.startWatching();
      pushOpenPanel(this);
    }
    this.requestRender();
  }

  public disconnectedCallback(): void {
    window.removeEventListener('keydown', this.onGlobalKeyDown);
    this.stopWatching();
    removeOpenPanel(this);
  }

  /** Open or close the panel. Exposed for the ⌥⇧G hotkey and for tests. */
  public toggle(): void {
    if (this.isOpen) this.close();
    else this.open();
  }

  public open(): void {
    if (this.isOpen) return;
    this.isOpen = true;
    this.previousFocus = document.activeElement as HTMLElement | null;
    pushOpenPanel(this);
    this.startWatching();
    this.requestRender();
    this.querySelector<HTMLElement>('[role="dialog"]')?.focus();
  }

  public close(): void {
    if (!this.isOpen) return;
    this.isOpen = false;
    removeOpenPanel(this);
    this.stopWatching();
    this.requestRender();
    this.previousFocus?.focus?.();
  }

  /** Show the node behind `handle`: a signal, a computed, or the `Dispose` an `effect()` returned.
   *  Returns false (and changes nothing) when `handle` is not a tracked node, which is always the case
   *  in a production build. */
  public select(handle: object): boolean {
    const inspection = inspectNode(handle);
    if (inspection === undefined) return false;
    this.selectRef(inspection);
    return true;
  }

  /** Show the node `ref` refers to (an entry of `getNamedNodes()` or of a snapshot's lists). */
  public selectRef(ref: NodeRef): void {
    this.selected = ref.inspect;
    this.selectedId = ref.id;
    this.requestRender();
  }

  private startWatching(): void {
    this.stopWatching();
    this.changesUnsub = subscribeNodeChanges(this.onNodesChanged);
  }

  private stopWatching(): void {
    this.changesUnsub?.();
    this.changesUnsub = null;
    this.refreshQueued = false;
  }

  // The listener runs inside the write or the recompute that changed a node, possibly while the graph
  // is mid-propagation; a snapshot taken there could see half-updated links. Rendering waits for the
  // microtask after the outermost write and coalesces a burst of changes into one render.
  private readonly onNodesChanged = (): void => {
    if (this.refreshQueued) return;
    this.refreshQueued = true;
    queueMicrotask(() => {
      if (!this.refreshQueued) return;
      this.refreshQueued = false;
      this.requestRender();
    });
  };

  private readonly onGlobalKeyDown = (event: KeyboardEvent): void => {
    if (isPanelShortcut(event, 'g')) {
      event.preventDefault();
      this.toggle();
    }
  };

  private readonly onPick = (event: Event): void => {
    const id = Number((event.target as HTMLSelectElement).value);
    const ref = getNamedNodes().find((node) => node.id === id);
    if (ref === undefined) return;
    this.selectRef(ref);
  };

  /** Navigate to a neighbour from the lists. The activated button is reused for another node by the
   *  in-place re-render, so focus moves to the new node's heading instead of staying on a button that
   *  now means something else. */
  private navigateTo(ref: NodeRef): void {
    this.selectRef(ref);
    this.querySelector<HTMLElement>('[data-testid="dev.signalGraph.node"]')?.focus();
  }

  private readonly requestRender = (): void => {
    render(this.template(), this);
    // Set as a property once the options exist: an option the user chose ignores a later change of
    // its `selected` attribute.
    const picker = this.querySelector('select');
    if (picker) picker.value = this.selectedId === null ? '' : String(this.selectedId);
  };

  /** Accessible name, including `label` when set. */
  private get accessibleName(): string {
    return this.label ? `Signal graph — ${this.label}` : 'Signal graph';
  }

  /** Visible title. Not named `title`: that shadows `HTMLElement.title` (the tooltip attribute). */
  private get heading(): string {
    return this.label ? `Signal graph — ${this.label}` : 'Signal graph';
  }

  private template() {
    if (!this.isOpen) return nothing;
    const inspection = this.selected?.() ?? null;
    return html`
      <div
        aria-label=${this.accessibleName}
        class="sb-signal-graph-panel"
        data-testid="dev.signalGraph"
        role="dialog"
        tabindex="-1"
      >
        <div class="sb-signal-graph-panel__header">
          <p class="sb-signal-graph-panel__title">${this.heading}</p>
          <div class="sb-signal-graph-panel__controls">
            <label>
              Node
              <select data-testid="dev.signalGraph.picker" @change=${this.onPick}>
                ${this.pickerOptions(inspection)}
              </select>
            </label>
            <button
              data-testid="dev.signalGraph.refresh"
              type="button"
              @click=${this.requestRender}
            >
              Refresh
            </button>
          </div>
        </div>
        <div
          aria-label="Signal graph details"
          class="sb-signal-graph-panel__body"
          role="region"
          tabindex="0"
        >
          ${inspection === null ? this.emptyBody() : this.nodeBody(inspection)}
        </div>
      </div>
    `;
  }

  private pickerOptions(inspection: NodeInspection | null) {
    const named = getNamedNodes();
    // The selected node is always an option, so the picker never shows a stale name: it may be unnamed
    // (reached through a list) or gone from the named list (an effect that was disposed).
    const options =
      this.selectedId !== null && !named.some((node) => node.id === this.selectedId)
        ? [...(inspection === null ? [] : [inspection]), ...named]
        : named;
    return html`
      <option disabled value="">Select a node…</option>
      ${options.map(
        (node) => html` <option value=${String(node.id)}>${node.label} (${node.kind})</option> `
      )}
    `;
  }

  private emptyBody() {
    return html`<p class="sb-signal-graph-panel__empty" data-testid="dev.signalGraph.empty">
      Select a signal, computed or effect to see what it reads and what reads it. Only nodes created
      with a <code>name</code> option are listed; reach the others through the lists of a listed
      node.
    </p>`;
  }

  private nodeBody(node: NodeInspection) {
    return html`
      <p class="sb-signal-graph-panel__node" data-testid="dev.signalGraph.node" tabindex="-1">
        ${node.label} <span class="sb-signal-graph-panel__kind">${node.kind}</span>
      </p>
      <dl class="sb-signal-graph-panel__facts">
        ${
          node.kind === 'effect'
            ? nothing
            : html`
                <dt>Value</dt>
                <dd data-testid="dev.signalGraph.value">
                  ${node.hasValue ? formatSignalValue(node.value) : 'not evaluated yet'}
                </dd>
              `
        }
        ${
          node.kind === 'effect'
            ? nothing
            : html`
                <dt>Last change</dt>
                <dd data-testid="dev.signalGraph.lastChange">${this.lastChange(node)}</dd>
              `
        }
      </dl>
      ${this.neighbours(
        'Reads (sources)',
        'dev.signalGraph.sources',
        node.sources,
        node.kind === 'signal' ? 'Reads nothing: a signal has no sources.' : 'Reads nothing.'
      )}
      ${this.neighbours(
        'Read by (dependents)',
        'dev.signalGraph.dependents',
        node.dependents,
        node.kind === 'effect' ? 'Nothing reads an effect.' : 'Nothing reads it right now.'
      )}
    `;
  }

  private lastChange(node: NodeInspection) {
    const change = node.lastChange;
    if (change === undefined) return 'none recorded since it was created';
    return html`<time datetime=${new Date(change.at).toISOString()}>${formatClock(change.at)}</time>
      to ${formatSignalValue(change.value)} (change ${node.changeCount})`;
  }

  private neighbours(title: string, testid: string, refs: readonly NodeRef[], emptyText: string) {
    const headingId = `${testid}.heading`;
    return html`
      <p class="sb-signal-graph-panel__section-title" id=${headingId}>${title}</p>
      ${
        refs.length === 0
          ? html`<p class="sb-signal-graph-panel__none">${emptyText}</p>`
          : html`
              <ul aria-labelledby=${headingId} data-testid=${testid}>
                ${refs.map(
                  (ref) => html`
                    <li class="sb-signal-graph-panel__row">
                      <button
                        aria-label=${`Inspect ${ref.label}, ${ref.kind}`}
                        type="button"
                        @click=${() => this.navigateTo(ref)}
                      >
                        ${ref.label}
                      </button>
                      <span class="sb-signal-graph-panel__kind">${ref.kind}</span>
                    </li>
                  `
                )}
              </ul>
            `
      }
    `;
  }
}

// Registered by `installStatebloomDevtools()` under `tag('signal-graph-panel')` at call time.
