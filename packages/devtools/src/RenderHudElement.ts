// The dev render HUD: a plain `HTMLElement` + lit-html overlay that owns the ⌥⇧P hotkey and shows
// what a user feels, then per-host render count + frame time. A page can hold 60 fps while every
// keypress waits behind a long task or a wide signal graph, so the HUD leads with input-to-paint
// latency (`observeInputLatency`, `@statebloom/view/latency-budget`) and signal propagation cost per
// turn (`getPropagationStats`, packages/view/src/signal-propagation-meter.ts: computeds recomputed,
// effects run, time inside the signal runtime), and keeps the per-host table from `@statebloom/view/dev`'s
// render-metrics registry (packages/view/src/render-profiler.ts) below them. It is the "profiler"
// artifact of StateBloom's debugging story. Dev-only; a consumer mounts it lazily behind their own dev gate via
// `installStatebloomDevtools`, so the whole subtree is tree-shaken from production. Pure consumer
// of the redacted metrics registry — no PII, no store access, no React.
//
// Standalone (not folded into InspectorElement.ts): the inspector is a large, a11y-tested dialog on
// the ⌥⇧I hotkey; the HUD is a distinct, always-corner meter on its own ⌥⇧P hotkey. Keeping it
// separate keeps each dev tool independently tree-shakeable and store-independent — the HUD needs no
// `StoreSource`, so it stays enableable with no store at all.
import { HTMLElementBase } from './html-element-base.js';
import { html, nothing, render } from '@statebloom/view';
import {
  getRenderStats,
  subscribeRenderStats,
  type RenderCause,
  type RenderStat,
} from '@statebloom/view/dev';
import {
  getPropagationStats,
  subscribePropagationStats,
  type PropagationStats,
  type PropagationTurn,
} from '@statebloom/view/signals';
import {
  observeInputLatency,
  type InputLatencyObserver,
  type InputLatencyOptions,
  type InputLatencyStats,
} from '@statebloom/view/latency-budget';
import { isPanelShortcut } from './modifier-keys.js';
import { ensureRenderHudStyles } from './styles.js';

/**
 * Owned dev render-HUD element (registered under `tag('render-hud')`, `sb-render-hud` by
 * default). Owns the global ⌥⇧P toggle and a small corner overlay showing:
 *  - input-to-paint latency: the last/avg/max time from a keydown or pointerdown to the paint that
 *    follows it, and how many were sampled;
 *  - signal propagation: computeds recomputed, effects run and milliseconds inside the signal
 *    runtime in the last turn and in the worst turn (development builds only; a production build
 *    measures nothing and the HUD says so);
 *  - per `MountHost` (keyed by its name), the render count, the last/avg/max flush "frame time"
 *    (the per-flush `hostUpdate`→`hostUpdated` span; paint frames are excluded) and what caused the
 *    last render.
 * The subscriptions and the input listeners run only while the HUD is open; closed, it holds
 * nothing. Input latency counts events after the HUD opened.
 *
 * Unlike `InspectorElement`/`TimeTravelPanelElement`, this element has no per-instance data source
 * to isolate: `getRenderStats`/`subscribeRenderStats` are page-wide (aggregated render metrics across
 * every `defineView` instance on the page), so multiple HUD instances show identical, shared data.
 * The `label` property distinguishes multiple concurrently-open HUDs.
 */
export class RenderHudElement extends HTMLElementBase {
  private isOpen = false;
  private stats: readonly RenderStat[] = [];
  private statsUnsub: (() => void) | null = null;
  private propagation: PropagationStats | undefined;
  private propagationUnsub: (() => void) | null = null;
  private inputLatency: InputLatencyObserver | null = null;
  private inputStats: InputLatencyStats | undefined;
  /** Options for the input-latency observer started when the HUD opens: a `budgetMs`, other event
   *  types, or an injected clock. Read at `open()`. */
  public inputLatencyOptions: InputLatencyOptions | undefined;
  /** Distinguishes this installation's HUD when more than one `<sb-render-hud>` is mounted on the
   *  page — surfaced in the HUD's accessible name and visible title. `null` (the default)
   *  is correct for a single-root page. */
  public label: string | null = null;

  public connectedCallback(): void {
    ensureRenderHudStyles();
    window.addEventListener('keydown', this.onGlobalKeyDown);
    // An open HUD resumes its render-stats subscription when its host is moved.
    if (this.isOpen) this.startWatching();
    this.requestRender();
  }

  public disconnectedCallback(): void {
    window.removeEventListener('keydown', this.onGlobalKeyDown);
    this.stopWatching();
  }

  /** Open or close the HUD. Exposed for the ⌥⇧P hotkey and for tests. */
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
    this.startWatching();
    this.requestRender();
  }

  public close(): void {
    if (!this.isOpen) return;
    this.isOpen = false;
    this.stopWatching();
    this.requestRender();
  }

  private readonly onGlobalKeyDown = (event: KeyboardEvent): void => {
    if (isPanelShortcut(event, 'p')) {
      event.preventDefault();
      this.toggle();
    }
  };

  private startWatching(): void {
    this.stopWatching();
    this.stats = getRenderStats();
    this.statsUnsub = subscribeRenderStats((stats) => {
      this.stats = stats;
      this.requestRender();
    });
    this.propagation = getPropagationStats();
    this.propagationUnsub = subscribePropagationStats((stats) => {
      this.propagation = stats;
      this.requestRender();
    });
    this.inputLatency = observeInputLatency(this.inputLatencyOptions);
    this.inputStats = this.inputLatency.stats();
    this.inputLatency.subscribe((stats) => {
      this.inputStats = stats;
      this.requestRender();
    });
  }

  private stopWatching(): void {
    this.statsUnsub?.();
    this.statsUnsub = null;
    this.stats = [];
    this.propagationUnsub?.();
    this.propagationUnsub = null;
    this.propagation = undefined;
    this.inputLatency?.stop();
    this.inputLatency = null;
    this.inputStats = undefined;
  }

  private readonly requestRender = (): void => {
    render(this.template(), this);
  };

  /** Accessible name — includes `label` when set. */
  private get accessibleName(): string {
    return this.label ? `Render profiler — ${this.label}` : 'Render profiler';
  }

  /** Visible title. Not named `title`: that shadows `HTMLElement.title` (the tooltip attribute) and
   *  breaks the class's `HTMLElement` compatibility. Includes `label` when set. */
  private get heading(): string {
    return this.label ? `Render HUD — ${this.label}` : 'Render HUD';
  }

  private measuresTemplate() {
    const input = this.inputStats;
    const propagation = this.propagation;
    return html`
      <dl class="sb-render-hud__measures">
        <div data-measure="input-to-paint">
          <dt>Input to paint</dt>
          ${
            input === undefined || input.last === undefined
              ? html`<dd class="sb-render-hud__none" data-field="none">
                  No keypress or pointer press since the HUD opened.
                </dd>`
              : html`
                  <dd data-field="last">last ${formatMs(input.last.latencyMs)}</dd>
                  <dd data-field="avg">avg ${formatMs(input.avgMs)}</dd>
                  <dd data-field="max">max ${formatMs(input.maxMs)}</dd>
                  <dd data-field="count">${input.count} sampled</dd>
                  ${
                    input.overBudget > 0
                      ? html`<dd data-field="over">${input.overBudget} over budget</dd>`
                      : nothing
                  }
                `
          }
        </div>
        ${
          propagation === undefined
            ? html`<div data-measure="signal-propagation">
                <dt>Signal propagation</dt>
                <dd class="sb-render-hud__none" data-field="none">
                  Measured in development builds only.
                </dd>
              </div>`
            : html`
                ${turnTemplate('signal-propagation', 'Signals, last turn', propagation.last)}
                ${turnTemplate('signal-propagation-worst', 'Signals, worst turn', propagation.worst)}
              `
        }
      </dl>
    `;
  }

  private template() {
    if (!this.isOpen) {
      return nothing;
    }
    // Slowest host first — the one worth looking at leads. Stable copy: getRenderStats/snapshot
    // already returns a fresh array, but sort in place on our own copy to be explicit.
    const rows = [...this.stats].sort((a, b) => b.lastMs - a.lastMs);
    return html`
      <div
        aria-label=${this.accessibleName}
        class="sb-render-hud"
        data-testid="dev.renderHud"
        role="region"
        tabindex="0"
      >
        <div class="sb-render-hud__title">${this.heading}</div>
        ${this.measuresTemplate()}
        ${
          rows.length === 0
            ? html`<p class="sb-render-hud__empty">
                No renders recorded yet. If this never fills, call installStatebloomDevtools() (or
                installRuntimeProfiler() from @statebloom/view/dev) before your views are
                constructed.
              </p>`
            : html`
                <table class="sb-render-hud__table">
                  <thead>
                    <tr>
                      <th scope="col">host</th>
                      <th scope="col">renders</th>
                      <th scope="col">last</th>
                      <th scope="col">avg</th>
                      <th scope="col">max</th>
                      <th scope="col">last cause</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${rows.map(
                      (s) => html`
                        <tr data-host=${s.name}>
                          <td class="sb-render-hud__name">${s.name}</td>
                          <td class="sb-render-hud__num">${s.count}</td>
                          <td class="sb-render-hud__num">${s.lastMs}ms</td>
                          <td class="sb-render-hud__num">${s.avgMs}ms</td>
                          <td class="sb-render-hud__num">${s.maxMs}ms</td>
                          <td class="sb-render-hud__name" data-field="cause">
                            ${s.lastCauses.map(causeText).join(', ')}
                          </td>
                        </tr>
                      `
                    )}
                  </tbody>
                </table>
              `
        }
      </div>
    `;
  }
}

/** One cause, in a few words: `signal count`, `signal at /src/cart.ts:12`, `input label`. */
function causeText(cause: RenderCause): string {
  switch (cause.kind) {
    case 'connect': {
      return 'connected';
    }
    case 'request': {
      return 'requestUpdate()';
    }
    case 'input': {
      return `input ${cause.name}`;
    }
    case 'context': {
      return cause.name === undefined ? 'context' : `context ${cause.name}`;
    }
    case 'signal': {
      if (cause.name !== undefined) return `signal ${cause.name}`;
      return cause.createdAt === undefined ? 'signal' : `signal at ${cause.createdAt}`;
    }
  }
}

function formatMs(ms: number): string {
  return `${Math.round(ms * 10) / 10}ms`;
}

/** One signal-propagation row: a turn's computeds recomputed, effects run and time in the runtime. */
function turnTemplate(measure: string, name: string, turn: PropagationTurn | undefined) {
  return html`<div data-measure=${measure}>
    <dt>${name}</dt>
    ${
      turn === undefined
        ? html`<dd class="sb-render-hud__none" data-field="none">No signal activity yet.</dd>`
        : html`
            <dd data-field="computeds">${turn.computeds} recomputed</dd>
            <dd data-field="effects">${turn.effects} effects</dd>
            <dd data-field="ms">${formatMs(turn.ms)}</dd>
          `
    }
  </div>`;
}

// Registered by `installStatebloomDevtools()` under `tag('render-hud')` at call time.
