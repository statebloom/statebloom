// Headless Toggle and compound ToggleGroup, following ADR-0010's "native compound parts" convention
// in the same shape as `radio-group.ts` and `overlays/select.ts`:
//
//   <!-- standalone -->
//   <sb-toggle pressed @change=${onChange}>Bold</sb-toggle>
//   <!-- grouped -->
//   <sb-toggle-group aria-label="Alignment" value="left" @change=${onChange}>
//     <sb-toggle value="left">Left</sb-toggle>
//     <sb-toggle value="center">Center</sb-toggle>
//     <sb-toggle value="right">Right</sb-toggle>
//   </sb-toggle-group>
//   <!-- grouped, multiple: a comma-separated value presses each listed toggle -->
//   <sb-toggle-group aria-label="Text style" multiple value="bold,italic" @change=${onChange}>
//     <sb-toggle value="bold">Bold</sb-toggle>
//     <sb-toggle value="italic">Italic</sb-toggle>
//     <sb-toggle value="underline">Underline</sb-toggle>
//   </sb-toggle-group>
//
// The author may write the controls, checkboxes for several choices or radios for one:
// `<sb-toggle><label><input type="checkbox" name="style" value="bold"> Bold</label></sb-toggle>` (ADR-0041
// §4). They own the value, keys and submission. The Root reads and writes them, and each `<sb-toggle>`
// around one, in a group or alone, has no role or tab stop and only shows its state. What follows is
// about toggles without one.
//
// Dual nature. A `sb-toggle` is a complete control on its own, so it is never inert when unparented
// (unlike an orphan `sb-radio`). Its one-shot `ContextConsumer` over `TOGGLE_GROUP_CONTEXT` is
// answered synchronously during `connectHost()` when a group is already providing: a `null`
// `#groupContext` means self-manage (own `pressed` signal seeded from the attribute, own
// click/Enter/Space handling, own `input` and `change` events); non-null means the Root (`ToggleGroupElement`)
// drives `pressed`/tabindex through the context's `ReadonlySignal`s and clicks/keys ask the Root to
// act. A standalone toggle whose enclosing group starts providing later (the group's tag defined
// after the toggle's) is answered then and switches to grouped. Parts and context follow ADR-0010
// and design-system-authoring.md §5d.
//
// Pattern: WAI-ARIA APG "Toolbar", not a radiogroup. `role="toolbar"` + `aria-orientation` on the
// Root (the consumer supplies `aria-label`), `role="button"` + `aria-pressed` on each toggle. An
// author `role` wins, such as `role="group"` for a group inside another toolbar; `aria-orientation`
// is then not written, because `group` does not support it. Roving tabindex: exactly
// one toggle has `tabindex="0"` (the focused one, else the pressed one, else the first enabled one);
// every other toggle has `tabindex="-1"`. Arrows move focus only; they never toggle.
//   ArrowRight / ArrowDown   focus the next enabled toggle (wraps)
//   ArrowLeft / ArrowUp      focus the previous enabled toggle (wraps)
//   Home / End               focus the first / last enabled toggle
//   Enter / Space            toggle the focused toggle (once per press: a held key's repeats are
//                            ignored, as on a native button)
// `orientation` (default `horizontal`) picks the axis: a horizontal group moves on Left/Right and
// leaves Up/Down to the page, a `vertical` one moves on Up/Down and leaves Left/Right, as `sb-tabs`
// does. Under `dir=rtl` the horizontal pair inverts; the vertical pair and Home/End never do (see
// `text-direction.ts` and design-system-authoring.md §5j). Disabled toggles (their own `disabled` or
// the group's) are skipped by arrows and reject click/Enter/Space.
//
// Keys reach the model only from a toggle or its decorative content (an icon, a label span). A
// control placed in the group outside the toggles keeps its own keys, and so does an editable control
// nested inside a toggle, grouped or standalone (an `input`, `textarea`, `select`, `contenteditable`
// region or form-associated custom element, see `editable-control.ts`): its keys and clicks neither
// toggle nor move focus.
//
// Without `multiple` it behaves like RadioGroup with one difference: it is deselectable (pressing the
// pressed toggle clears it to `null`). `multiple` tracks an independent pressed set.
//
// The keyboard model is hand-rolled here, as in `radio-group.ts`. The Root is not form-associated;
// its `ElementInternals` handle only reflects the role and orientation defaults. Imports only sibling
// `@statebloom/view` modules and ships no human text.
// Rationale and trade-offs: packages/view/DESIGN.md, `toggle-group.ts`.
import { authoredTagCheck } from './authored-tag-check.js';
import { CompoundHostElement } from './compound-host-element.js';
import { choiceValue } from './invalid-value.js';
import { reflectAttribute } from './reflect-attribute.js';
import { ContextConsumer, ContextProvider, createContext, type Context } from './context.js';
import { defineElement, getTagPrefix } from './define-element.js';
import { inDocumentOrder, itemContaining, parseValueList, toggleInList } from './compound-items.js';
import { isInsideEditableControl } from './editable-control.js';
import { enabledNeighbor } from './enabled-neighbor.js';
import { reportChoice } from './forms/value-events.js';
import { hasCommandModifier } from './modifier-keys.js';
import { cancelParserWait, isBeingParsed, waitForParser } from './parser-wait.js';
import {
  effect,
  readonly,
  signal,
  type Dispose,
  type ReadonlySignal,
  type Signal,
} from './signals.js';
import { resolveTextDirection } from './text-direction.js';
/** A registered toggle, as the Root sees it: its current value and disabled state, and the DOM node
 * (for DOM-order sorting during arrow navigation / tab-stop resolution). Supplied by `ToggleElement` on
 * registration with a Root. */
export interface ToggleGroupItemHandle {
  readonly disabled: () => boolean;
  readonly element: HTMLElement;
  readonly value: () => string;
}

/**
 * The compound ToggleGroup's shared state + callbacks, provided by the Root over
 * {@link TOGGLE_GROUP_CONTEXT} and consumed by the `toggle` part when it has a Root ancestor. The
 * reactive fields are {@link ReadonlySignal}s so the part re-syncs by reading them inside its own
 * `effect()`; the callbacks are stable, Root-bound methods a part invokes to drive state (registration,
 * toggling). This is the entire seam between the Root and its parts.
 */
export interface ToggleGroupContext {
  /** Whether the whole group is disabled (the Root's own `disabled` attribute). A toggle combines this
   * with its own `disabled` attribute. */
  readonly disabled: ReadonlySignal<boolean>;
  /** Whether `value` is currently pressed (untracked point read — pair with `pressedValues` in an
   * effect for reactivity). */
  isPressed(value: string): boolean;
  /** A registered toggle's own `disabled` attribute changed; the Root recomputes the roving tab stop.
   * Call from an attribute callback, never from inside an effect. */
  itemDisabledChanged(): void;
  /** The currently pressed value(s), in press order. Single mode holds 0 or 1 entries; multiple mode
   * holds any number. */
  readonly pressedValues: ReadonlySignal<readonly string[]>;
  /** Register a toggle with the Root; returns an unregister to call on the toggle's disconnect. */
  registerItem(handle: ToggleGroupItemHandle): () => void;
  /** The value of the toggle that is the group's single roving tab stop (`tabindex="0"`): the toggle
   * that has focus, else the (first) pressed one, else the first enabled one. `null` when there is no
   * enabled toggle yet. */
  readonly tabStopValue: ReadonlySignal<string | null>;
  /** Commit a toggle of `value` (single mode: press it, replacing any other press, or clear it when it
   * was already pressed, since single mode is deselectable; multiple mode: flip its own membership).
   * Emits `change`. */
  toggle(value: string): void;
}

/** The context key the `toggle` part requests. A `Symbol` gives it unique identity; the phantom brand
 * types the value both sides agree on (see `createContext`). */
export const TOGGLE_GROUP_CONTEXT: Context<ToggleGroupContext> = createContext<ToggleGroupContext>(
  Symbol('sb-toggle-group-context')
);

/** The controls an author can write inside an `<sb-toggle>`. */
const AUTHORED_INPUT = ':is(input[type="checkbox"], input[type="radio"])';

/** Show on an `<sb-toggle>` the state of the control the author wrote inside it. */
const mirrorAuthored = Symbol('mirrorAuthored');

/**
 * The ToggleGroup root. Owns state, provides {@link TOGGLE_GROUP_CONTEXT}, and owns keyboard (roving
 * tabindex; APG toolbar arrow/Home/End/Enter/Space model). Renders nothing itself; its light-DOM
 * children (the `toggle` parts) are the view.
 *
 * Defaults to `role="toolbar"` with `aria-orientation`. A `role` you set before the group connects
 * wins; use `role="group"` for a toggle group inside another toolbar. Name the group with
 * `aria-label` or `aria-labelledby`.
 *
 * Around checkboxes or radios the author wrote inside the toggles, it reads and writes those and leaves
 * the keys to the browser. Its default role is then `group` for checkboxes and `radiogroup` for radios.
 */
export class ToggleGroupElement extends CompoundHostElement {
  // Reactive state (all mutations happen from user events or item registration, never from inside
  // an effect, so no `ReactiveCycleError` is possible).
  readonly #pressedSig: Signal<readonly string[]> = signal<readonly string[]>([]);
  readonly #tabStopSig: Signal<string | null> = signal<string | null>(null);
  readonly #disabledSig: Signal<boolean> = signal(false);

  #multiple = false;
  #orientation: 'horizontal' | 'vertical' = 'horizontal';
  // The array last parsed from the `value` attribute. While `#pressedSig` still holds this exact
  // reference the pressed set is attribute-derived (no press, setter or `values` write replaced it), so a
  // `multiple` change can re-parse the authored pair without clobbering user state.
  #attributeParsed: readonly string[] | null = null;
  /** The authored `value` attribute has been consumed (first connect). */
  #initialised = false;
  readonly #items = new Set<ToggleGroupItemHandle>();
  /** The toggle that has focus. */
  #focused: ToggleGroupItemHandle | undefined = undefined;
  #contextProvider: ContextProvider<ToggleGroupContext> | null = null;

  readonly #context: ToggleGroupContext = {
    disabled: readonly(this.#disabledSig),
    isPressed: (value) => this.#pressedSig.peek().includes(value),
    itemDisabledChanged: () => this.#recomputeTabStop(),
    pressedValues: readonly(this.#pressedSig),
    registerItem: (handle) => this.#registerItem(handle),
    tabStopValue: readonly(this.#tabStopSig),
    toggle: (value) => this.#toggle(value),
  };

  public static get observedAttributes(): readonly string[] {
    return ['multiple', 'value', 'disabled', 'orientation'];
  }

  /** `"horizontal"` (default) or `"vertical"`, from the `orientation` attribute or a write; not
   * reflected. It picks the arrow
   * keys that move focus: Left/Right or Up/Down. The other pair is left to the page. A toolbar also
   * exposes it as `aria-orientation`. */
  public get orientation(): 'horizontal' | 'vertical' {
    return this.#orientation;
  }

  public set orientation(next: 'horizontal' | 'vertical') {
    // `''` is how a framework clears a property.
    this.#setOrientation(next || undefined);
  }

  /** Whether several toggles can be pressed at once, from the `multiple` boolean attribute or a
   * write; not reflected. Around native controls their type decides: true for checkboxes. */
  public get multiple(): boolean {
    const [input] = this.#authoredInputs();
    return input === undefined ? this.#multiple : input.type === 'checkbox';
  }

  public set multiple(next: boolean) {
    this.#setMultiple(Boolean(next));
  }

  /** Whether every toggle of the group is disabled: mirrors the `disabled` boolean attribute, or the
   * native controls inside the toggles. */
  public get disabled(): boolean {
    const inputs = this.#authoredInputs();
    return inputs.length === 0
      ? this.hasAttribute('disabled')
      : inputs.every((input) => input.disabled);
  }

  public set disabled(next: boolean) {
    const inputs = this.#authoredInputs();
    if (inputs.length === 0) reflectAttribute(this, 'disabled', next);
    for (const input of inputs) input.disabled = next;
    this.#mirror(inputs);
  }

  /** Controlled pressed value without `multiple` (empty string ⇒ nothing pressed). With `multiple`
   * use {@link values}. As the initial state, a `multiple` group also reads a comma-separated
   * `value` attribute: `<sb-toggle-group multiple value="bold,italic">` presses `bold` and
   * `italic`. Entries are trimmed and empty ones are dropped, so `" bold , ,italic"` presses the same
   * two values. Any other group takes the whole attribute as one value. */
  public get value(): string {
    return this.values[0] ?? '';
  }

  public set value(next: string) {
    this.values = next === '' ? [] : [next];
  }

  /** Controlled pressed set: the `multiple` analog of {@link value}. Values are in the order they were
   * pressed, or around native controls in the order of the document. */
  public get values(): readonly string[] {
    const inputs = this.#authoredInputs();
    if (inputs.length === 0) return this.#pressedSig.peek();
    return inputs.filter((input) => input.checked).map((input) => input.value);
  }

  public set values(next: readonly string[]) {
    const inputs = this.#authoredInputs();
    if (inputs.length > 0) {
      for (const input of inputs) input.checked = next.includes(input.value);
      this.#mirror(inputs);
      return;
    }
    this.#pressedSig.set([...next]);
    this.#recomputeTabStop();
  }

  public connectedCallback(): void {
    this.upgradeProperties('multiple', 'orientation', 'disabled');
    // The authored `value` is the initial state, read on the first connect only. A later
    // re-insertion must keep what the user did (including clearing a deselectable selection, which
    // "the set is empty" cannot tell apart from "never touched"). A `value` attribute written later
    // still lands through `attributeChangedCallback`.
    if (!this.#initialised) {
      this.#initialised = true;
      this.upgradeProperties('value', 'values');
      const attrValue = this.getAttribute('value');
      if (
        attrValue !== null &&
        attrValue !== '' &&
        (this.#pressedSig.peek().length === 0 || this.#pressedSig.peek() === this.#attributeParsed)
      ) {
        this.#applyValueAttribute(attrValue);
      }
    }
    this.#disabledSig.set(this.hasAttribute('disabled'));
    this.#syncRole();
    // Provide the context before children connect (they dispatch `context-request` from their own
    // `connectedCallback`, which runs after this one in tree order; see context.ts's light-DOM note).
    if (!this.#contextProvider) {
      this.#contextProvider = new ContextProvider<ToggleGroupContext>(
        this,
        () => this,
        TOGGLE_GROUP_CONTEXT,
        this.#context
      );
    }
    this.addEventListener('keydown', this.#onKeydown);
    this.addEventListener('focusin', this.#onFocusChange);
    this.addEventListener('focusout', this.#onFocusChange);
    this.connectHost();
    this.#recomputeTabStop();
  }

  public disconnectedCallback(): void {
    this.removeEventListener('keydown', this.#onKeydown);
    this.removeEventListener('focusin', this.#onFocusChange);
    this.removeEventListener('focusout', this.#onFocusChange);
    this.disconnectHost();
  }

  public attributeChangedCallback(name: string, _old: string | null, value: string | null): void {
    if (name === 'multiple') {
      this.#setMultiple(value !== null);
    } else if (name === 'value') {
      if (value === null || value === '') {
        this.#attributeParsed = null;
        this.#pressedSig.set([]);
      } else {
        this.#applyValueAttribute(value);
      }
      this.#recomputeTabStop();
    } else if (name === 'disabled') {
      this.#disabledSig.set(value !== null);
    } else if (name === 'orientation') {
      this.#setOrientation(value);
    }
  }

  // Neither setter is reflected (ADR-0041 §2), so the field is what the group goes by.
  #setMultiple(multiple: boolean): void {
    this.#multiple = multiple;
    // `value` may have been parsed while the mode was still the default: re-parse the authored
    // pair so attribute order never changes the result. Skipped once a user press/setter replaced it.
    const attrValue = this.getAttribute('value');
    if (
      attrValue !== null &&
      attrValue !== '' &&
      this.#pressedSig.peek() === this.#attributeParsed
    ) {
      this.#applyValueAttribute(attrValue);
      this.#recomputeTabStop();
    }
  }

  #setOrientation(raw: unknown): void {
    this.#orientation = choiceValue(
      this,
      'orientation',
      raw,
      ['horizontal', 'vertical'],
      'horizontal'
    );
    this.#syncOrientation();
  }

  /** A toolbar is one Tab stop with arrow keys of ours, which native controls are not. */
  #syncRole(): void {
    const [input] = this.#authoredInputs();
    const native = input?.type === 'radio' ? 'radiogroup' : 'group';
    this.ariaDefaults.set('role', input === undefined ? 'toolbar' : native);
    this.#syncOrientation();
  }

  /** The checkboxes and radios the author wrote inside the toggles. One beside the toggles is no part
   * of the group. */
  #authoredInputs(): HTMLInputElement[] {
    const inputs = this.querySelectorAll<HTMLInputElement>(`${this.#partTag} ${AUTHORED_INPUT}`);
    return [...inputs].filter((input) => input.closest(this.localName) === this);
  }

  /** The tag `defineToggleGroup` gives the toggles of this group. */
  get #partTag(): string {
    return this.localName.replace(/-group$/, '');
  }

  #mirror(inputs: readonly HTMLInputElement[]): void {
    for (const input of inputs) input.closest<ToggleElement>(this.#partTag)?.[mirrorAuthored]?.();
  }

  /** Only a toolbar gets `aria-orientation`: an author role such as `group` does not support it. */
  #syncOrientation(): void {
    const toolbar = (this.getAttribute('role') ?? 'toolbar') === 'toolbar';
    this.ariaDefaults.set('aria-orientation', toolbar ? this.orientation : null);
  }

  #applyValueAttribute(raw: string): void {
    const parsed = parseValueList(raw, this.#multiple);
    this.#attributeParsed = parsed;
    this.#pressedSig.set(parsed);
  }

  /** Registered toggles in DOM order. */
  #orderedItems(): ToggleGroupItemHandle[] {
    return inDocumentOrder(this.#items);
  }

  #enabledItems(): ToggleGroupItemHandle[] {
    return this.#orderedItems().filter((item) => !item.disabled());
  }

  /** The toggle that `node` is in; see {@link itemContaining}. */
  #itemAt(node: EventTarget | null): ToggleGroupItemHandle | undefined {
    return itemContaining(this.#items, node);
  }

  #recomputeTabStop(): void {
    // Tab leaves from the focused toggle, so while another one held the stop, Tab would land on it.
    const focused = this.#focused;
    if (focused && this.#items.has(focused) && !focused.disabled()) {
      this.#tabStopSig.set(focused.value());
      return;
    }
    const pressed = this.#pressedSig.peek();
    if (pressed.length > 0) {
      // Prefer the DOM-order-first pressed enabled item so the tab stop is deterministic even when
      // multiple values are pressed (multiple mode). A disabled pressed item renders
      // `tabindex="-1"`, so it cannot hold the stop. When no registered pressed item is enabled
      // (values matching no toggle, or every match disabled), fall through to the first enabled toggle.
      const firstEnabledPressed = this.#orderedItems().find(
        (item) => pressed.includes(item.value()) && !item.disabled()
      );
      if (firstEnabledPressed) {
        this.#tabStopSig.set(firstEnabledPressed.value());
        return;
      }
    }
    this.#tabStopSig.set(this.#enabledItems()[0]?.value() ?? null);
  }

  #registerItem(handle: ToggleGroupItemHandle): () => void {
    const input = handle.element.querySelector(AUTHORED_INPUT);
    if (input !== null) {
      // The browser moves, presses and submits it. The parser may only now have reached it.
      this.#syncRole();
      if (input === this.#authoredInputs()[0])
        authoredTagCheck?.(this, input, ['value', 'disabled']);
      return () => {};
    }
    this.#items.add(handle);
    this.#recomputeTabStop();
    return () => {
      this.#items.delete(handle);
      this.#recomputeTabStop();
    };
  }

  #toggle(value: string): void {
    // Single mode is deselectable.
    this.#pressedSig.set(toggleInList(this.#pressedSig.peek(), value, this.#multiple));
    this.#recomputeTabStop();
    reportChoice(this);
  }

  /** Move DOM focus from `origin` to the next enabled toggle in `direction`, wrapping at the ends. APG
   * toolbar: this only moves focus; it does not toggle anything (unlike RadioGroup's
   * arrow-selects-in-one-stroke). */
  #moveFocus(origin: ToggleGroupItemHandle, direction: -1 | 1): void {
    enabledNeighbor(this.#orderedItems(), origin, direction)?.element.focus();
  }

  #focusEdge(edge: 'first' | 'last'): void {
    const items = this.#enabledItems();
    if (items.length === 0) return;
    const item = edge === 'first' ? items[0] : items.at(-1);
    item?.element.focus();
  }

  /** A `focusout` names the element that focus goes to, so a move inside the group is one change. */
  readonly #onFocusChange = (event: FocusEvent): void => {
    const focused = this.#itemAt(event.type === 'focusin' ? event.target : event.relatedTarget);
    if (focused === this.#focused) return;
    this.#focused = focused;
    this.#recomputeTabStop();
  };

  readonly #onKeydown = (event: KeyboardEvent): void => {
    if (this.hasAttribute('disabled') || hasCommandModifier(event)) return;
    // Only keys on one of this root's own toggles are handled; a nested input, textarea or button,
    // and an editable control inside a toggle, keep their own keys (typing, caret movement,
    // activation).
    const origin = this.#itemAt(event.target);
    if (origin === undefined) return;
    // The horizontal pair inverts under `dir=rtl` (the next toggle is the visually-left one); the
    // vertical pair never does, and Home/End never do either: they mean first/last in reading
    // order, which `dir` already reorders visually. See `text-direction.ts`'s header.
    const inline = resolveTextDirection(this) === 'rtl' ? -1 : 1;
    // The arrow pair of the other axis is not ours: it falls through unhandled, so the page keeps it.
    const vertical = this.orientation === 'vertical';
    switch (event.key) {
      case 'ArrowDown':
        if (!vertical) break;
        event.preventDefault();
        this.#moveFocus(origin, 1);
        break;
      case 'ArrowUp':
        if (!vertical) break;
        event.preventDefault();
        this.#moveFocus(origin, -1);
        break;
      case 'ArrowRight':
        if (vertical) break;
        event.preventDefault();
        this.#moveFocus(origin, inline);
        break;
      case 'ArrowLeft':
        if (vertical) break;
        event.preventDefault();
        this.#moveFocus(origin, inline === 1 ? -1 : 1);
        break;
      case 'Home':
        event.preventDefault();
        this.#focusEdge('first');
        break;
      case 'End':
        event.preventDefault();
        this.#focusEdge('last');
        break;
      case 'Enter':
      case ' ': {
        event.preventDefault();
        // A held key repeats `keydown`; one physical press toggles once.
        if (!event.repeat && !origin.disabled()) this.#toggle(origin.value());
        break;
      }
      default:
        break;
    }
  };
}

/**
 * A single toggle. `role="button"` + `aria-pressed`, exposing the `:state(on)` + `:state(disabled)`
 * custom states. Dual nature (see the module header): standalone (no ToggleGroup ancestor) it
 * self-manages a `pressed` signal seeded from the `pressed` attribute and handles its own click/
 * Enter/Space; grouped, it consumes {@link TOGGLE_GROUP_CONTEXT}, registers with the Root, and both its
 * `pressed` state and roving `tabindex` are driven by the Root's reactive context (the Root owns
 * keyboard entirely in that case; this element adds no keydown listener when grouped, just as
 * `RadioElement` leaves Space/arrow handling to `RadioGroupElement`).
 *
 * Around a checkbox or radio the author wrote it does none of that: it has no role and no tab stop, and
 * its states follow that control.
 */
export class ToggleElement extends CompoundHostElement {
  #groupContext: ToggleGroupContext | null = null;
  #disposeEffect: Dispose | undefined = undefined;
  #unregister: (() => void) | undefined = undefined;
  #unwatch: (() => void) | undefined = undefined;
  /** Connected, with no group and no control of the author's. */
  #standalone = false;
  // Standalone `pressed` is live state: the attribute seeds it once, on the first standalone connect
  // (or the first after leaving a group), never on re-insertion, and never over a value assigned
  // through the property beforehand.
  #standaloneSeeded = false;
  #pressedAssigned = false;
  readonly #pressedSig: Signal<boolean> = signal(false);
  // The toggle's own `disabled` attribute as a signal, so the grouped sync effect re-runs on flip.
  readonly #ownDisabledSig: Signal<boolean> = signal(false);
  // The toggle's own `value` attribute as a signal, so the grouped sync effect re-runs when the part
  // is re-keyed.
  readonly #valueSig: Signal<string> = signal('');

  constructor() {
    super();
    // One-shot read (subscribe:false): the provided handle is stable, so a subscription would never
    // re-fire. The callback runs synchronously during `connectHost()` below (inside this element's
    // own `connectedCallback`, not inside any effect) if, and only if, a ToggleGroup Root ancestor is
    // listening; if none is, `#groupContext` stays `null` until an enclosing group starts providing,
    // which answers from a microtask (see context.ts), again outside any effect. That is the whole
    // standalone-vs-grouped detection mechanism (see the module header).
    new ContextConsumer<ToggleGroupContext>(
      this,
      () => this,
      TOGGLE_GROUP_CONTEXT,
      (value) => this.#receiveGroup(value),
      { subscribe: false }
    );
  }

  public static get observedAttributes(): readonly string[] {
    return ['pressed', 'value', 'disabled'];
  }

  /** The value this toggle registers under when grouped (ignored when standalone), from the `value`
   * attribute or a write; not reflected. Around a native control, the value of that. */
  public get value(): string {
    return this.#authoredInput()?.value ?? this.#valueSig.peek();
  }

  public set value(next: string) {
    const value = String(next ?? '');
    const input = this.#authoredInput();
    if (input === null) this.#setValue(value);
    else input.value = value;
  }

  /** Whether this toggle is disabled: mirrors its own `disabled` boolean attribute, or the native
   * control inside it. A disabled group disables it without setting this. */
  public get disabled(): boolean {
    return this.#authoredInput()?.disabled ?? this.hasAttribute('disabled');
  }

  public set disabled(next: boolean) {
    const input = this.#authoredInput();
    if (input === null) {
      reflectAttribute(this, 'disabled', next);
      return;
    }
    input.disabled = next;
    this[mirrorAuthored]();
  }

  /** Whether this toggle is pressed. Grouped, this is a read-through onto the group's membership,
   * driven by the Root, so setting it while grouped is a no-op; drive state through the group's
   * `value`/`values`/`toggle()` instead. Standalone, this is the element's own controlled state, or
   * whether the native control inside it is checked. */
  public get pressed(): boolean {
    const input = this.#authoredInput();
    if (input !== null) return input.checked;
    return this.#groupContext !== null
      ? this.#groupContext.isPressed(this.value)
      : this.#pressedSig.peek();
  }

  public set pressed(next: boolean) {
    if (this.#groupContext !== null) return;
    const input = this.#authoredInput();
    if (input !== null) {
      input.checked = next;
      this[mirrorAuthored]();
      return;
    }
    this.#pressedAssigned = true;
    this.#pressedSig.set(next);
    this.#syncStandalone();
  }

  public connectedCallback(): void {
    this.upgradeProperties('value', 'disabled');
    // Whether the author wrote a control inside is known at the end tag.
    if (!isBeingParsed(this)) this.#connect();
    else waitForParser(this, () => this.isConnected && this.#connect());
  }

  #connect(): void {
    const input = this.#authoredInput();
    if (input === null) {
      this.ariaDefaults.set('role', 'button');
      this.addEventListener('click', this.#onClick);
    }
    this.connectHost(); // resolves #groupContext synchronously when a Root ancestor is listening
    if (input !== null) {
      this.#watch(input);
      authoredTagCheck?.(this, input, ['pressed', 'value', 'disabled']);
    } else if (this.#groupContext === null) {
      // Standalone: self-manage. Grouped setup already ran inside `#receiveGroup` above.
      if (!this.#standaloneSeeded && !this.#pressedAssigned) {
        this.#pressedSig.set(this.hasAttribute('pressed'));
      }
      this.#standaloneSeeded = true;
      this.#standalone = true;
      this.addEventListener('keydown', this.#onKeydown);
      this.#syncStandalone();
    }
    // After group resolution, because what `pressed` means depends on it: standalone, the
    // pre-definition write is the newer state and lands after the attribute seed above; grouped, the
    // setter is a no-op and the group's membership rules. Either way the own property is gone.
    this.upgradeProperties('pressed');
  }

  public disconnectedCallback(): void {
    cancelParserWait(this);
    this.#standalone = false;
    this.#unwatch?.();
    this.#unwatch = undefined;
    this.removeEventListener('click', this.#onClick);
    this.removeEventListener('keydown', this.#onKeydown);
    this.#disposeEffect?.();
    this.#disposeEffect = undefined;
    this.#unregister?.();
    this.#unregister = undefined;
    // Leaving the group (a move out, or the first half of a reorder that re-resolves it on reconnect)
    // must drop the context, or a toggle moved elsewhere keeps driving the group it left.
    if (this.#groupContext !== null) {
      this.#groupContext = null;
      this.#standaloneSeeded = false;
      this.#pressedAssigned = false;
      this.removeAttribute('data-toggle-item');
    }
    this.disconnectHost();
  }

  public attributeChangedCallback(name: string, _old: string | null, value: string | null): void {
    if (name === 'pressed' && this.#groupContext === null) {
      this.#pressedSig.set(value !== null);
      this.#syncStandalone();
    } else if (name === 'value') {
      this.#setValue(value ?? '');
    } else if (name === 'disabled') {
      this.#ownDisabledSig.set(value !== null);
      if (this.#groupContext !== null) this.#groupContext.itemDisabledChanged();
      else this.#syncStandalone();
    }
  }

  [mirrorAuthored](): void {
    const input = this.#authoredInput();
    if (input === null) return;
    this.customStates.set('on', input.checked);
    this.customStates.set('disabled', input.matches(':disabled'));
  }

  #authoredInput(): HTMLInputElement | null {
    return this.querySelector<HTMLInputElement>(AUTHORED_INPUT);
  }

  /** Follow what the user, the form, a `<fieldset>` and the Back button do to the author's control. This
   * element is not form-associated, or a `<label>` around it would be its label and not the control's. */
  #watch(input: HTMLInputElement): void {
    const mirror = (): void => this[mirrorAuthored]();
    const listening = new AbortController();
    const options = { capture: true, signal: listening.signal };
    const root = this.getRootNode();
    // On the root: a radio is also unchecked by one outside this element, which fires nothing here.
    root.addEventListener('change', mirror, options);
    // The form resets its controls after the event.
    root.addEventListener('reset', () => setTimeout(mirror), options);
    // The browser puts back what was chosen before a reload without an event.
    this.ownerDocument.defaultView?.addEventListener('pageshow', mirror, options);
    const disabling = new MutationObserver(mirror);
    for (let node: Element | null | undefined = input; node;) {
      disabling.observe(node, { attributeFilter: ['disabled'] });
      node = node.parentElement?.closest('fieldset');
    }
    this.#unwatch = () => {
      listening.abort();
      disabling.disconnect();
    };
    mirror();
  }

  // A re-keyed part (a recycled node re-bound to another option): re-run the grouped sync effect
  // and let the Root move the roving tab stop. Standalone ignores `value`.
  #setValue(value: string): void {
    this.#valueSig.set(value);
    this.#groupContext?.itemDisabledChanged();
  }

  #receiveGroup(context: ToggleGroupContext): void {
    // A group that answers after this toggle connected standalone takes over its keys: the Root
    // handles Enter/Space, so the standalone handler would toggle a second time.
    this.removeEventListener('keydown', this.#onKeydown);
    this.#standalone = false;
    this.#groupContext = context;
    this.#ownDisabledSig.set(this.hasAttribute('disabled'));
    this.setAttribute('data-toggle-item', '');
    this.#unregister = context.registerItem({
      disabled: () => this.hasAttribute('disabled'),
      element: this,
      value: () => this.value,
    });
    if (this.#authoredInput() === null) {
      this.#disposeEffect = effect(() => this.#syncGrouped(context));
    }
  }

  #syncStandalone(): void {
    if (!this.#standalone) return;
    const pressed = this.#pressedSig.peek();
    const disabled = this.hasAttribute('disabled');
    this.setAttribute('aria-pressed', pressed ? 'true' : 'false');
    // `aria-disabled` alongside `:state(disabled)`; see `#syncGrouped` below for the rationale
    // (this dual-nature part's other sync path sets the same attribute).
    this.ariaDefaults.set('aria-disabled', disabled ? 'true' : 'false');
    // `:state(on)` + `:state(disabled)`, not `data-state="on"|"off"`/`data-disabled`. A
    // `CSSStateSet` is presence-only, so the valued pair collapses to the single name `on` (added
    // when pressed, deleted when not), and "off" is the base rule with no state selector at all.
    this.customStates.set('on', pressed);
    this.customStates.set('disabled', disabled);
    this.setAttribute('tabindex', disabled ? '-1' : '0');
  }

  #syncGrouped(context: ToggleGroupContext): void {
    const value = this.#valueSig(); // tracked: the part's own `value`
    const pressed = context.pressedValues().includes(value); // tracked: reactive membership
    const isTabStop = context.tabStopValue() === value;
    const groupDisabled = context.disabled();
    const disabled = groupDisabled || this.#ownDisabledSig();
    this.setAttribute('aria-pressed', pressed ? 'true' : 'false');
    // `aria-disabled` (own or group), not just `:state(disabled)`: axe-core and assistive technology
    // read the ARIA attribute to know an element is inactive, and neither can read a custom state.
    // Always set explicitly to "true"/"false" (never removed) so a re-enabled toggle has an
    // unambiguous state.
    this.ariaDefaults.set('aria-disabled', disabled ? 'true' : 'false');
    // See `#syncStandalone` above: the dual-nature part's two sync paths must expose the same
    // custom states, or the same element styles differently depending on how it was authored.
    this.customStates.set('on', pressed);
    this.customStates.set('disabled', disabled);
    // A disabled toggle drops out of the tab order and arrow navigation, as `sb-tabs` does; see
    // `accordion.ts`'s `AccordionTriggerElement.sync` for the tradeoff.
    this.setAttribute('tabindex', isTabStop && !disabled ? '0' : '-1');
  }

  readonly #onClick = (event: Event): void => {
    // A click in an editable control nested in this toggle belongs to that control.
    if (!isInsideEditableControl(event.target, this)) this.#activate();
  };

  // Standalone-only (see `connectedCallback`): Enter/Space, matching a native `<button>`'s built-in
  // keyboard activation, which this non-`<button>`-based custom element does not get for free. Keys
  // from an editable control nested in the toggle are that control's.
  readonly #onKeydown = (event: KeyboardEvent): void => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    if (isInsideEditableControl(event.target, this)) return;
    event.preventDefault();
    // A held key repeats `keydown`; one physical press activates once.
    if (event.repeat) return;
    this.#activate();
  };

  /** Press or unpress: through the Root when grouped, on the own `pressed` state when standalone. */
  #activate(): void {
    if (this.hasAttribute('disabled')) return;
    const context = this.#groupContext;
    if (context !== null) {
      if (context.disabled.peek()) return;
      context.toggle(this.value);
      this.focus();
      return;
    }
    this.#pressedSig.set(!this.#pressedSig.peek());
    this.#syncStandalone();
    reportChoice(this);
  }
}

/** StateBloom's default tag for the ToggleGroup root (the `sb-*` prefix, ADR-0006 §2). The `toggle`
 * part follows the same prefix (`sb-toggle`) and, per its dual nature, is equally valid registered
 * and used entirely on its own. */
export const TOGGLE_GROUP_DEFAULT_TAG = 'sb-toggle-group';

/**
 * Register the Toggle/ToggleGroup family under `<prefix>-toggle-group` and `<prefix>-toggle` (default
 * prefix `sb`). The compound analog of `defineRadioGroup`: a compound primitive registers a family
 * of tags, so it takes a prefix rather than a single tag string; unlike RadioGroup's `radio` part, the
 * `toggle` tag this registers is also a complete standalone control (see the module header's "Dual
 * nature" section). Guarded and idempotent via `defineElement`.
 */
export function defineToggleGroup(prefix: string = getTagPrefix()): void {
  defineElement(`${prefix}-toggle-group`, ToggleGroupElement);
  defineElement(`${prefix}-toggle`, ToggleElement);
}

// The default-prefix tags (see `accordion.ts`).
declare global {
  interface HTMLElementTagNameMap {
    'sb-toggle': ToggleElement;
    'sb-toggle-group': ToggleGroupElement;
  }
}
