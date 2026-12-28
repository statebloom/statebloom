// The dev inspector: a plain `HTMLElement` + lit-html that owns the ⌥⇧I hotkey, open/closed state,
// and a dialog with tabs for the intent log, the trace stream (slowest/errors
// filters), the per-resource USE view of the buffered traces, the subscription registry, and the
// mounted components. Dev-only; a consumer mounts it lazily behind their own dev gate (e.g.
// `import.meta.env.DEV`) via `installStatebloomDevtools`, so the whole subtree is tree-shaken from
// production (the call also installs nothing in a production build unless `allowInProduction` is
// set). Pure consumer of the worker's redacted InspectionSnapshot — no PII, no React.
//
// Store coupling is inverted: the element imports no app store registry and reads the
// consumer-supplied `StoreSource` seam through a public, per-instance `storeSource` property.
// `installStatebloomDevtools` (or any caller) assigns it directly onto the element before appending
// it, so `connectedCallback` below reads an already-populated instance field. Each installation owns a
// separate value, with no shared mutable state for a second installation to overwrite or a teardown
// to clear out from under it.
import { HTMLElementBase } from './html-element-base.js';
import {
  html,
  nothing,
  render,
  type InputDescriptor,
  type InspectionValue,
  type StateFieldDescriptor,
} from '@statebloom/view';
import {
  getInspectableComponents,
  subscribeInspectable,
  type InspectableComponent,
} from '@statebloom/view/dev';
import type { InspectedIntent } from '@statebloom/local-first';
import { InspectionSnapshot, StoreHandle, TraceEvent } from '@statebloom/local-first';
import { resourceUsage } from '@statebloom/observe';
import type { StoreSource } from './store-source.js';
import { createInspectionStore, type InspectionStore } from './createInspectionStore.js';
import { hasCommandModifier } from './modifier-keys.js';
import { pushOpenPanel, removeOpenPanel } from './open-panels.js';
import { ensureInspectorStyles } from './styles.js';

type Tab = 'intents' | 'traces' | 'resources' | 'subs' | 'components';
const TABS: ReadonlyArray<{ id: Tab; label: string }> = [
  { id: 'intents', label: 'Intents' },
  { id: 'traces', label: 'Traces' },
  { id: 'resources', label: 'Resources' },
  { id: 'subs', label: 'Subs' },
  { id: 'components', label: 'Components' },
];
type TraceFilter = 'all' | 'errors' | 'slowest';
/**
 * Owned dev inspector element (registered under `tag('inspector')`, `sb-inspector` by default).
 * Owns the global ⌥⇧I toggle, a
 * roving-tabindex tablist, focus entry + restore, and Escape-to-close from anywhere on the page while
 * it is open (`open-panels.ts`) — all framework-free. The
 * inspection poll runs only while the dialog is open.
 */
export class InspectorElement extends HTMLElementBase {
  private isOpen = false;
  private tab: Tab = 'intents';
  private filter: TraceFilter = 'all';
  private snapshot: InspectionSnapshot | null = null;
  /**
   * The store seam this installation reads. Public and per-instance: a caller (typically
   * `installStatebloomDevtools`) assigns it directly onto a freshly-created element before appending it,
   * so `connectedCallback` reads an already-populated value rather than a module-level global. Two
   * installations' elements are two separate objects, so their `storeSource` values never collide.
   */
  public storeSource: StoreSource | null = null;
  /**
   * Distinguishes this installation's dialog when more than one `<sb-inspector>` is mounted on
   * the page — surfaced in the dialog's accessible name and, when set, a visible label.
   * `null` (the default) is the correct value for a single-root page.
   */
  public label: string | null = null;
  private store: StoreHandle | null = null;
  private inspection: InspectionStore | null = null;
  private inspectionUnsub: (() => void) | null = null;
  private storeUnsub: (() => void) | null = null;
  private previousFocus: HTMLElement | null = null;
  // Components tab: the inspection registry, one entry per connected `defineView` instance.
  private components: readonly InspectableComponent[] = getInspectableComponents();
  private selectedComponentId: number | null = null;
  private showComponentValues = false;
  private componentsUnsub: (() => void) | null = null;

  public connectedCallback(): void {
    ensureInspectorStyles();
    window.addEventListener('keydown', this.onGlobalKeyDown);
    // `this.storeSource` is read here, not assigned — the caller sets it before append.
    this.storeUnsub = this.storeSource?.subscribe(this.onStoreChange) ?? null;
    this.readStore();
    // An overlay open when its host was moved resumes its feed; a closed one holds none.
    if (this.isOpen) {
      this.startInspection();
      this.watchComponents();
      pushOpenPanel(this);
    }
    this.requestRender();
  }

  public disconnectedCallback(): void {
    window.removeEventListener('keydown', this.onGlobalKeyDown);
    this.storeUnsub?.();
    this.storeUnsub = null;
    this.unwatchComponents();
    this.stopInspection();
    removeOpenPanel(this);
  }

  // The Components tab feed runs only while the dialog is open: a closed inspector renders nothing,
  // so a registry change must not cost it a copy and a render. `subscribeInspectable` deliberately
  // doesn't fire on subscribe, so the list is read afresh here (after a close, a disconnect and
  // reconnect, or a first open) instead of staying stale until the next register/deregister.
  private watchComponents(): void {
    this.unwatchComponents();
    this.components = getInspectableComponents();
    this.componentsUnsub = subscribeInspectable((components) => {
      this.components = components;
      this.requestRender();
    });
  }

  private unwatchComponents(): void {
    this.componentsUnsub?.();
    this.componentsUnsub = null;
  }

  /** Open or close the dialog. Exposed for the ⌥⇧I hotkey and for tests. */
  public toggle(): void {
    if (this.isOpen) {
      this.close();
    } else {
      this.open();
    }
  }

  public open(): void {
    if (this.isOpen) return;
    this.isOpen = true;
    this.previousFocus = document.activeElement as HTMLElement | null;
    pushOpenPanel(this);
    this.startInspection();
    this.watchComponents();
    this.requestRender();
    this.querySelector<HTMLElement>('[role="dialog"]')?.focus();
  }

  public close(): void {
    if (!this.isOpen) return;
    this.isOpen = false;
    removeOpenPanel(this);
    this.stopInspection();
    this.unwatchComponents();
    this.requestRender();
    this.previousFocus?.focus?.();
  }

  private readonly onGlobalKeyDown = (event: KeyboardEvent): void => {
    if (
      event.altKey &&
      event.shiftKey &&
      (event.code === 'KeyI' || event.key.toLowerCase() === 'i')
    ) {
      event.preventDefault();
      this.toggle();
    }
  };

  private readonly onStoreChange = (): void => {
    this.readStore();
    if (this.isOpen) {
      this.startInspection();
      this.requestRender();
    }
  };

  /** Read the active store, dropping the snapshot of a store that is no longer it: its data is
   * another session's. */
  private readStore(): void {
    const store = this.storeSource?.getStore() ?? null;
    if (store !== this.store) this.snapshot = null;
    this.store = store;
  }

  private startInspection(): void {
    this.stopInspection();
    if (!this.store) return;
    this.inspection = createInspectionStore(this.store);
    this.inspectionUnsub = this.inspection.subscribe(() => {
      this.snapshot = this.inspection?.getSnapshot() ?? null;
      this.requestRender();
    });
  }

  private stopInspection(): void {
    this.inspectionUnsub?.();
    this.inspectionUnsub = null;
    this.inspection = null;
  }

  private readonly requestRender = (): void => {
    render(this.template(), this);
  };

  // WAI-ARIA tabs (roving tabindex): Arrow keys move the selection and DOM focus to the new tab;
  // otherwise focus is stranded on the newly `tabindex=-1` element. Selection follows focus.
  //
  // This does not use the shared `<sb-tabs>` primitive: it is dev-only tooling, tree-shaken from
  // production, with a delegated (tablist-container) keydown listener its a11y test depends on, so
  // sharing the widget has no production payoff. The handler is ~10 lines, self-contained, and has
  // dedicated a11y coverage (roving tabindex + focus movement).
  private readonly onTabKeyDown = (event: KeyboardEvent): void => {
    if (hasCommandModifier(event)) return;
    const index = TABS.findIndex((t) => t.id === this.tab);
    if (event.key === 'ArrowRight') {
      this.focusTab(TABS[(index + 1) % TABS.length]!.id);
    } else if (event.key === 'ArrowLeft') {
      this.focusTab(TABS[(index - 1 + TABS.length) % TABS.length]!.id);
    }
  };

  private focusTab(id: Tab): void {
    this.selectTab(id);
    this.querySelector<HTMLElement>(`#sb-tab-${id}`)?.focus();
  }

  /** Select a tab. Exposed publicly (mirrors `toggle()`/`open()`/`close()`) for the tablist's own
   * click/keyboard activation below and for tests — the sole public seam onto tab selection. */
  public selectTab(id: Tab): void {
    this.tab = id;
    this.requestRender();
  }

  private setFilter(filter: TraceFilter): void {
    this.filter = filter;
    this.requestRender();
  }

  /** Accessible name for the dialog — includes `label` when set, so a screen-reader user can tell two
   *  concurrently-open inspectors apart. */
  private get accessibleName(): string {
    return this.label ? `StateBloom Inspector — ${this.label}` : 'StateBloom Inspector';
  }

  private template() {
    if (!this.isOpen) {
      return nothing;
    }
    return html`
      <div aria-label=${this.accessibleName} class="sb-inspector" role="dialog" tabindex="-1">
        ${
          this.label
            ? html`<p class="sb-inspector__label" data-testid="dev.inspector.label">
                ${this.label}
              </p>`
            : nothing
        }
        <div
          aria-label="Inspector sections"
          class="sb-inspector__tabs"
          role="tablist"
          @keydown=${this.onTabKeyDown}
        >
          ${TABS.map(
            (t) => html`
              <button
                aria-selected=${this.tab === t.id ? 'true' : 'false'}
                class="sb-inspector__tab"
                id=${`sb-tab-${t.id}`}
                role="tab"
                tabindex=${this.tab === t.id ? '0' : '-1'}
                type="button"
                @click=${() => this.selectTab(t.id)}
              >
                ${t.label}
              </button>
            `
          )}
        </div>
        <div
          aria-labelledby=${`sb-tab-${this.tab}`}
          class="sb-inspector__body"
          role="tabpanel"
          tabindex="0"
        >
          ${this.tabBody()}
        </div>
      </div>
    `;
  }

  private tabBody() {
    if (this.tab === 'intents') return this.intentsTab();
    if (this.tab === 'traces') return this.tracesTab();
    if (this.tab === 'resources') return this.resourcesTab();
    if (this.tab === 'subs') return this.subsTab();
    return this.componentsTab();
  }

  private intentsTab() {
    const intents = this.snapshot?.intents ?? [];
    if (intents.length === 0) return html`<p>No intents.</p>`;
    return html`
      <ul aria-label="Intent log">
        ${intents.map(
          (intent: InspectedIntent) => html`
            <li class="sb-inspector__row">
              <span class="sb-inspector__status">${intent.status}</span>
              <span>${intent.auditLabel}</span>
              <span>${intent.entityId}</span>
            </li>
          `
        )}
      </ul>
    `;
  }

  private tracesTab() {
    const all = (this.snapshot?.traces ?? []).filter((e) => !e.ok || e.gauge === undefined);
    const events: ReadonlyArray<TraceEvent> =
      this.filter === 'errors'
        ? all.filter((e) => !e.ok)
        : this.filter === 'slowest'
          ? [...all].sort((a, b) => b.durationMs - a.durationMs).slice(0, 10)
          : [...all].reverse();
    return html`
      <div>
        <div aria-label="Trace filters" class="sb-inspector__filters" role="group">
          ${(['all', 'slowest', 'errors'] as const).map(
            (f) => html`
              <button
                aria-pressed=${this.filter === f ? 'true' : 'false'}
                type="button"
                @click=${() => this.setFilter(f)}
              >
                ${f}
              </button>
            `
          )}
        </div>
        <ul aria-label="Trace stream">
          ${events.map(
            (e) => html`
              <li class="sb-inspector__row">
                <span class="sb-inspector__status">${e.ok ? 'ok' : 'err'}</span>
                <span>${e.boundary}.${e.op}</span>
                <span>${e.durationMs.toFixed(1)}ms</span>
                ${e.ok ? nothing : html`<span>${e.error.kind}: ${e.error.message}</span>`}
              </li>
            `
          )}
        </ul>
      </div>
    `;
  }

  // USE method per resource (each trace boundary), over the buffered events' time span:
  // utilization = busy time / window, saturation = queued wait of ops recorded with an enqueue
  // time, errors = error events.
  private resourcesTab() {
    const usage = resourceUsage(this.snapshot?.traces ?? []);
    if (usage.length === 0) return html`<p>No trace events.</p>`;
    return html`
      <table aria-label="Resource usage" class="sb-inspector__table">
        <thead>
          <tr>
            <th scope="col">Resource</th>
            <th scope="col">Utilization</th>
            <th scope="col">Wait</th>
            <th scope="col">Max queue</th>
            <th scope="col">Queued</th>
            <th scope="col">Errors</th>
          </tr>
        </thead>
        <tbody>
          ${usage.map(
            (u) => html`
              <tr>
                <th scope="row">${u.resource}</th>
                <td>${(u.utilization * 100).toFixed(0)}%</td>
                <td>${u.waitMs.toFixed(1)}ms</td>
                <td>${u.maxQueueDepth}</td>
                <td>
                  ${
                    u.queueLength === undefined
                      ? '—'
                      : `${u.queueLength} (max ${u.maxQueueLength ?? u.queueLength})`
                  }
                </td>
                <td>${u.errors}</td>
              </tr>
            `
          )}
        </tbody>
      </table>
      <p class="sb-inspector__caption">
        Over the ${usage[0]?.windowMs.toFixed(0)}ms the buffered traces span. Wait counts only ops
        traced with an enqueue time.
      </p>
    `;
  }

  private subsTab() {
    const subs = this.snapshot?.subscriptions ?? [];
    if (subs.length === 0) return html`<p>No active subscriptions.</p>`;
    return html`
      <ul aria-label="Subscription registry">
        ${subs.map(
          (s) => html`
            <li class="sb-inspector__row">
              <span>${s.projection}</span>
              <span>count=${s.count ?? '—'}</span>
              <span>${s.subscriptionId}</span>
            </li>
          `
        )}
      </ul>
    `;
  }

  // --- Components tab: fed by the `defineView` inspection registry — read-only, never a
  // live signal or the raw element (see `InspectableComponent`). Declared-input/state metadata
  // (names + types) is always shown; peeked values only render behind the opt-in "Show values"
  // toggle, and a redacted/unavailable peek always renders its sentinel, never the underlying value.

  private componentsTab() {
    if (this.components.length === 0) return html`<p>No connected components.</p>`;
    return html`
      <ul aria-label="Connected components">
        ${this.components.map((c) => this.componentRow(c))}
      </ul>
    `;
  }

  private componentRow(component: InspectableComponent) {
    const isSelected = this.selectedComponentId === component.instanceId;
    const inputs = component.describeInputs();
    const state = component.describeState();
    return html`
      <li class="sb-inspector__row sb-inspector__component">
        <button
          aria-expanded=${isSelected ? 'true' : 'false'}
          data-testid="dev.inspector.componentRow"
          type="button"
          @click=${() => this.selectComponent(component.instanceId)}
        >
          ${component.name} #${component.instanceId}
        </button>
        <span class="sb-inspector__component-meta">
          ${inputs.map((d) => html`<span>${d.name}: ${d.type}</span>`)}
          ${state.map((d) => html`<span>${d.name}: ${d.type}</span>`)}
        </span>
        ${isSelected ? this.componentDetail(component, inputs, state) : nothing}
      </li>
    `;
  }

  private componentDetail(
    component: InspectableComponent,
    inputs: readonly InputDescriptor[],
    state: readonly StateFieldDescriptor[]
  ) {
    return html`
      <div class="sb-inspector__component-detail">
        <button
          aria-pressed=${this.showComponentValues ? 'true' : 'false'}
          data-testid="dev.inspector.showValues"
          type="button"
          @click=${() => this.toggleComponentValues()}
        >
          Show values
        </button>
        <ul aria-label="Declared inputs">
          ${inputs.map(
            (d) => html`
              <li class="sb-inspector__row">
                <span>${d.name}</span>
                <span>${d.channel}</span>
                <span>${d.type}</span>
                ${
                  this.showComponentValues
                    ? html`<span>${this.renderInspectionValue(component.peekInput(d.name))}</span>`
                    : nothing
                }
              </li>
            `
          )}
        </ul>
        <ul aria-label="Declared state">
          ${state.map(
            (d) => html`
              <li class="sb-inspector__row">
                <span>${d.name}</span>
                <span>${d.isSignal ? 'signal' : 'field'}</span>
                <span>${d.type}</span>
                ${
                  this.showComponentValues
                    ? html`<span>${this.renderInspectionValue(component.peekState(d.name))}</span>`
                    : nothing
                }
              </li>
            `
          )}
        </ul>
      </div>
    `;
  }

  /**
   * Never surfaces a redacted/unavailable value — renders its sentinel instead. For a `{ kind:
   * 'value' }` peek, always returns a legible non-empty string: rich `properties` inputs
   * may legitimately hold callbacks/objects that `JSON.stringify` can't represent — it returns
   * `undefined` for a function/`undefined`/symbol, and it throws on a circular reference, either of
   * which would otherwise crash the render while "Show values" is on.
   */
  private renderInspectionValue(v: InspectionValue): string {
    if (v.kind === 'redacted') return '‹redacted›';
    if (v.kind === 'unavailable') return '‹unavailable›';
    try {
      const json = JSON.stringify(v.value);
      return json === undefined ? String(v.value) : json;
    } catch {
      return '‹unserializable›';
    }
  }

  private selectComponent(id: number): void {
    this.selectedComponentId = this.selectedComponentId === id ? null : id;
    this.requestRender();
  }

  private toggleComponentValues(): void {
    this.showComponentValues = !this.showComponentValues;
    this.requestRender();
  }
}

// Registered by `installStatebloomDevtools()` under `tag('inspector')` at call time, never at
// import: an import-time registration would pin the prefix at import and leave a later
// `configureTagPrefix()` mounting an unregistered tag.
