// The draggable split-pane (window splitter) primitive. Pattern: WAI-ARIA APG "Window Splitter".
//
// THE LIGHT-DOM CONTRACT. Two `[data-resizable-pane]`s with a handle between them. The first is
// the primary pane: this element sizes it, `aria-valuenow` describes it, `aria-controls` names it.
//
//   <sb-resizable aria-label="Sidebar and content" value="30" min="15" max="85" step="5">
//     <div data-resizable-pane>Sidebar</div>
//     <div data-resizable-gutter>              <!-- optional styling wrapper -->
//       <div data-resizable-handle></div>
//       <button type="button" data-resizable-step="decrease">…</button>
//       <button type="button" data-resizable-step="increase">…</button>
//     </div>
//     <div data-resizable-pane>Content</div>
//   </sb-resizable>
//
// The handle is a direct child of the host or of one wrapper, never inside a nested `<sb-resizable>`.
// Parts may arrive after connect, and in turns: a `MutationObserver` waits until both panes and the
// handle are there, then disconnects; until then nothing is wired or generated. The `value`
// attribute seeds the value on first connect only while the `value` property is untouched (a property
// assigned before connect wins), so a move keeps the live value; a later attribute write still wins.
//
// VOCABULARY WARNING: `orientation` is the separator's, written verbatim into `aria-orientation`.
// `vertical` (the default) means panes side by side, the opposite of shadcn's `direction`.
//
// Rules:
//   - SC 2.5.7: step buttons are generated when the consumer authors none, so no instance is
//     drag-only. They are siblings of the separator, never children ("Children Presentational").
//   - The host takes `role="group"` unless a role is set, so `aria-label` on it is allowed.
//   - Never `announce()`; the focused separator's value is the channel. Generated step labels come
//     from the message catalog; `decrease-label`/`increase-label` replace them.
//   - The handle is a focusable `role="separator"` with `aria-orientation`, `aria-valuemin`/`-max`/
//     `-now` (percent), `aria-valuetext` and `aria-controls`; without a name of its own it takes the
//     host's `aria-labelledby` or `aria-label` and follows later changes. A separator left unnamed
//     is reported in development (SB405).
//   - A pane that scrolls is a Tab stop while it does (`scroll-stop.ts`): moving the separator can
//     make any pane scroll, and WebKit gives a scroller no Tab stop of its own.
//   - Styling hooks beside the ARIA (ADR-0008): `data-orientation` and `data-dragging` on the handle,
//     `data-disabled` on a step button at its bound.
//   - No classes: only structural inline style (pane sizing, flex, a ≥24×24 CSS-px handle target);
//     colour, including forced-colors, belongs to the caller. Percent sizing, no media queries.
//
// Keyboard (vertical separator; a horizontal one uses ArrowUp / ArrowDown and never inverts):
//   ArrowRight / ArrowLeft   grow / shrink the primary pane by `step` (swapped under `dir=rtl`)
//   Home / End               jump to `min` / `max`
//   Enter                    collapse to `min`; again to restore (forgotten after any other move)
// Under RTL the pointer math measures from the host's right edge; direction is read per interaction, a
// key press or a whole drag (`resolveTextDirection(this)`), never cached. Rationale: packages/view/DESIGN.md, `resizable.ts`.
import { AriaDefaults } from './aria-defaults.js';
import { CustomStates } from './custom-states.js';
import { setDefaultDisplay } from './default-display.js';
import { defineElement, tag as resolveTag } from './define-element.js';
import { HTMLElementBase } from './html-element-base.js';
import {
  InstanceMessages,
  messageSource,
  type MessageSource,
  type ResizableMessages,
} from './messages.js';
import { hasCommandModifier } from './modifier-keys.js';
import { nameCheck } from './name-check-gate.js';
import { startsPress } from './press-start.js';
import { watchScrollStop } from './scroll-stop.js';
import type { Dispose } from './signals.js';
import { resolveTextDirection } from './text-direction.js';
import { stopWaitingForParts, whenPartsArrive } from './late-parts.js';
import { choiceValue, numberValue } from './invalid-value.js';
import { upgradeProperties } from './upgrade-properties.js';

/** The separator's orientation, written verbatim into `aria-orientation`. `'vertical'` is a vertical
 * bar between side-by-side panes; `'horizontal'` is a horizontal bar between stacked panes. Read the
 * module header's vocabulary warning before mapping this onto shadcn's `direction`. */
export type ResizableOrientation = 'horizontal' | 'vertical';

/** Detail of the `size-change` event of `<sb-resizable>`. */
export interface ResizableSizeChangeDetail {
  /** Whether the user is still dragging the separator. The end of a drag that moved it fires once more,
   * with `false`; so does every key press and step button, which fire once. */
  readonly dragging: boolean;
  /** The size of the primary pane, in percent: the element's `value`. */
  readonly value: number;
}

const DEFAULT_VALUE = 50;
const DEFAULT_MIN = 10;
const DEFAULT_MAX = 90;
const DEFAULT_STEP = 5;
/** The pointer-target floor: 24 CSS px, or 44 with a coarse pointer and `tokens.css`. Applied as a `min-*` so a caller's own styling can only
 * ever make it larger. */
const MIN_TARGET_SIZE = 'var(--sb-target-min, 24px)';

const resizableText: MessageSource<ResizableMessages> = /* @__PURE__ */ messageSource({
  resizable: { decrease: 'Decrease size', increase: 'Increase size' },
});

/** A drag in progress. Everything a move needs that cannot change under the pointer is read once, when
 * the drag begins, so a move reads no computed style. */
interface Drag {
  /** Where the pointer took the handle (`#distance`). A move adds the distance from here to `start`,
   * so a press that does not move changes nothing, whatever lies between the pane and the handle. */
  readonly grabbedAt: number;
  /** Border and padding of the host along the split axis, both sides. `value` is a percentage of the
   * content box. */
  readonly insets: number;
  /** The captured pointer. */
  readonly pointerId: number;
  readonly rtl: boolean;
  /** The value when the drag began. */
  readonly start: number;
  readonly vertical: boolean;
}

/** Monotonic suffix for generated primary-pane ids (`aria-controls` needs a target with an id).
 * Same shape as `accordion.ts`'s own id sequence. */
let paneIdSeq = 0;

/**
 * The split-pane host. Renders nothing of its own beyond the two step controls it generates when the
 * consumer authors none; the panes and handle are the consumer's light DOM. See the module header
 * for the DOM contract, the SC 2.5.7 rationale, and the RTL model.
 */
export class ResizableElement extends HTMLElementBase {
  #primary: HTMLElement | null = null;
  #secondary: HTMLElement | null = null;
  #handle: HTMLElement | null = null;
  /** The name copied from the host onto the handle; `null` while the handle's name is its own, or it
   * has none. */
  #copiedName: {
    readonly attribute: string;
    readonly handle: HTMLElement;
    readonly value: string;
  } | null = null;
  #steps: HTMLElement[] = [];
  readonly #messages = new InstanceMessages(resizableText, () => this.#labelGeneratedSteps());
  /** End the watch that makes each pane a Tab stop while it scrolls; empty while disconnected. */
  #scrollStops: Dispose[] = [];
  #value = DEFAULT_VALUE;
  // From the attribute or a write; a write is not reflected (ADR-0041 §2).
  #orientation: ResizableOrientation = 'vertical';
  #min = DEFAULT_MIN;
  #max = DEFAULT_MAX;
  #step = DEFAULT_STEP;
  #decreaseLabel: string | undefined;
  #increaseLabel: string | undefined;
  /** The position to restore on the next `Enter`, or `null` when not collapsed. */
  #collapsedFrom: number | null = null;
  #drag: Drag | null = null;
  #connected = false;
  /** The authored `value` attribute has been read (first connect). */
  #initialised = false;
  /** `value` was assigned through the property before the first connect; it outranks the attribute. */
  #assigned = false;
  // This element extends `HTMLElementBase`, not `CompoundHostElement`, so it holds its own writer
  // rather than inheriting the `ariaDefaults` accessor. `AriaDefaults` attaches its
  // `ElementInternals` lazily, so constructing it here costs nothing until the first `set()`.
  readonly #ariaDefaults = new AriaDefaults(this);
  // `:state(collapsed)` and `:state(horizontal)`; shares `#ariaDefaults`'s `ElementInternals`.
  private readonly customStates = new CustomStates(() => this.#ariaDefaults.internals);

  /** Whether this element has set the custom state `name` (`collapsed` or `horizontal`), styled as
   * `:state(name)`. There is no public writer. */
  public hasCustomState(name: string): boolean {
    return this.customStates.has(name);
  }

  public static get observedAttributes(): readonly string[] {
    return [
      'value',
      'min',
      'max',
      'step',
      'orientation',
      'decrease-label',
      'increase-label',
      'aria-label',
      'aria-labelledby',
    ];
  }

  /** Overrides the built-in text for this element. */
  public get messages(): Partial<ResizableMessages> | undefined {
    return this.#messages.override;
  }

  public set messages(messages: Partial<ResizableMessages> | undefined) {
    this.#messages.override = messages;
  }

  /** The name of the generated decrease button; the built-in text without one. Not reflected. */
  public get decreaseLabel(): string | undefined {
    return this.#decreaseLabel;
  }

  public set decreaseLabel(next: string | undefined) {
    this.#decreaseLabel = next;
    this.#labelGeneratedSteps();
  }

  /** The name of the generated increase button; the built-in text without one. Not reflected. */
  public get increaseLabel(): string | undefined {
    return this.#increaseLabel;
  }

  public set increaseLabel(next: string | undefined) {
    this.#increaseLabel = next;
    this.#labelGeneratedSteps();
  }

  /** The separator's orientation (see {@link ResizableOrientation}). Defaults to `'vertical'`. */
  public get orientation(): ResizableOrientation {
    return this.#orientation;
  }

  public set orientation(next: ResizableOrientation) {
    // `''` is how a framework clears a property.
    this.#setOrientation(next || undefined);
    this.#applyLimits();
  }

  /** Smallest primary-pane percentage the separator can reach. */
  public get min(): number {
    return this.#min;
  }

  public set min(next: number) {
    this.#min = numberValue(this, 'min', next, DEFAULT_MIN);
    this.#applyLimits();
  }

  /** Largest primary-pane percentage the separator can reach. */
  public get max(): number {
    return this.#max;
  }

  public set max(next: number) {
    this.#max = numberValue(this, 'max', next, DEFAULT_MAX);
    this.#applyLimits();
  }

  /** Percentage points moved per arrow key or per step-control click. */
  public get step(): number {
    return this.#step;
  }

  public set step(next: number) {
    this.#step = numberValue(this, 'step', next, DEFAULT_STEP, true);
    this.#applyLimits();
  }

  /** The primary pane's size, as a percentage of the host's content box along the split axis.
   * Setting it clamps into `[min, max]` and fires no event: `size-change` reports
   * the user's moves only. Not reflected to the `value` attribute:
   * the attribute is the initial/controlled input, the property is the live state (as
   * `ToggleGroupElement.value`). */
  public get value(): number {
    return this.#value;
  }

  public set value(next: number) {
    if (this.#connected) {
      this.#setValue(next);
      return;
    }
    // Not connected: no parts to render and no listener to tell, so land silently. Before the first
    // connect this marks the property as the seed, so the `value` attribute no longer overrides it.
    this.#assigned = true;
    this.#value = this.#clamp(next);
  }

  public connectedCallback(): void {
    // A `value` written before the tag was defined is re-applied while still disconnected, so it
    // lands as a pre-connect assignment: silent, clamped below, and outranking the attribute.
    if (!this.#initialised) {
      upgradeProperties(this, [
        'decreaseLabel',
        'increaseLabel',
        'messages',
        'orientation',
        'min',
        'max',
        'step',
        'value',
      ]);
    }
    this.#connected = true;
    this.#messages.connect();
    // `AriaDefaults` defers to an author-set `role` (ownership is tracked per attribute, on every
    // write, so a role set after connect also wins) and falls back to `internals.role`.
    this.#ariaDefaults.set('role', 'group');
    // The authored `value` is the initial input, honoured on the first connect only. A later
    // re-insertion (reorder, `cache()`, drag-and-drop) must keep the size the user set; an attribute
    // written afterwards is applied by `attributeChangedCallback` instead.
    if (!this.#initialised) {
      this.#initialised = true;
      // A property assigned earlier wins; either way bounds set meanwhile are applied, silently.
      this.#value = this.#clamp(
        this.#assigned
          ? this.#value
          : numberValue(this, 'value', this.getAttribute('value'), DEFAULT_VALUE)
      );
    } else {
      // Bounds written while detached are not re-clamped by `attributeChangedCallback`; settle here,
      // silently (no `size-change`).
      this.#value = this.#clamp(this.#value);
    }
    this.#start();
  }

  public disconnectedCallback(): void {
    this.#connected = false;
    this.#messages.disconnect();
    stopWaitingForParts(this);
    this.#endDrag();
    this.#unwire();
  }

  public attributeChangedCallback(name: string, _old: string | null, value: string | null): void {
    // The fields, and no accessor: before the upgrade is done, an own property still shadows it.
    if (name === 'decrease-label') this.#decreaseLabel = value ?? undefined;
    else if (name === 'increase-label') this.#increaseLabel = value ?? undefined;
    else if (name === 'orientation') this.#setOrientation(value);
    else if (name === 'min') this.#min = numberValue(this, 'min', value, DEFAULT_MIN);
    else if (name === 'max') this.#max = numberValue(this, 'max', value, DEFAULT_MAX);
    else if (name === 'step') this.#step = numberValue(this, 'step', value, DEFAULT_STEP, true);
    // Before the first connect the element has no light DOM to act on, so every pre-connect mutation
    // is a no-op here (the first `connectedCallback` reads the attributes authoritatively). After it,
    // a `value` written while detached still lands, silently, with no listener to tell.
    if (!this.#connected) {
      if (this.#initialised && name === 'value') {
        this.#value = this.#clamp(numberValue(this, 'value', value, DEFAULT_VALUE));
      }
      return;
    }
    if (name === 'value') {
      this.#setValue(numberValue(this, 'value', value, DEFAULT_VALUE));
      return;
    }
    if (name === 'decrease-label' || name === 'increase-label') {
      this.#labelGeneratedSteps();
      return;
    }
    if (name === 'aria-label' || name === 'aria-labelledby') {
      if (this.#handle) this.#nameHandle(this.#handle);
      return;
    }
    this.#applyLimits();
  }

  #setOrientation(raw: unknown): void {
    this.#orientation = choiceValue(
      this,
      'orientation',
      raw,
      ['vertical', 'horizontal'],
      'vertical'
    );
  }

  /** After a change of min, max, step or orientation: re-clamp (a tightened bound may strand the
   * current value) and re-render the whole layout, since orientation swaps the flex axis and the
   * handle's cursor. Before the first connect there is nothing to do. */
  #applyLimits(): void {
    if (!this.#connected) return;
    this.#value = this.#clamp(this.#value);
    this.#sync();
  }

  // ── Wiring ────────────────────────────────────────────────────────────────────────────────────

  /** Resolve the light-DOM parts, generate what is missing, and attach listeners. Returns `false`
   * (and attaches nothing) when the panes/handle are not there yet. Idempotent across a
   * disconnect/reconnect cycle: the parts (including previously-generated step controls) are found
   * still in place and re-attached rather than duplicated. */
  #wire(): boolean {
    const panes = [...this.querySelectorAll<HTMLElement>(':scope > [data-resizable-pane]')];
    this.#primary = panes[0] ?? null;
    this.#secondary = panes[1] ?? null;
    // Without both panes the parts are malformed or still arriving. The handle stays unknown, and so
    // inert: step buttons generated now could double authored ones that follow.
    const handle =
      panes.length < 2
        ? null
        : this.querySelector<HTMLElement>(
            ':scope > [data-resizable-handle], :scope > * > [data-resizable-handle]'
          );
    this.#handle = handle;
    if (!handle || !this.#primary) return false;

    if (this.#primary.id === '') {
      paneIdSeq += 1;
      this.#primary.id = `sb-resizable-pane-${paneIdSeq}`;
    }
    this.#nameHandle(handle);
    nameCheck?.(this, { targets: '[role="separator"]' });

    this.#ensureStepControls(handle);
    this.#labelGeneratedSteps();

    handle.addEventListener('keydown', this.#onKeydown);
    handle.addEventListener('mousedown', this.#onMouseDown);
    handle.addEventListener('pointerdown', this.#onPointerDown);
    handle.addEventListener('pointermove', this.#onPointerMove);
    handle.addEventListener('pointerup', this.#onPointerUp);
    handle.addEventListener('pointercancel', this.#onPointerCancel);
    handle.addEventListener('lostpointercapture', this.#onLostPointerCapture);
    for (const control of this.#steps) control.addEventListener('click', this.#onStepClick);
    this.#scrollStops = panes.slice(0, 2).map((pane) => watchScrollStop(pane));
    return true;
  }

  #unwire(): void {
    this.#handle?.removeEventListener('keydown', this.#onKeydown);
    this.#handle?.removeEventListener('mousedown', this.#onMouseDown);
    this.#handle?.removeEventListener('pointerdown', this.#onPointerDown);
    this.#handle?.removeEventListener('pointermove', this.#onPointerMove);
    this.#handle?.removeEventListener('pointerup', this.#onPointerUp);
    this.#handle?.removeEventListener('pointercancel', this.#onPointerCancel);
    this.#handle?.removeEventListener('lostpointercapture', this.#onLostPointerCapture);
    for (const control of this.#steps) control.removeEventListener('click', this.#onStepClick);
    for (const dispose of this.#scrollStops.splice(0)) dispose();
  }

  /** Wire the parts, waiting for those that are not there yet, and show the state on what is. */
  #start(): void {
    if (!this.#wire()) whenPartsArrive(this, () => this.#start());
    this.#sync();
  }

  /** Copy the host's name onto the handle, replacing an earlier copy. A name the consumer wrote on
   * the handle is never touched. */
  #nameHandle(handle: HTMLElement): void {
    const copied = this.#copiedName;
    if (copied?.handle === handle && handle.getAttribute(copied.attribute) === copied.value) {
      handle.removeAttribute(copied.attribute);
    }
    this.#copiedName = null;
    if (handle.hasAttribute('aria-label') || handle.hasAttribute('aria-labelledby')) return;
    const attribute = this.hasAttribute('aria-labelledby') ? 'aria-labelledby' : 'aria-label';
    const value = this.getAttribute(attribute);
    if (value === null) return;
    handle.setAttribute(attribute, value);
    this.#copiedName = { attribute, handle, value };
  }

  /** SC 2.5.7's pointer alternative. Consumer-authored controls win; anything missing is generated
   * as a plain native `<button>` (UA-styled, so it is visible and forced-colors-safe without this
   * file shipping any CSS) placed after the handle in the handle's own parent, never inside it,
   * decrease before increase; see packages/view/DESIGN.md, `resizable.ts`. */
  #ensureStepControls(handle: HTMLElement): void {
    const parent = handle.parentElement ?? this;
    const authored = this.#ownStepControls();
    const anchor = handle.nextSibling;
    for (const direction of ['decrease', 'increase'] as const) {
      if (authored.some((c) => c.dataset.resizableStep === direction)) continue;
      const control = document.createElement('button');
      control.type = 'button';
      control.dataset.resizableStep = direction;
      control.dataset.resizableGenerated = '';
      control.textContent = direction === 'decrease' ? '−' : '+';
      // Beside an authored partner in the same parent, so the pair still reads decrease, increase.
      const partner = authored.find((c) => c.parentElement === parent);
      const before = direction === 'decrease' ? partner : partner?.nextSibling;
      parent.insertBefore(control, before === undefined ? anchor : before);
    }
    this.#steps = this.#ownStepControls();
  }

  /** Step controls whose nearest resizable ancestor is this element: a nested resizable's own
   * buttons belong to it. Matched by class, since the tag prefix is configurable. */
  #ownStepControls(): HTMLElement[] {
    return [...this.querySelectorAll<HTMLElement>('[data-resizable-step]')].filter((control) => {
      let node = control.parentElement;
      // Private-field brand check: true only for a ResizableElement, whatever its tag.
      while (node && !(#primary in node)) node = node.parentElement;
      return node === this;
    });
  }

  /** Name the generated step controls only. A consumer-authored button owns its own label (and its
   * own translation of it), which this must never overwrite. */
  #labelGeneratedSteps(): void {
    const controls = this.#steps.filter((c) => c.dataset.resizableGenerated !== undefined);
    for (const control of controls) {
      const decrease = control.dataset.resizableStep === 'decrease';
      const label = decrease ? this.#decreaseLabel : this.#increaseLabel;
      const { text } = this.#messages;
      control.setAttribute('aria-label', label ?? (decrease ? text.decrease : text.increase));
    }
  }

  // ── State ─────────────────────────────────────────────────────────────────────────────────────

  #clamp(value: number): number {
    const min = this.min;
    const max = this.max;
    if (!Number.isFinite(value)) return min;
    return Math.min(Math.max(value, min), Math.max(min, max));
  }

  #report(dragging: boolean): void {
    this.dispatchEvent(
      new CustomEvent<ResizableSizeChangeDetail>('size-change', {
        bubbles: true,
        composed: true,
        detail: { dragging, value: this.#value },
      })
    );
  }

  /** A step of the user's that is committed at once. */
  #userSet(next: number): void {
    if (this.#setValue(next)) this.#report(false);
  }

  /**
   * Set the primary-pane percentage and return whether it moved. It reports nothing: code writes come
   * here too. `collapse` is the single caller (`Enter`) allowed to move
   * the separator without discarding the collapse memory; every other path drops it, so a restore
   * can never resurrect a position the user has since moved away from.
   */
  #setValue(next: number, options: { collapse?: boolean } = {}): boolean {
    const clamped = this.#clamp(next);
    // A write that does not move the value (a host echoing `size-change` into the `value` attribute,
    // possibly asynchronously) must not discard the collapse memory.
    if (clamped === this.#value) return false;
    if (options.collapse !== true) this.#forgetCollapse();
    this.#value = clamped;
    this.#syncValue();
    return true;
  }

  #forgetCollapse(): void {
    if (this.#collapsedFrom === null) return;
    this.#collapsedFrom = null;
    this.customStates.set('collapsed', false);
  }

  /** APG: `Enter` collapses the primary pane, and restores the previous position when collapsed. */
  #toggleCollapse(): void {
    if (this.#collapsedFrom !== null) {
      const restore = this.#collapsedFrom;
      this.#forgetCollapse();
      this.#userSet(restore);
      return;
    }
    const min = this.min;
    if (this.#value <= min) return; // already at the collapsed end, and nothing to restore
    const previous = this.#value;
    this.#setValue(min, { collapse: true });
    this.#collapsedFrom = previous;
    this.customStates.set('collapsed', true);
    this.#report(false);
  }

  // ── Rendering (structural inline style only; see the module header) ───────────────────────────

  #sync(): void {
    const vertical = this.orientation === 'vertical';
    this.customStates.set('horizontal', !vertical);
    setDefaultDisplay(this, 'flex');
    this.style.flexDirection = vertical ? 'row' : 'column';
    this.style.alignItems = 'stretch';

    if (this.#primary) {
      this.#primary.style.flexGrow = '0';
      this.#primary.style.flexShrink = '0';
    }
    if (this.#secondary) {
      this.#secondary.style.flexGrow = '1';
      this.#secondary.style.flexShrink = '1';
      this.#secondary.style.flexBasis = '0%';
    }

    const handle = this.#handle;
    if (handle) {
      handle.setAttribute('role', 'separator');
      handle.setAttribute('tabindex', '0');
      handle.setAttribute('aria-orientation', this.orientation);
      handle.setAttribute('data-orientation', this.orientation);
      handle.setAttribute('aria-valuemin', String(this.min));
      handle.setAttribute('aria-valuemax', String(this.max));
      if (this.#primary) handle.setAttribute('aria-controls', this.#primary.id);
      handle.style.flexGrow = '0';
      handle.style.flexShrink = '0';
      handle.style.cursor = vertical ? 'col-resize' : 'row-resize';
      // Without this a touch drag scrolls the page instead of moving the separator.
      handle.style.touchAction = 'none';
      this.#applyTargetFloor(handle);
    }
    for (const control of this.#steps) {
      if (this.#primary) control.setAttribute('aria-controls', this.#primary.id);
      this.#applyTargetFloor(control);
    }
    this.#syncValue();
  }

  /** The part of {@link #sync} that follows the value, which a drag runs on every move. */
  #syncValue(): void {
    if (this.#primary) this.#primary.style.flexBasis = `${this.#value}%`;
    this.#handle?.setAttribute('aria-valuenow', String(this.#value));
    this.#handle?.setAttribute('aria-valuetext', `${this.#value}%`);
    for (const control of this.#steps) this.#syncBound(control);
  }

  /** `aria-disabled`, not `disabled`, so a focused control keeps focus at its bound. An authored
   * button's own `aria-disabled` is left alone; `data-resizable-bound` marks the one written here, on
   * the button so that a copy of the markup has it too. `data-disabled`, the styling hook, always says
   * whether the control is at its bound. */
  #syncBound(control: HTMLElement): void {
    const atBound =
      control.dataset.resizableStep === 'decrease'
        ? this.#value <= this.min
        : this.#value >= this.max;
    control.toggleAttribute('data-disabled', atBound);
    const generated = control.dataset.resizableGenerated !== undefined;
    if (atBound) {
      if (!generated && control.hasAttribute('aria-disabled')) return;
      control.setAttribute('aria-disabled', 'true');
      control.dataset.resizableBound = '';
    } else {
      const written = generated || control.dataset.resizableBound !== undefined;
      delete control.dataset.resizableBound;
      if (written && control.getAttribute('aria-disabled') === 'true') {
        control.removeAttribute('aria-disabled');
      }
    }
  }

  /** The target floor, on both axes so it holds whichever way the gutter is laid out. */
  #applyTargetFloor(element: HTMLElement): void {
    element.style.setProperty('min-inline-size', MIN_TARGET_SIZE);
    element.style.setProperty('min-block-size', MIN_TARGET_SIZE);
  }

  // ── Keyboard ──────────────────────────────────────────────────────────────────────────────────

  readonly #onKeydown = (event: KeyboardEvent): void => {
    if (hasCommandModifier(event)) return;
    const vertical = this.orientation === 'vertical';
    const step = this.step;
    switch (event.key) {
      case 'ArrowLeft':
      case 'ArrowRight': {
        if (!vertical) return; // block-axis splitter: leave the inline pair to the page
        event.preventDefault();
        // §5j rule 4: resolved per keystroke, never cached (see the module header's RTL note).
        const inline = resolveTextDirection(this) === 'rtl' ? -1 : 1;
        const towardMax = event.key === 'ArrowRight' ? inline : -inline;
        this.#userSet(this.#value + step * towardMax);
        return;
      }
      case 'ArrowUp':
      case 'ArrowDown': {
        if (vertical) return; // inline-axis splitter: leave the block pair to the page
        event.preventDefault();
        this.#userSet(this.#value + (event.key === 'ArrowDown' ? step : -step));
        return;
      }
      case 'Home':
        event.preventDefault();
        this.#userSet(this.min);
        return;
      case 'End':
        event.preventDefault();
        this.#userSet(this.max);
        return;
      case 'Enter':
        event.preventDefault();
        this.#toggleCollapse();
        return;
      default:
        return;
    }
  };

  readonly #onStepClick = (event: Event): void => {
    const control = event.currentTarget as HTMLElement;
    if (control.getAttribute('aria-disabled') === 'true') return;
    const delta = control.dataset.resizableStep === 'decrease' ? -this.step : this.step;
    this.#userSet(this.#value + delta);
  };

  // ── Pointer ───────────────────────────────────────────────────────────────────────────────────

  /** The pointer's distance along the split axis from the edge a growing primary pane advances away
   * from: the host's left edge (ltr) or right edge (rtl) for a vertical separator, its top edge
   * otherwise. */
  #distance(
    event: PointerEvent,
    rect: DOMRect,
    { rtl, vertical }: Pick<Drag, 'rtl' | 'vertical'>
  ): number {
    if (!vertical) return event.clientY - rect.top;
    return rtl ? rect.right - event.clientX : event.clientX - rect.left;
  }

  readonly #onPointerDown = (event: PointerEvent): void => {
    const handle = this.#handle;
    if (!handle || event.button > 0) return;
    const vertical = this.orientation === 'vertical';
    const rtl = vertical && resolveTextDirection(this) === 'rtl';
    const style = getComputedStyle(this);
    let insets = 0;
    for (const side of vertical ? ['left', 'right'] : ['top', 'bottom']) {
      for (const name of [`border-${side}-width`, `padding-${side}`]) {
        insets += Number.parseFloat(style.getPropertyValue(name)) || 0;
      }
    }
    this.#drag = {
      grabbedAt: this.#distance(event, this.getBoundingClientRect(), { rtl, vertical }),
      insets,
      pointerId: event.pointerId,
      rtl,
      start: this.#value,
      vertical,
    };
    handle.setAttribute('data-dragging', '');
    // Suppress the text selection a drag across the panes would otherwise paint.
    this.style.userSelect = 'none';
    try {
      handle.setPointerCapture(event.pointerId);
    } catch {
      // No capture support (an older UA, or a test DOM). The drag still tracks for as long as the
      // pointer stays over the handle: degraded, never broken.
    }
    // `preventDefault()` suppresses the text selection a drag across the panes would paint, but it
    // also suppresses the default focus that a mousedown would have given the handle, so focus is
    // moved explicitly. Without this, grabbing the divider with a pointer and then reaching for the
    // arrow keys would do nothing. Same pointerdown shape as `ui/slider.ts`'s thumb.
    event.preventDefault();
    handle.focus({ preventScroll: true });
  };

  // Only for a press that began with a `pointermove` ({@link startsPress}): a prevented `pointerdown`
  // has no `mousedown`.
  readonly #onMouseDown = (event: MouseEvent): void => {
    if (this.#drag !== null) event.preventDefault();
  };

  readonly #onPointerMove = (event: PointerEvent): void => {
    if (this.#drag === null && startsPress(event)) this.#onPointerDown(event);
    if (event.pointerId !== this.#drag?.pointerId) return;
    this.#trackPointer(event, this.#drag);
    event.preventDefault();
  };

  readonly #onPointerUp = (event: PointerEvent): void => {
    if (event.pointerId !== this.#drag?.pointerId) return;
    this.#trackPointer(event, this.#drag);
    this.#commitDrag();
  };

  // A cancelled pointer (the UA took it over, e.g. a scroll gesture won) does not commit a final
  // position: the last `pointermove` already committed everything the user asked for, and treating
  // the cancel coordinate as intent would move the separator on a gesture the user did not complete.
  readonly #onPointerCancel = (event: PointerEvent): void => {
    if (event.pointerId === this.#drag?.pointerId) this.#commitDrag();
  };

  // Capture can be lost with no pointerup/pointercancel (the handle re-parented, another
  // element took capture); a drag left running would keep resizing on a later hover move.
  readonly #onLostPointerCapture = (): void => this.#commitDrag();

  /** The end of a drag commits what its moves set. A disconnect ends a drag and reports nothing. */
  #commitDrag(): void {
    const start = this.#drag?.start;
    this.#endDrag();
    if (start !== undefined && start !== this.#value) this.#report(false);
  }

  #trackPointer(event: PointerEvent, drag: Drag): void {
    const rect = this.getBoundingClientRect();
    const size = (drag.vertical ? rect.width : rect.height) - drag.insets;
    if (size <= 0) return; // unlaid-out host: no meaningful percentage exists yet
    const { start } = drag;
    const moved = this.#distance(event, rect, drag) - drag.grabbedAt;
    // Resolve to 0.01 %: whole percents would step 25.6 px on a 2560 px host. Back at the start the
    // value is the one it had there, which may be finer.
    const next = moved === 0 ? start : Math.round((start + (moved / size) * 100) * 100) / 100;
    if (this.#setValue(next)) this.#report(true);
  }

  #endDrag(): void {
    const drag = this.#drag;
    if (drag === null) return;
    this.#drag = null;
    const handle = this.#handle;
    if (handle) {
      handle.removeAttribute('data-dragging');
      try {
        handle.releasePointerCapture(drag.pointerId);
      } catch {
        // Capture was never taken (see `#onPointerDown`); nothing to release.
      }
    }
    this.style.userSelect = '';
  }
}

/** StateBloom's default tag for the splitter (the `sb-*` prefix, ADR-0006 §2). */
export const RESIZABLE_DEFAULT_TAG = 'sb-resizable';

/**
 * Register {@link ResizableElement} under `tag` (default {@link RESIZABLE_DEFAULT_TAG}).
 * Caller-invoked and tree-shake-safe (never a module-load side-effect), guarded and idempotent via
 * `defineElement`, matching `defineMenubar`/`defineAccordion`.
 */
export function defineResizable(tag: `${string}-${string}` = resolveTag('resizable')): void {
  defineElement(tag, ResizableElement);
}

// The default-prefix tag (see `accordion.ts`).
declare global {
  interface HTMLElementEventMap {
    'size-change': CustomEvent<ResizableSizeChangeDetail>;
  }
  interface HTMLElementTagNameMap {
    'sb-resizable': ResizableElement;
  }
}
