// Headless compound Accordion, following ADR-0010's "native compound parts" convention with the
// same shape as `radio-group.ts`, `toggle-group.ts` and `overlays/select.ts`:
//
//   <sb-accordion collapsible @open-change=${onOpenChange}>
//     <sb-accordion-item value="a" open>
//       <sb-accordion-trigger>Section A</sb-accordion-trigger>
//       <sb-accordion-panel>Content A</sb-accordion-panel>
//     </sb-accordion-item>
//   </sb-accordion>
//
// Four parts. The Root (`AccordionElement`) owns all state and provides it through one
// `ContextProvider` over `ACCORDION_CONTEXT` (ADR-0010, design-system-authoring.md §5d). Each
// `AccordionItemElement` carries `value` and the `triggerId`/`panelId` pair: the ids the author set
// on its parts, else ones generated in its constructor. Trigger and panel share the
// `AccordionPartElement` base and find their item through the `data-accordion-item` marker
// (`closestAccordionItem`), never by tag.
//
// Pattern: WAI-ARIA APG "Accordion". Each trigger is `role="button"` with `aria-expanded` and
// `aria-controls`; each open panel is `role="region"` with `aria-labelledby`. The Root has no role. The
// consumer wraps each trigger in its own heading element; this module renders none.
//
// Keyboard: every trigger stays in the tab order (`tabindex="0"`, `-1` only while disabled); no
// roving tabindex. Arrows move focus only, handled on the Root; the trigger handles activation.
//   Enter / Space / click   toggle the item
//   ArrowDown / ArrowUp     focus the next / previous enabled trigger (wraps)
//   Home / End              focus the first / last enabled trigger
//
// Why not a literal <button> tag: a native `<button>` needs shadow DOM or a wrapper the consumer's
// styles cannot reach, so the trigger sets role and tabindex and wires Enter/Space itself.
//
// One item is open at a time by default, and `collapsible` lets it close to none;
// `multiple` tracks an independent open set. `value`/`values` parse as in ToggleGroup.
//
// Starting state: `open` on an item, as on `<details>`, so that `pre-upgrade.css` can tell the open panels
// from the closed ones and no panel is authored `hidden`. A `value` or a write on the Root, and any
// change by the user, wins over it; it is neither reflected nor watched.
//
// Find-in-page: a collapsed panel sets `hidden="until-found"`, and `beforematch` on it calls
// `context.reveal(value)`, which opens the item even while the accordion is disabled. Never write `this.hidden = !expanded`: the
// boolean setter cannot write `"until-found"`. While collapsed the panel keeps `display: block` and
// has its padding zeroed, or it stays painted or takes up space. An engine without `until-found`
// gets a plain `hidden` and `display: none` instead (`supportsHiddenUntilFound`).
//
// No animation; never animate a layout property (`pnpm run check:layout-animations`). Imports only sibling
// modules, ships no human text. Design decisions: packages/view/DESIGN.md, `accordion.ts`.
import { CompoundHostElement } from './compound-host-element.js';
import { reflectAttribute } from './reflect-attribute.js';
import { ContextConsumer, ContextProvider, createContext, type Context } from './context.js';
import { setDefaultDisplay } from './default-display.js';
import { defineElement, getTagPrefix } from './define-element.js';
import { inDocumentOrder, itemContaining, parseValueList, toggleInList } from './compound-items.js';
import { isInsideEditableControl } from './editable-control.js';
import { enabledNeighbor } from './enabled-neighbor.js';
import { hasCommandModifier } from './modifier-keys.js';
import {
  effect,
  readonly,
  signal,
  type Dispose,
  type ReadonlySignal,
  type Signal,
} from './signals.js';
import type { AttributesWithoutProperty, templateSurface } from './template-checks.js';

/** Detail of the `open-change` event of `<sb-accordion>`. */
export interface AccordionOpenChangeDetail {
  /** The values of the open items, in the order they were opened; at most one without `multiple`. */
  readonly values: readonly string[];
}

/** A registered trigger, as the Root sees it — its current value (read through its enclosing item), its
 * combined own+item disabled state, and the DOM node (for DOM-order sorting during arrow navigation).
 * Supplied by `AccordionTriggerElement` on registration. */
export interface AccordionTriggerHandle {
  readonly disabled: () => boolean;
  readonly element: HTMLElement;
  readonly value: () => string;
}

/**
 * The compound Accordion's shared state + callbacks, provided by the Root over
 * {@link ACCORDION_CONTEXT} and consumed by the `trigger`/`panel` parts (and, for its own
 * `:state(open)`, the `item` part). The reactive fields are {@link ReadonlySignal}s so a part re-syncs by
 * reading them inside its own `effect()`; the callbacks are stable, Root-bound methods a part invokes to
 * drive state (registration, toggling). This is the entire seam between the Root and its parts.
 */
export interface AccordionContext {
  /** Single mode only: whether the open item can be closed to an all-closed state. Plain (not a
   * signal) — mirrors `SelectContext.multiple`; a part re-reads it inside an effect that already reruns
   * for other reasons rather than tracking it directly. */
  readonly collapsible: boolean;
  /** Whether the whole accordion is disabled (the Root's own `disabled` attribute). A trigger combines
   * this with its own/its item's `disabled` attribute. */
  readonly disabled: ReadonlySignal<boolean>;
  /** The currently expanded value(s), in open order. Single mode holds 0 or 1 entries; multiple mode
   * holds any number. */
  readonly expandedValues: ReadonlySignal<readonly string[]>;
  /** Whether `value` is currently expanded (untracked point read — pair with `expandedValues` in an
   * effect for reactivity). */
  isExpanded(value: string): boolean;
  /** Whether several items can be open. Plain (not a signal) — same rationale as `collapsible`. */
  readonly multiple: boolean;
  /** Single mode without `collapsible`: the open item cannot be closed, so its trigger does nothing
   * and reports `aria-disabled="true"`. Always `false` in multiple mode and in a collapsible
   * accordion. */
  readonly openLocked: ReadonlySignal<boolean>;
  /** Register a trigger with the Root; returns an unregister to call on the trigger's disconnect. */
  registerTrigger(handle: AccordionTriggerHandle): () => void;
  /** Open the item of a collapsed panel that the browser is about to show for find-in-page or a
   * fragment. Unlike {@link toggle} it also acts while the accordion is disabled, because the browser
   * shows the panel in any case, and it never closes. Emits `open-change` when `value` was closed. */
  reveal(value: string): void;
  /** Open `value` because its item was written `open`. Does nothing once the Root has a `value` or the
   * user has changed what is open; without `multiple` the first such item wins. Emits nothing. */
  seed(value: string): void;
  /** Commit a toggle of `value` (single mode: open it, replacing any other open item, or — only when
   * `collapsible` — close it; multiple mode: flip its own membership). Emits `open-change`. A no-op when
   * `value` is already the sole open item in non-collapsible single mode. */
  toggle(value: string): void;
}

/** The context key the `trigger`/`panel`/`item` parts request. A `Symbol` gives it unique identity; the
 * phantom brand types the value both sides agree on (see `createContext`). */
export const ACCORDION_CONTEXT: Context<AccordionContext> = createContext<AccordionContext>(
  Symbol('sb-accordion-context')
);

/**
 * The Accordion Root. Owns state, provides {@link ACCORDION_CONTEXT}, and owns the keyboard (all
 * triggers stay in the normal tab order; ArrowDown/Up/Home/End move focus only, see the module
 * header). Renders nothing itself; its light-DOM children (the `item`/`trigger`/`panel` parts) are
 * the view.
 */
export class AccordionElement extends CompoundHostElement {
  // Reactive state. Every mutation comes from a user event or trigger registration, never from
  // inside an effect, so no `ReactiveCycleError` is possible.
  readonly #expandedSig: Signal<readonly string[]> = signal<readonly string[]>([]);
  readonly #disabledSig: Signal<boolean> = signal(false);
  readonly #openLockedSig: Signal<boolean> = signal(false);

  #multiple = false;
  #collapsible = false;
  // The array last parsed from the `value` attribute. While `#expandedSig` still holds this exact
  // reference the expanded set is attribute-derived (no toggle, setter or `values` write replaced it), so a
  // `multiple` change can re-parse the authored pair without clobbering user state.
  #attributeParsed: readonly string[] | null = null;
  /** The authored `value` attribute has been consumed (first connect). */
  #initialised = false;
  /** A `value`, a write or the user has said what is open, so no item's `open` does. */
  #explicit = false;
  readonly #triggers = new Set<AccordionTriggerHandle>();
  #contextProvider: ContextProvider<AccordionContext> | null = null;

  readonly #context: AccordionContext = {
    collapsible: false, // kept up to date by #setCollapsible
    disabled: readonly(this.#disabledSig),
    expandedValues: readonly(this.#expandedSig),
    isExpanded: (value) => this.#expandedSig.peek().includes(value),
    openLocked: readonly(this.#openLockedSig),
    registerTrigger: (handle) => this.#registerTrigger(handle),
    reveal: (value) => this.#open(value),
    seed: (value) => this.#seed(value),
    toggle: (value) => this.#toggle(value),
    multiple: false, // kept up to date by #setMultiple
  };

  public static get observedAttributes(): readonly string[] {
    return ['multiple', 'collapsible', 'value', 'disabled'];
  }

  /** Whether several items can be open at once, from the `multiple` boolean attribute or a write;
   * not reflected. */
  public get multiple(): boolean {
    return this.#multiple;
  }

  public set multiple(next: boolean) {
    this.#setMultiple(Boolean(next));
  }

  /** Whether the single open item can be closed to an all-closed state, from the `collapsible`
   * boolean attribute or a write; not reflected. Ignored with `multiple`. */
  public get collapsible(): boolean {
    return this.#collapsible;
  }

  public set collapsible(next: boolean) {
    this.#setCollapsible(Boolean(next));
  }

  /** Whether every item is disabled: mirrors the `disabled` boolean attribute. */
  public get disabled(): boolean {
    return this.hasAttribute('disabled');
  }

  public set disabled(next: boolean) {
    reflectAttribute(this, 'disabled', next);
  }

  /** Controlled open value without `multiple` (empty string ⇒ nothing open). With `multiple` use
   * {@link values}. */
  public get value(): string {
    return this.#expandedSig.peek()[0] ?? '';
  }

  public set value(next: string) {
    this.#explicit = true;
    this.#expandedSig.set(next === '' ? [] : [next]);
  }

  /** Controlled open set — the `multiple` analog of {@link value}. */
  public get values(): readonly string[] {
    return this.#expandedSig.peek();
  }

  public set values(next: readonly string[]) {
    this.#explicit = true;
    this.#expandedSig.set([...next]);
  }

  public connectedCallback(): void {
    this.upgradeProperties('multiple', 'collapsible', 'disabled');
    this.#syncOpenLocked();
    // The authored `value` is the initial state, read on the first connect only, so a re-insertion
    // keeps a panel the user collapsed (an empty set cannot tell that apart from "never touched").
    // A `value` attribute written later still lands via `attributeChangedCallback`.
    if (!this.#initialised) {
      this.#initialised = true;
      this.upgradeProperties('value', 'values');
      const attrValue = this.getAttribute('value');
      if (
        attrValue !== null &&
        attrValue !== '' &&
        (this.#expandedSig.peek().length === 0 ||
          this.#expandedSig.peek() === this.#attributeParsed)
      ) {
        this.#applyValueAttribute(attrValue);
      }
    }
    this.#disabledSig.set(this.hasAttribute('disabled'));
    this.setAttribute('data-accordion', '');
    // Provide the context before children connect: they dispatch `context-request` from their own
    // `connectedCallback`, which runs after this one in tree order (see context.ts's light-DOM
    // note).
    if (!this.#contextProvider) {
      this.#contextProvider = new ContextProvider<AccordionContext>(
        this,
        () => this,
        ACCORDION_CONTEXT,
        this.#context
      );
    }
    this.addEventListener('keydown', this.#onKeydown);
    this.connectHost();
  }

  public disconnectedCallback(): void {
    this.removeEventListener('keydown', this.#onKeydown);
    this.disconnectHost();
  }

  public attributeChangedCallback(name: string, _old: string | null, value: string | null): void {
    if (name === 'multiple') {
      this.#setMultiple(value !== null);
    } else if (name === 'collapsible') {
      this.#setCollapsible(value !== null);
    } else if (name === 'value') {
      this.#explicit = true;
      if (value === null || value === '') {
        this.#attributeParsed = null;
        this.#expandedSig.set([]);
      } else {
        this.#applyValueAttribute(value);
      }
    } else if (name === 'disabled') {
      this.#disabledSig.set(value !== null);
    }
  }

  // Neither setter is reflected (ADR-0041 §2), so the field is what the accordion goes by.
  #setMultiple(multiple: boolean): void {
    this.#multiple = multiple;
    (this.#context as { multiple: boolean }).multiple = multiple;
    this.#syncOpenLocked();
    // `value` may have been parsed while the mode was still the default: re-parse the authored
    // pair so attribute order never changes the result. Skipped once a user toggle/setter
    // replaced it.
    const attrValue = this.getAttribute('value');
    if (
      attrValue !== null &&
      attrValue !== '' &&
      this.#expandedSig.peek() === this.#attributeParsed
    ) {
      this.#applyValueAttribute(attrValue);
    }
  }

  #setCollapsible(collapsible: boolean): void {
    this.#collapsible = collapsible;
    (this.#context as { collapsible: boolean }).collapsible = collapsible;
    this.#syncOpenLocked();
  }

  #syncOpenLocked(): void {
    this.#openLockedSig.set(!this.#multiple && !this.#collapsible);
  }

  #applyValueAttribute(raw: string): void {
    const parsed = parseValueList(raw, this.#multiple);
    this.#attributeParsed = parsed;
    this.#expandedSig.set(parsed);
  }

  /** Registered triggers in DOM order. */
  #orderedTriggers(): AccordionTriggerHandle[] {
    return inDocumentOrder(this.#triggers);
  }

  #enabledTriggers(): AccordionTriggerHandle[] {
    return this.#orderedTriggers().filter((trigger) => !trigger.disabled());
  }

  /** The trigger that `node` is in; see {@link itemContaining}. */
  #triggerAt(node: EventTarget | null): AccordionTriggerHandle | undefined {
    return itemContaining(this.#triggers, node);
  }

  #registerTrigger(handle: AccordionTriggerHandle): () => void {
    this.#triggers.add(handle);
    return () => {
      this.#triggers.delete(handle);
    };
  }

  #toggle(value: string): void {
    if (this.#disabledSig.peek()) return;
    const current = this.#expandedSig.peek();
    if (!current.includes(value)) {
      this.#open(value);
      return;
    }
    // A single, non-collapsible accordion cannot close its open item.
    if (this.#openLockedSig.peek()) return;
    // Closes this item alone, also when a page opened several in a single accordion.
    this.#setOpen(toggleInList(current, value, true));
  }

  #open(value: string): void {
    const current = this.#expandedSig.peek();
    if (current.includes(value)) return;
    this.#setOpen(toggleInList(current, value, this.#multiple));
  }

  #seed(value: string): void {
    const current = this.#expandedSig.peek();
    if (this.#explicit || current.includes(value) || (!this.#multiple && current.length > 0))
      return;
    this.#expandedSig.set([...current, value]);
  }

  /** Every change that comes from the user. */
  #setOpen(values: readonly string[]): void {
    this.#explicit = true;
    this.#expandedSig.set(values);
    this.dispatchEvent(
      new CustomEvent<AccordionOpenChangeDetail>('open-change', {
        bubbles: true,
        composed: true,
        detail: { values },
      })
    );
  }

  /** Move DOM focus from `origin` to the next enabled trigger in `direction`, wrapping at the ends. Per
   * APG, this only moves focus; every trigger stays a Tab stop (see the module header's focus model). */
  #moveFocus(origin: AccordionTriggerHandle, direction: -1 | 1): void {
    enabledNeighbor(this.#orderedTriggers(), origin, direction)?.element.focus();
  }

  #focusEdge(edge: 'first' | 'last'): void {
    const items = this.#enabledTriggers();
    if (items.length === 0) return;
    const item = edge === 'first' ? items[0] : items.at(-1);
    item?.element.focus();
  }

  readonly #onKeydown = (event: KeyboardEvent): void => {
    if (this.hasAttribute('disabled') || hasCommandModifier(event)) return;
    // Only keys on one of this root's own triggers move focus; panel content and nested accordions
    // keep their own keys.
    const origin = this.#triggerAt(event.target);
    if (origin === undefined) return;
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        this.#moveFocus(origin, 1);
        break;
      case 'ArrowUp':
        event.preventDefault();
        this.#moveFocus(origin, -1);
        break;
      case 'Home':
        event.preventDefault();
        this.#focusEdge('first');
        break;
      case 'End':
        event.preventDefault();
        this.#focusEdge('last');
        break;
      default:
        break;
    }
  };
}

/**
 * A part base for the `trigger`/`panel` parts: a {@link CompoundHostElement} that grabs {@link
 * ACCORDION_CONTEXT} once on connect and, when a Root answered, runs a subclass `sync(context)` inside
 * an `effect()` so it re-syncs whenever the signals it reads change. Registration + one-time wiring go
 * in `onContext(context)`. Same shape as `overlays/select.ts`'s `SelectPartElement`. Not used by
 * `AccordionItemElement`, whose id generation must run even with no Root ancestor (see the module
 * header).
 */
abstract class AccordionPartElement extends CompoundHostElement {
  #partContext: AccordionContext | null = null;
  #disposeEffect: Dispose | undefined = undefined;
  #cleanup: (() => void) | undefined = undefined;

  constructor() {
    super();
    // One-shot read (subscribe:false): the provided handle is stable, so a subscription would never
    // re-fire. The callback runs synchronously during `connectHost()` below (inside this element's own
    // `connectedCallback`), or from a microtask once a Root defined later starts providing (see
    // context.ts). Neither is inside an effect, so it is safe to mutate Root state there.
    new ContextConsumer<AccordionContext>(
      this,
      () => this,
      ACCORDION_CONTEXT,
      (value) => this.#receive(value),
      { subscribe: false }
    );
  }

  public connectedCallback(): void {
    this.connectHost();
  }

  public disconnectedCallback(): void {
    this.#disposeEffect?.();
    this.#disposeEffect = undefined;
    this.#cleanup?.();
    this.#cleanup = undefined;
    this.disconnectHost();
  }

  #receive(value: AccordionContext): void {
    this.#partContext = value;
    this.#cleanup = this.onContext(value) ?? undefined;
    this.#disposeEffect = effect(() => this.sync(value));
  }

  /** The consumed context, or `null` when this part has no Accordion Root ancestor. */
  protected get context(): AccordionContext | null {
    return this.#partContext;
  }

  /** One-time wiring when the context resolves (registration, static aria). Return an optional cleanup
   * run on disconnect (e.g. an unregister). */
  protected onContext(_context: AccordionContext): (() => void) | void {}

  /** Re-run inside an effect on every relevant signal change — set this part's reactive DOM state.
   * */
  protected abstract sync(context: AccordionContext): void;
}

let accordionItemSeq = 0;

/** An id this module generated. A clone, or a part moved to another item, carries such an id; it is
 * replaced, and any other id is the author's and is kept. */
const GENERATED_ID = /^sb-accordion-item-\d+-(?:panel|trigger)$/;

/** The id of one part of an item: the one in use, the one generated for a part without its own, and
 * the part that claimed it last. */
interface PartId {
  readonly current: Signal<string>;
  readonly generated: string;
  owner: HTMLElement | null;
}

const itemPartIds = new WeakMap<
  AccordionItemElement,
  { readonly panel: PartId; readonly trigger: PartId }
>();

/** Give `part` its generated id unless the author set one, and make its id the item's. Returns the
 * undo for when the part leaves the item. */
function claimPartId(
  item: AccordionItemElement,
  kind: 'panel' | 'trigger',
  part: HTMLElement
): () => void {
  const id = itemPartIds.get(item)![kind];
  if (part.id === '' || GENERATED_ID.test(part.id)) part.id = id.generated;
  id.owner = part;
  id.current.set(part.id);
  return () => {
    // A replacement may have claimed the id before this part left.
    if (id.owner !== part) return;
    id.owner = null;
    id.current.set(id.generated);
  };
}

/**
 * Groups a `trigger` + `panel` pair and carries the `value` both act on. Generates a stable id pair
 * (`triggerId`/`panelId`) once, in the constructor; see the module header's "Four parts" section
 * for why this runs regardless of any Root ancestor rather than going through the context protocol.
 * When a Root ancestor is present it also sets its own `:state(open)`, for consumer styling only
 * (the trigger/panel carry the canonical state).
 */
export class AccordionItemElement extends CompoundHostElement {
  // `open` has no property of its name: `defaultOpen` is it.
  declare readonly [templateSurface]?: AttributesWithoutProperty<{ readonly open: boolean }>;
  readonly #triggerIdSig: Signal<string>;
  readonly #panelIdSig: Signal<string>;
  #disposeEffect: Dispose | undefined = undefined;
  // The item's own `disabled` attribute as a signal: the `disabled` getter below reads it, so a
  // trigger's sync effect that reads `item.disabled` re-runs when the attribute flips.
  readonly #disabledSig: Signal<boolean> = signal(false);
  // The item's own `value` attribute as a signal: trigger/panel/item effects read it through
  // the `value` getter below.
  readonly #valueSig: Signal<string> = signal('');

  constructor() {
    super();
    const seq = (accordionItemSeq += 1);
    const triggerId = `sb-accordion-item-${seq}-trigger`;
    const panelId = `sb-accordion-item-${seq}-panel`;
    this.#triggerIdSig = signal(triggerId);
    this.#panelIdSig = signal(panelId);
    itemPartIds.set(this, {
      panel: { current: this.#panelIdSig, generated: panelId, owner: null },
      trigger: { current: this.#triggerIdSig, generated: triggerId, owner: null },
    });
    // One-shot: this item's `open` and its own `:state(open)`. Registration + keyboard live on the
    // `trigger` part, not here.
    new ContextConsumer<AccordionContext>(
      this,
      () => this,
      ACCORDION_CONTEXT,
      (context) => this.#receive(context),
      { subscribe: false }
    );
  }

  public static get observedAttributes(): readonly string[] {
    // `open` is listed for the manifest and the typed templates; it is read when the item joins, so a
    // later write changes nothing that is shown.
    return ['disabled', 'value', 'open'];
  }

  /** The value this item represents, read by the `trigger`/`panel` parts via
   * `closestAccordionItem`. Backed by a signal so the parts' sync effects that read it re-run when
   * a recycled item is re-keyed. From the `value` attribute or a write; not reflected. */
  public get value(): string {
    return this.#valueSig();
  }

  public set value(next: string) {
    this.#valueSig.set(String(next ?? ''));
  }

  /** Whether this whole item (trigger + panel) is disabled. Combined with the trigger's own `disabled`
   * attribute by `AccordionTriggerElement`. */
  public get disabled(): boolean {
    return this.#disabledSig();
  }

  public set disabled(next: boolean) {
    reflectAttribute(this, 'disabled', next);
  }

  /** Whether the item starts open: mirrors the `open` attribute, as `defaultChecked` mirrors `checked`.
   * Not the current state, which `:state(open)` and the Root's `values` give. */
  public get defaultOpen(): boolean {
    return this.hasAttribute('open');
  }

  public set defaultOpen(next: boolean) {
    reflectAttribute(this, 'open', next);
  }

  /** The `trigger` part's DOM `id`, the `panel`'s `aria-labelledby` target: the author's, else a
   * generated one. */
  public get triggerId(): string {
    return this.#triggerIdSig();
  }

  /** The `panel` part's DOM `id`, the `trigger`'s `aria-controls` target: the author's, else a
   * generated one. */
  public get panelId(): string {
    return this.#panelIdSig();
  }

  public connectedCallback(): void {
    this.setAttribute('data-accordion-item', '');
    this.upgradeProperties('value', 'disabled', 'defaultOpen');
    this.#disabledSig.set(this.hasAttribute('disabled'));
    this.connectHost();
    // A part whose tag was defined before this item's joined without it; it re-resolves now.
    for (const part of this.querySelectorAll('[data-accordion-trigger], [data-accordion-panel]')) {
      itemUpgradeListeners.get(part)?.();
    }
  }

  public attributeChangedCallback(name: string, _old: string | null, value: string | null): void {
    if (name === 'disabled') this.#disabledSig.set(value !== null);
    else if (name === 'value') this.#valueSig.set(value ?? '');
  }

  public disconnectedCallback(): void {
    this.#disposeEffect?.();
    this.#disposeEffect = undefined;
    this.disconnectHost();
  }

  #receive(context: AccordionContext): void {
    if (this.hasAttribute('open')) context.seed(this.value);
    this.#disposeEffect = effect(() => {
      const expanded = context.expandedValues().includes(this.value);
      // Presence-only `:state(open)`: a closed item does not carry it, and "closed" styling is the
      // base rule.
      this.customStates.set('open', expanded);
    });
  }
}

/** Re-resolve callbacks of the parts that have joined a Root, by part element. An item whose tag
 * is defined after its parts' calls the ones below it from its first `connectedCallback`, because a
 * part resolves its item once, when its context arrives, and then no marker exists yet. */
const itemUpgradeListeners = new WeakMap<Element, () => void>();

/** The `AccordionItemElement` ancestor of `el`, or `null` when there is none. Walks `parentElement`
 * and duck-types on the `data-accordion-item` marker `AccordionItemElement` sets on itself in
 * `connectedCallback`, rather than `closest` (which needs a tag name or selector) or `instanceof`
 * (this repo's `@nkzw/no-instanceof` convention). It works under any tag prefix: a parent connects
 * before its children, so an item carries the marker by the time any child part's
 * `connectedCallback` runs. Parsed markup can carry the marker on an item whose tag is not defined
 * yet; that is no item until it upgrades (`itemUpgradeListeners`). */
function closestAccordionItem(el: HTMLElement): AccordionItemElement | null {
  let node: HTMLElement | null = el.parentElement;
  while (node !== null) {
    if (node.hasAttribute('data-accordion-item')) {
      const item = node as AccordionItemElement;
      return itemPartIds.has(item) ? item : null;
    }
    node = node.parentElement;
  }
  return null;
}

/**
 * A single trigger. `role="button"` (see the module header's "Why not a literal <button> tag") +
 * `aria-expanded` + `aria-controls`, registers with the Root, and exposes the `:state(open)` +
 * `:state(disabled)` custom states. Click and Enter/Space (handled here on the trigger; the Root
 * owns only ArrowDown/Up/Home/End) toggle the enclosing item.
 */
export class AccordionTriggerElement extends AccordionPartElement {
  // The enclosing item, as a signal: it can arrive after this trigger joined (see
  // `itemUpgradeListeners`), and `sync` must re-run when it does.
  readonly #itemSig: Signal<AccordionItemElement | null> = signal<AccordionItemElement | null>(
    null
  );
  #releaseId: (() => void) | undefined = undefined;
  // The trigger's own `disabled` attribute as a signal, so `sync` re-runs when it flips.
  readonly #ownDisabledSig: Signal<boolean> = signal(false);

  public static get observedAttributes(): readonly string[] {
    return ['disabled'];
  }

  /** Whether this trigger is disabled: mirrors its own `disabled` boolean attribute. An item or a
   * Root that is disabled disables it without setting this. */
  public get disabled(): boolean {
    return this.hasAttribute('disabled');
  }

  public set disabled(next: boolean) {
    reflectAttribute(this, 'disabled', next);
  }

  public override connectedCallback(): void {
    this.upgradeProperties('disabled');
    super.connectedCallback();
  }

  public attributeChangedCallback(name: string, _old: string | null, value: string | null): void {
    if (name === 'disabled') this.#ownDisabledSig.set(value !== null);
  }

  protected override onContext(context: AccordionContext): () => void {
    this.#bindItem();
    this.#ownDisabledSig.set(this.hasAttribute('disabled'));
    this.ariaDefaults.set('role', 'button');
    this.setAttribute('data-accordion-trigger', '');
    itemUpgradeListeners.set(this, () => this.#bindItem());
    if (!this.hasAttribute('tabindex')) this.setAttribute('tabindex', '0');
    this.addEventListener('click', this.#onClick);
    this.addEventListener('keydown', this.#onKeydown);
    const unregister = context.registerTrigger({
      disabled: () => this.#ownDisabled(),
      element: this,
      value: () => this.#itemSig()?.value ?? '',
    });
    return () => {
      itemUpgradeListeners.delete(this);
      this.removeEventListener('click', this.#onClick);
      this.removeEventListener('keydown', this.#onKeydown);
      unregister();
      this.#releaseId?.();
      this.#releaseId = undefined;
    };
  }

  #bindItem(): void {
    const item = closestAccordionItem(this);
    this.#releaseId?.();
    this.#releaseId = item ? claimPartId(item, 'trigger', this) : undefined;
    this.#itemSig.set(item);
  }

  protected override sync(context: AccordionContext): void {
    const expandedValues = context.expandedValues();
    const item = this.#itemSig();
    // The panel connects after the trigger and may bring its own id.
    if (item) this.setAttribute('aria-controls', item.panelId);
    const value = item?.value ?? '';
    const expanded = expandedValues.includes(value);
    const groupDisabled = context.disabled();
    const disabled = groupDisabled || this.#ownDisabled();
    this.ariaDefaults.set('aria-expanded', expanded ? 'true' : 'false');
    // `aria-disabled` is true when the root, the `<*-accordion-item disabled>` or the trigger
    // itself is disabled. `:state(disabled)` alone is not enough: axe-core and assistive technology
    // read the ARIA attribute and cannot read a custom state (`internals` is private). It is always
    // set to "true"/"false" (never removed) so a re-enabled trigger has an unambiguous state.
    // The open trigger of a non-collapsible single accordion also reports `aria-disabled="true"`, as
    // the APG Accordion pattern says: activating it does nothing. It stays a Tab stop and the
    // `:state(disabled)` hook stays off, because the trigger is not disabled, only unable to close.
    const locked = expanded && context.openLocked();
    this.ariaDefaults.set('aria-disabled', disabled || locked ? 'true' : 'false');
    // State lives in `:state(open)`/`:state(disabled)`, not data attributes: see `custom-states.ts`
    // for why an element's own state must not live in a forgeable attribute.
    this.customStates.set('open', expanded);
    this.customStates.set('disabled', disabled);
    // Per APG, every trigger stays a Tab stop (not roving); tabindex drops to -1 only while
    // disabled, never as a function of open/focus state.
    //
    // A disabled trigger leaves the tab order (`tabindex="-1"`) and arrow navigation
    // (`#enabledTriggers()`) instead of following APG's alternative of `aria-disabled` while
    // staying in the tab order. RadioGroup, ToggleGroup and `sb-tabs` make the same choice (see
    // `packages/ui/src/tabs.ts`'s header), so the whole family agrees.
    this.setAttribute('tabindex', disabled ? '-1' : '0');
  }

  #ownDisabled(): boolean {
    return this.#ownDisabledSig() || (this.#itemSig()?.disabled ?? false);
  }

  readonly #onClick = (event: Event): void => {
    if (isInsideEditableControl(event.target, this)) return;
    this.#toggle();
  };

  #toggle(): void {
    const context = this.context;
    if (!context || context.disabled.peek() || this.#ownDisabled()) return;
    context.toggle(this.#itemSig.peek()?.value ?? '');
  }

  // Enter/Space, matching a native `<button>`'s keyboard activation, which this custom element does
  // not get from the browser (see the module header).
  readonly #onKeydown = (event: KeyboardEvent): void => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    if (isInsideEditableControl(event.target, this)) return;
    event.preventDefault();
    // A held key repeats `keydown`; one physical press activates once, as on a native button and on
    // `sb-checkbox`.
    if (event.repeat) return;
    this.#toggle();
  };
}

/** Whether the engine hides `hidden="until-found"` content through `content-visibility` and reveals
 * it with `beforematch`; `onbeforematch` shipped with the value in every engine. Without it, any
 * `hidden` value means the UA's `display: none`, which an inline `display` overrides. */
function supportsHiddenUntilFound(): boolean {
  return 'onbeforematch' in HTMLElement.prototype;
}

/** The inline styles a collapsed panel replaces. The longhands come first: a shorthand reads as empty
 * when only some of them are set, and they read as empty when it holds a `var()`. */
const COLLAPSED_STYLES = [
  'padding-top',
  'padding-right',
  'padding-bottom',
  'padding-left',
  'padding',
  'display',
] as const;

/**
 * A single panel. `role="region"` + `aria-labelledby` while open, `hidden` when closed, and the
 * `:state(open)` custom state. No animation; reduced-motion reasoning: packages/view/DESIGN.md.
 *
 * Structural display default: an open panel whose `style` has no `display` gives itself `block`. A
 * custom element defaults to `display: inline`, under which horizontal padding does not indent wrapped
 * lines, so the second line of a long panel would touch the container's left edge. This is the one
 * piece of layout the otherwise headless accordion ships, because it is a correctness default
 * (padding that only applies to the first line would trip up every consumer). It is set inline, so a
 * consumer needing a different display writes an inline style or `!important`.
 *
 * A closed panel is always `display: block`, which lets the UA's `content-visibility: hidden` (applied
 * by `hidden="until-found"`) take effect: `content-visibility` computes to a no-op on a non-atomic
 * `inline` box, so the collapsed panel's content would stay painted. In an engine without
 * `until-found` a closed panel is `display: none`.
 * See packages/view/DESIGN.md, `accordion.ts`.
 */
export class AccordionPanelElement extends AccordionPartElement {
  // As in the trigger: the item can arrive after this panel joined.
  readonly #itemSig: Signal<AccordionItemElement | null> = signal<AccordionItemElement | null>(
    null
  );
  #releaseId: (() => void) | undefined = undefined;
  /** The inline `padding` and `display` are those of a collapsed panel. The author's are then in the
   * `data-accordion-panel` attribute, where a copy of the markup finds them too. */
  #collapsed = false;

  protected override onContext(): () => void {
    this.#bindItem();
    // Both attributes: a copy of a panel that was collapsed here, not one the author hid.
    this.#collapsed = this.matches('[data-accordion-panel][hidden]');
    this.toggleAttribute('data-accordion-panel', true);
    itemUpgradeListeners.set(this, () => this.#bindItem());
    // `beforematch` fires just before the UA reveals a `hidden="until-found"` element for
    // find-in-page (see the module header's find-in-page section). It bubbles, so the one of a hidden
    // element inside an open panel, such as a nested accordion's panel, arrives here too.
    this.addEventListener('beforematch', this.#onBeforeMatch);
    return () => {
      itemUpgradeListeners.delete(this);
      this.removeEventListener('beforematch', this.#onBeforeMatch);
      this.#releaseId?.();
      this.#releaseId = undefined;
    };
  }

  #bindItem(): void {
    const item = closestAccordionItem(this);
    this.#releaseId?.();
    this.#releaseId = item ? claimPartId(item, 'panel', this) : undefined;
    this.#itemSig.set(item);
  }

  protected override sync(context: AccordionContext): void {
    const item = this.#itemSig();
    const value = item?.value ?? '';
    const expanded = context.expandedValues().includes(value);
    // The browser keeps the box of a `hidden="until-found"` element in the accessibility tree, so a
    // collapsed panel with a role or a name would be an empty landmark.
    this.ariaDefaults.set('role', expanded ? 'region' : null);
    if (item && expanded) this.setAttribute('aria-labelledby', item.triggerId);
    else if (item) this.removeAttribute('aria-labelledby');
    // `hidden="until-found"` (not plain `hidden`) while collapsed hides the content from view and from
    // assistive technology while leaving it reachable to the browser's find-in-page search (rationale
    // and engine support: packages/view/DESIGN.md, `accordion.ts`).
    const untilFound = supportsHiddenUntilFound();
    // The fallback writes `none` inline instead of leaving `display` to the UA's `[hidden]` rule,
    // which any `display` in the consumer's own CSS would override.
    const collapsedDisplay = untilFound ? 'block' : 'none';
    if (expanded) {
      this.removeAttribute('hidden');
      this.#restoreStyle(collapsedDisplay);
      setDefaultDisplay(this, 'block');
    } else {
      this.setAttribute('hidden', untilFound ? 'until-found' : '');
      this.#collapseStyle(collapsedDisplay);
    }
    // `hidden` + the `display` default are the functional channel; `:state(open)` is the styling
    // hook, and neither animates (see the header).
    this.customStates.set('open', expanded);
  }

  /** `content-visibility: hidden`'s size containment zeroes the panel's auto-sized content height but
   * not a consumer's own padding, which would still render as blank space below the collapsed panel
   * and push every later item down. Zeroed here, a collapsed panel has no height, as with
   * `display: none`. See packages/view/DESIGN.md, `accordion.ts`. */
  #collapseStyle(display: string): void {
    const { style } = this;
    if (this.#collapsed && style.padding === '0px' && style.display === display) return;
    // Collapsed, but the author wrote a style since: save that one.
    this.#restoreStyle(display);
    this.#collapsed = true;
    let authored = '';
    for (const name of COLLAPSED_STYLES) {
      const value = style.getPropertyValue(name);
      // `block` is what an open panel gets anyway.
      if (value === '' || value === 'block') continue;
      authored += `${name}:${value}${style.getPropertyPriority(name) && '!important'};`;
    }
    this.dataset.accordionPanel = authored;
    style.padding = '0';
    style.display = display;
  }

  #restoreStyle(display: string): void {
    if (!this.#collapsed) return;
    this.#collapsed = false;
    const { style } = this;
    const authored = document.createElement('div').style;
    authored.cssText = this.dataset.accordionPanel ?? '';
    this.dataset.accordionPanel = '';
    // What the panel did not write came while it was collapsed, and is newer than what was saved.
    const written = COLLAPSED_STYLES.filter(
      (name) => style.getPropertyValue(name) === (name === 'display' ? display : '0px')
    );
    for (const name of written) style.removeProperty(name);
    for (const name of written) {
      const value = authored.getPropertyValue(name);
      if (value !== '') style.setProperty(name, value, authored.getPropertyPriority(name));
    }
  }

  readonly #onBeforeMatch = (event: Event): void => {
    if (event.target === this) this.context?.reveal(this.#itemSig.peek()?.value ?? '');
  };
}

/** StateBloom's default tag for the Accordion root (the `sb-*` prefix, ADR-0006 §2). The `item`/
 * `trigger`/`panel` parts follow the same prefix (`sb-accordion-item`, …). */
export const ACCORDION_DEFAULT_TAG = 'sb-accordion';

/**
 * Register the Accordion family under `<prefix>-accordion`, `<prefix>-accordion-item`,
 * `<prefix>-accordion-trigger`, `<prefix>-accordion-panel` (default prefix `sb`). The compound
 * counterpart of `defineSelect`/`defineRadioGroup`/`defineToggleGroup`: a compound primitive
 * registers a family of tags, so it takes a prefix rather than a single tag string. Guarded and
 * idempotent via
 * `defineElement`.
 */
export function defineAccordion(prefix: string = getTagPrefix()): void {
  defineElement(`${prefix}-accordion`, AccordionElement);
  defineElement(`${prefix}-accordion-item`, AccordionItemElement);
  defineElement(`${prefix}-accordion-trigger`, AccordionTriggerElement);
  defineElement(`${prefix}-accordion-panel`, AccordionPanelElement);
}

// The default-prefix tags, so `document.createElement('sb-accordion')` and
// `querySelector` return the element type. A host registering under another prefix declares its own.
declare global {
  interface HTMLElementEventMap {
    'open-change': CustomEvent<AccordionOpenChangeDetail>;
  }
  interface HTMLElementTagNameMap {
    'sb-accordion': AccordionElement;
    'sb-accordion-item': AccordionItemElement;
    'sb-accordion-panel': AccordionPanelElement;
    'sb-accordion-trigger': AccordionTriggerElement;
  }
}
