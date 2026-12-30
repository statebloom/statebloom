// The time-travel scrubber: a plain owned `HTMLElement` + lit-html panel that steps
// through an append-only intent log with a keyboard-operable ARIA slider and shows the projected
// state at each step. This is the flagship of the StateBloom debugging story — time-travel over real
// domain history, the thing React DevTools has no equivalent for (see statebloom_debugging.md §2).
//
// Authored as a plain owned element (not `defineView`) to match the sibling `InspectorElement` idiom
// in this package: it owns `connectedCallback` (style injection + reading its own `source` property)
// and a delegated keydown handler on the slider that its dedicated `.a11y.test.ts` drives — the same
// shape as the inspector's roving-tabindex a11y test.
//
// `source` is a public, per-instance property a caller assigns directly onto the element before
// appending it, as with the inspector's `storeSource`. See `store-source.ts`'s header for the
// rationale (identical shape, different data).
//
// Fidelity (see intent-log-source.ts): the panel renders per `source.fidelity`.
//   • 'full'     — a real main-thread `IntentLog<V>` (createLocalStore / seed log): the slider ranges
//                  over `source.stepCount()`, and each entity's actual value is reconstructed at the
//                  current step via `project(logAtStep(log, step), table, id)`, with a diff vs the
//                  previous step. True projection-at-step.
//   • 'redacted' — the synced store: only the redacted `InspectedIntent` metadata list crosses
//                  the boundary (no base, no values), so the slider ranges over the intent list and
//                  the panel serves step-navigation, with an explicit notice
//                  that projection-at-step is unavailable across the redaction boundary. It never
//                  fabricates a projected value it was not sent.
import { HTMLElementBase } from './html-element-base.js';
import { html, nothing, render, styleProperties } from '@statebloom/view';
import { logAtStep, project, type IntentLog, type ProjectedEntity } from '@statebloom/store';
import {
  entitiesInLog,
  type FullIntentLogSource,
  type IntentLogSource,
  type RedactedIntentLogSource,
} from './intent-log-source.js';
import { hasCommandModifier, isPanelShortcut } from './modifier-keys.js';
import { pushOpenPanel, removeOpenPanel } from './open-panels.js';
import { ensureTimeTravelStyles } from './styles.js';

/** `JSON.stringify` that never throws (circular refs) and never renders blank for a defined value. */
function safeJson(value: unknown): string {
  try {
    const json = JSON.stringify(value);
    return json === undefined ? String(value) : json;
  } catch {
    return '‹unserializable›';
  }
}

/** Human-readable per-field diff between two projected values (previous step → current step). */
function diffValues(prev: object | undefined, next: object | undefined): readonly string[] {
  const prevRec = (prev ?? {}) as Record<string, unknown>;
  const nextRec = (next ?? {}) as Record<string, unknown>;
  const keys = new Set<string>([...Object.keys(prevRec), ...Object.keys(nextRec)]);
  const lines: string[] = [];
  for (const key of keys) {
    const before = safeJson(prevRec[key]);
    const after = safeJson(nextRec[key]);
    if (before !== after) lines.push(`${key}: ${before} → ${after}`);
  }
  return lines;
}

/**
 * Owned time-travel scrubber element (registered under `tag('time-travel-panel')`,
 * `sb-time-travel-panel` by default). Subscribes to its {@link IntentLogSource} while open,
 * owns `currentStep`, and re-renders on source change. Exposes `setStep`/`step` for tests; the ARIA slider
 * drives `setStep` from the keyboard.
 */
export class TimeTravelPanelElement extends HTMLElementBase {
  /**
   * This installation's intent-log source. Public and per-instance: a caller (typically
   * `installStatebloomDevtools`) assigns it directly onto a freshly-created element before appending it,
   * so `connectedCallback` reads an already-populated value rather than a module-level global.
   */
  public source: IntentLogSource | null = null;
  /**
   * Distinguishes this installation's panel when more than one `<sb-time-travel-panel>` is
   * mounted on the page — surfaced in the panel's accessible name and visible title.
   * `null` (the default) is correct for a single-root page.
   */
  public label: string | null = null;
  private sourceUnsub: (() => void) | null = null;
  private currentStep = 0;
  // The log length the step was last synced against: a step equal to it is parked at "now".
  private knownTotal = 0;
  // Closed by default. Like the inspector (⌥⇧I) and the render HUD (⌥⇧P), this is a dev overlay
  // that must not sit over the app intercepting pointer events when idle: its host is appended to
  // `document.body` by `installStatebloomDevtools`, and the panel is `position: fixed` on the
  // top-right with the max dev z-index, so a persistently-rendered panel covers app UI and
  // intercepts its clicks. While closed the element renders `nothing`, so there is no fixed overlay
  // in the DOM at all; ⌥⇧T toggles it open.
  private isOpen = false;
  // The element focused when the panel opened, restored on close (the inspector's behaviour).
  private previousFocus: HTMLElement | null = null;

  public connectedCallback(): void {
    ensureTimeTravelStyles();
    // `this.source` is read here, not assigned — the caller sets it before append.
    window.addEventListener('keydown', this.onGlobalKeyDown);
    // An open panel resumes its feed and Escape handling when its host is moved; a closed one
    // holds no subscription, so the source does no work for it.
    if (this.isOpen) {
      this.watchSource();
      pushOpenPanel(this);
    }
    this.requestRender();
  }

  public disconnectedCallback(): void {
    window.removeEventListener('keydown', this.onGlobalKeyDown);
    this.unwatchSource();
    removeOpenPanel(this);
  }

  /** Subscribe to the source and start at the end of history: "what things look like now". */
  private watchSource(): void {
    this.unwatchSource();
    this.sourceUnsub =
      this.source?.subscribe(() => {
        // A new intent may have grown/shrunk the log. A viewer parked at "now" follows the tail;
        // one parked earlier stays put, kept in range.
        const total = this.total();
        this.currentStep =
          this.currentStep === this.knownTotal ? total : Math.min(this.currentStep, total);
        this.knownTotal = total;
        this.requestRender();
      }) ?? null;
    // Read after subscribing: a synced source drops its old list then.
    this.currentStep = this.knownTotal = this.total();
  }

  private unwatchSource(): void {
    this.sourceUnsub?.();
    this.sourceUnsub = null;
  }

  /** ⌥⇧T toggles the panel — the time-travel analogue of the inspector's ⌥⇧I and the HUD's ⌥⇧P. */
  private readonly onGlobalKeyDown = (event: KeyboardEvent): void => {
    if (isPanelShortcut(event, 't')) {
      event.preventDefault();
      this.toggle();
    }
  };

  /** Open or close the panel. Exposed (like the inspector's `toggle`/`open`/`close`) for the hotkey
   *  and for tests. */
  public toggle(): void {
    if (this.isOpen) this.close();
    else this.open();
  }

  public open(): void {
    if (this.isOpen) return;
    this.isOpen = true;
    this.previousFocus = document.activeElement as HTMLElement | null;
    pushOpenPanel(this);
    this.watchSource();
    this.requestRender();
    // A keyboard user lands on the operable control.
    this.querySelector<HTMLElement>('[data-testid="dev.timeTravel.slider"]')?.focus();
  }

  public close(): void {
    if (!this.isOpen) return;
    this.isOpen = false;
    removeOpenPanel(this);
    this.unwatchSource();
    this.requestRender();
    this.previousFocus?.focus?.();
  }

  /** The current step (0 = nothing applied, `total()` = every recorded intent applied). */
  public get step(): number {
    return this.currentStep;
  }

  /** Set the current step, clamped to `[0, total()]`. Exposed for tests; the slider calls it. */
  public setStep(next: number): void {
    const clamped = Math.min(Math.max(next, 0), this.total());
    if (clamped === this.currentStep) return;
    this.currentStep = clamped;
    this.requestRender();
  }

  private total(): number {
    if (!this.source) return 0;
    return this.source.fidelity === 'full'
      ? this.source.stepCount()
      : this.source.getIntents().length;
  }

  private readonly onSliderKeyDown = (event: KeyboardEvent): void => {
    if (hasCommandModifier(event)) return;
    const total = this.total();
    let next: number | null = null;
    switch (event.key) {
      case 'ArrowRight':
      case 'ArrowUp':
        next = this.currentStep + 1;
        break;
      case 'ArrowLeft':
      case 'ArrowDown':
        next = this.currentStep - 1;
        break;
      case 'PageUp':
        next = this.currentStep + 5;
        break;
      case 'PageDown':
        next = this.currentStep - 5;
        break;
      case 'Home':
        next = 0;
        break;
      case 'End':
        next = total;
        break;
      default:
        return;
    }
    event.preventDefault();
    this.setStep(next);
  };

  private readonly requestRender = (): void => {
    render(this.template(), this);
  };

  /** Accessible name — includes `label` when set. */
  private get accessibleName(): string {
    return this.label ? `Intent-log time-travel — ${this.label}` : 'Intent-log time-travel';
  }

  /** Visible title. Not named `title`: that shadows `HTMLElement.title` (the tooltip attribute) and
   *  breaks the class's `HTMLElement` compatibility. Includes `label` when set. */
  private get heading(): string {
    return this.label ? `Time-travel — ${this.label}` : 'Time-travel';
  }

  private template() {
    // Closed by default — render nothing so the fixed-position overlay is absent from the DOM and
    // cannot intercept pointer events on the app beneath it (see the `isOpen` field comment).
    if (!this.isOpen) return nothing;
    const total = this.total();
    const step = Math.min(this.currentStep, total);
    const pct = total === 0 ? 0 : (step / total) * 100;
    return html`
      <section aria-label=${this.accessibleName} class="sb-time-travel-panel">
        <div class="sb-time-travel-panel__header">
          <p class="sb-time-travel-panel__title">${this.heading}</p>
          <p data-testid="dev.timeTravel.step">Step ${step} / ${total}</p>
          <div
            aria-label="Intent-log step"
            aria-valuemax=${total}
            aria-valuemin="0"
            aria-valuenow=${step}
            aria-valuetext=${`Step ${step} of ${total}`}
            class="sb-time-travel-panel__slider"
            data-testid="dev.timeTravel.slider"
            role="slider"
            tabindex="0"
            @keydown=${this.onSliderKeyDown}
          >
            <div class="sb-time-travel-panel__thumb" ${styleProperties({ left: `${pct}%` })}></div>
          </div>
        </div>
        <div
          aria-label="Time-travel details"
          class="sb-time-travel-panel__body"
          role="region"
          tabindex="0"
        >
          ${this.body(step)}
        </div>
      </section>
    `;
  }

  private body(step: number) {
    if (!this.source) return html`<p>No intent-log source installed.</p>`;
    return this.source.fidelity === 'full'
      ? this.fullBody(this.source, step)
      : this.redactedBody(this.source, step);
  }

  // --- Full fidelity: true projection-at-step + diff vs previous step + intent list. ---
  private fullBody(source: FullIntentLogSource<object>, step: number) {
    const log: IntentLog<object> = source.getLog();
    const entities = entitiesInLog(log);
    const severalTables = new Set(entities.map((it) => it.entityTable)).size > 1;
    const slicedNow = logAtStep(log, step);
    const slicedPrev = step > 0 ? logAtStep(log, step - 1) : null;
    const rows = entities.map(({ entityId, entityTable }) => ({
      label: severalTables ? `${entityTable} ${entityId}` : entityId,
      now: project(slicedNow, entityTable, entityId),
      prev: slicedPrev === null ? undefined : project(slicedPrev, entityTable, entityId),
    }));

    return html`
      <p class="sb-time-travel-panel__section-title">Projection at step</p>
      <ul aria-label="Projected entities at this step" data-testid="dev.timeTravel.projection">
        ${rows.map(({ label, now }) => this.projectionRow(label, now))}
      </ul>
      ${
        slicedPrev
          ? html`
              <p class="sb-time-travel-panel__section-title">Changed from previous step</p>
              <ul aria-label="Diff from previous step" data-testid="dev.timeTravel.diff">
                ${rows.map(({ label, now, prev }) => this.diffRow(label, prev?.value, now?.value))}
              </ul>
            `
          : nothing
      }
      ${this.intentList(log, step)}
    `;
  }

  private projectionRow(label: string, projected: ProjectedEntity<object> | undefined) {
    return html`
      <li class="sb-time-travel-panel__row">
        <span>${label}</span>
        <span class="sb-time-travel-panel__value"
          >${projected ? safeJson(projected.value) : '(unknown)'}</span
        >
        <span class="sb-time-travel-panel__status"
          >${projected?.optimistic ? 'optimistic' : 'synced'}</span
        >
      </li>
    `;
  }

  private diffRow(label: string, prev: object | undefined, next: object | undefined) {
    const lines = diffValues(prev, next);
    if (lines.length === 0) return nothing;
    return html`
      <li class="sb-time-travel-panel__row">
        <span>${label}</span>
        <span class="sb-time-travel-panel__diff">${lines.join(', ')}</span>
      </li>
    `;
  }

  private intentList(log: IntentLog<object>, step: number) {
    const intents = log.intents.slice(0, step);
    if (intents.length === 0) return html`<p>No intents up to this step.</p>`;
    return html`
      <p class="sb-time-travel-panel__section-title">Intents up to this step</p>
      <ul aria-label="Intents up to this step">
        ${intents.map(
          (intent) => html`
            <li class="sb-time-travel-panel__row">
              <span class="sb-time-travel-panel__status">${intent.status}</span>
              <span>${intent.auditLabel}</span>
              <span>${intent.entityId}</span>
            </li>
          `
        )}
      </ul>
    `;
  }

  // --- Redaction boundary: step-nav over the redacted intent list, no projection. ---
  private redactedBody(source: RedactedIntentLogSource, step: number) {
    const intents = source.getIntents().slice(0, step);
    return html`
      <p
        class="sb-time-travel-panel__notice"
        data-testid="dev.timeTravel.redactedNotice"
        role="note"
      >
        Projection state is unavailable for the synced store: intents cross the worker redaction
        boundary as metadata only (no base, no values). Step-navigation works here; value-at-step
        reconstruction requires a full local IntentLog (createLocalStore).
      </p>
      ${
        intents.length === 0
          ? html`<p>No intents up to this step.</p>`
          : html`
              <ul
                aria-label="Redacted intents up to this step"
                data-testid="dev.timeTravel.intents"
              >
                ${intents.map(
                  (intent) => html`
                    <li class="sb-time-travel-panel__row">
                      <span class="sb-time-travel-panel__status">${intent.status}</span>
                      <span>${intent.auditLabel}</span>
                      <span>${intent.entityId}</span>
                    </li>
                  `
                )}
              </ul>
            `
      }
    `;
  }
}

// Registered by `installStatebloomDevtools()` under `tag('time-travel-panel')` at call time.
