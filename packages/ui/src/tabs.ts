// Tabs primitive: the tab strip of the WAI-ARIA APG "Tabs" pattern as a custom element (`sb-tabs`)
// that holds the roving `tabindex` state. Design reasoning: packages/ui/DESIGN.md, "tabs.ts".
//
// Pattern: WAI-ARIA APG "Tabs" (https://www.w3.org/WAI/ARIA/apg/patterns/tabs/), automatic
// activation (selection follows arrow movement).
//
// Keyboard:
//   ArrowRight / ArrowLeft   next / previous tab, horizontal (the default); ArrowUp/ArrowDown fall
//                            through untouched
//   ArrowDown / ArrowUp      next / previous tab, vertical; ArrowLeft/ArrowRight fall through
//   Home / End               first / last *enabled* tab
//   Enter / Space            (re-)select the focused tab; handled explicitly because a synthetic
//                            `KeyboardEvent` in a test does not trigger the native button click
// Next/previous wrap past either end and skip disabled tabs.
//
// ── Panel content model ───────────────────────────────────────────────────────────────────────────
// `sb-tabs` renders only the `role="tablist"` and its `role="tab"` buttons. It never renders, looks
// up or toggles a panel: a tab's `ariaControls` is a plain value pointing at a panel the consumer
// renders as a sibling of `<sb-tabs>`.
//
// Rules:
//   - Disabled tabs carry native `disabled` and stay `tabindex="-1"`.
//   - Selecting a tab moves DOM focus to it.
//   - `data-selected` mirrors `aria-selected`; `data-disabled` mirrors disabled (ADR-0008).
//   - No built-in appearance: `rootClass` and `tabClass` default to none, and the tab buttons only
//     take off what the browser draws on a `<button>`, as a CSS reset does (#657). Style the active
//     tab with `data-[selected]:…` in `tabClass`.
import {
  declaredElement,
  declareElement,
  elementFactory,
  type ElementOptions,
  type FactoryOptions,
} from '@statebloom/view/element';
import {
  cx,
  defineElement,
  eventType,
  html,
  ifDefined,
  keyedRepeat,
  nothing,
  resolveTextDirection,
  tag as resolveTag,
  type TemplateResult,
} from '@statebloom/view';
import { stylesheetCheck } from './stylesheet-check-gate.js';
import { hasCommandModifier } from './modifier-keys.js';
// What a CSS reset takes off a `<button>`, so the tabs are the same with and without one, and the
// smallest target. Like every `sb:` class they have no specificity: every class of the page wins, in
// any order.
const tabReset =
  'sb:m-0 sb:border-0 sb:bg-transparent sb:p-0 sb:[font:inherit] sb:min-h-[var(--sb-target-min,24px)]';

/** One tab and its panel in `<sb-tabs>`. */
export interface TabSpec {
  /** Mirrors `aria-controls` on the rendered tab button: the id of whatever panel element the
   * consumer independently renders/places for this tab. `sb-tabs` never resolves or touches this
   * element; it only reflects the value onto the tab button (see the file header's panel content
   * model note). */
  readonly ariaControls?: string;
  /** Escape-hatch extra classes appended after `tabClass`, for a single tab that needs
   * something the rest do not (rare). */
  readonly class?: string;
  /** The tab button's content: a plain label, or an icon + label `TemplateResult` (e.g. built with
   * `icon()`). */
  readonly content: TemplateResult | string;
  readonly disabled?: boolean;
  /** Element id applied to the rendered tab button. Lets an external panel's `aria-labelledby` target
   * it. Auto-generated (`${instance-id}-tab-${value}`) when omitted. */
  readonly id?: string;
  readonly testId?: string; // parse-once-exempt: a test id (data-testid)
  /** The `value` of `<sb-tabs>` while this tab is selected. Must be unique within `tabs`. */
  readonly value: string;
}

/** Detail of the `tab-change` event of `<sb-tabs>`. */
export interface TabsTabChangeDetail {
  /** The `value` of the tab the user selected. */
  readonly value: string;
}

/** What `<sb-tabs>` and `tabs()` take. */
export const tabsDeclaration = /* @__PURE__ */ declareElement({
  control: { rendered: '[role="tab"][tabindex="0"]' },
  display: 'sb:contents',
  events: {
    /** The user selected another tab. */
    'tab-change': eventType<TabsTabChangeDetail>(),
  },
  formValue: 'value',
  names: '[role="tablist"], [role="tab"]',
  props: {
    /** The selected tab's `value`. The attribute sets the default, as on `<input>`; a choice of the
     * user or a write of the property replaces it. */
    value: { default: '', type: 'string', defaultProperty: 'defaultValue' },
    /** Accessible name of the tablist, when there is no visible heading for `labelledby`. */
    label: { type: 'string' },
    /** Ids of the visible heading that names the tablist. */
    labelledby: { type: 'string' },
    /**
     * Which arrow keys navigate the tablist: `ArrowLeft`/`ArrowRight` when `horizontal`,
     * `ArrowUp`/`ArrowDown` when `vertical`. The other pair keeps the browser's own action, such as
     * page scroll. In a right-to-left document the horizontal pair inverts.
     */
    orientation: { type: ['horizontal', 'vertical'], default: 'horizontal' },
    /** Classes for every tab button. Style the selected one with `data-[selected]:…` and a disabled
     * one with `data-[disabled]:…` (ADR-0008). */
    tabClass: { type: 'string' },
  },
  properties: {
    tabs: undefined as readonly TabSpec[] | undefined,
  },
  required: ['tabs'],
  rootClass: true,
});

/** The options of `tabs()`: see {@link tabsDeclaration}. */
export type TabsOrientation = ElementOptions<typeof tabsDeclaration>['orientation'];

// Shared enabled-tab search, bounded by `tabs.length` steps so an all-disabled list returns `null`
// instead of looping forever (a naive `while (tabs[i].disabled) i = (i + 1) % n` loop never
// terminates on that input). Wraps past either end, landing back on the starting tab itself when it
// is the only enabled one (a legitimate no-op re-selection).
function nextEnabledIndex(
  tabs: readonly TabSpec[],
  from: number,
  direction: 1 | -1
): number | null {
  const length = tabs.length;
  if (length === 0) return null;
  for (let step = 1; step <= length; step += 1) {
    const index = (((from + direction * step) % length) + length) % length;
    const tab = tabs[index];
    if (tab && !tab.disabled) return index;
  }
  return null;
}

/** First enabled tab's index, or `null` if every tab is disabled. */
function firstEnabledIndex(tabs: readonly TabSpec[]): number | null {
  for (let index = 0; index < tabs.length; index += 1) {
    if (!tabs[index]?.disabled) return index;
  }
  return null;
}

/** Last enabled tab's index, or `null` if every tab is disabled. */
function lastEnabledIndex(tabs: readonly TabSpec[]): number | null {
  for (let index = tabs.length - 1; index >= 0; index -= 1) {
    if (!tabs[index]?.disabled) return index;
  }
  return null;
}

let tabsSeq = 0;

/**
 * The tab strip custom element (`<sb-tabs>`): a `role="tablist"` of `role="tab"` buttons with a
 * roving `tabindex`. A tab is selected by a click or with the arrow, Home, End, Enter and Space
 * keys, which fires `tab-change`. It renders no panels; each tab's `ariaControls` points at
 * a panel the page renders itself.
 */
export class TabsElement extends /* @__PURE__ */ declaredElement(tabsDeclaration) {
  readonly #baseId = `sb-tabs-${(tabsSeq += 1)}`;

  #select(value: string): void {
    if (value === this.value) return;
    this.value = value;
    this.emit('tab-change', { value });
  }

  // Automatic activation, wrapping: computes the next tab from the order of `tabs` (not by reading
  // the DOM), so behavior is deterministic regardless of whether a prior selection's re-render has
  // completed; each tab's handler is anchored to its own index.
  #onKeydown = (event: KeyboardEvent, index: number): void => {
    if (hasCommandModifier(event)) return;
    const tabs = this.tabs ?? [];
    if (tabs.length === 0) return;
    // This is the one place orientation maps to key names (StateBloom RTL posture). Horizontal
    // inverts under `dir=rtl`: `ArrowLeft` becomes "next" because in an RTL tablist the next tab is
    // the visually-left one, per the WAI-ARIA APG Tabs pattern. Vertical is never inverted:
    // `direction` is an inline-axis property, and ArrowDown/ArrowUp run along the block axis, which
    // `dir` does not mirror. Inverting the vertical pair would be a bug, and `tabs.rtl.test.ts`
    // asserts it does not happen.
    //
    // Direction is resolved per keystroke from the element (`resolveTextDirection`, which reads
    // computed style first; see that module's header for why an ancestor walk is only a fallback),
    // not cached, so a runtime `dir` flip or a `dir="ltr"` island inside an RTL
    // document both behave correctly.
    const orientation: TabsOrientation = this.orientation;
    const inverted = orientation === 'horizontal' && resolveTextDirection(this) === 'rtl';
    const nextKey =
      orientation === 'vertical' ? 'ArrowDown' : inverted ? 'ArrowLeft' : 'ArrowRight';
    const prevKey = orientation === 'vertical' ? 'ArrowUp' : inverted ? 'ArrowRight' : 'ArrowLeft';

    let nextIndex: number | null;
    switch (event.key) {
      case nextKey:
        nextIndex = nextEnabledIndex(tabs, index, 1);
        break;
      case prevKey:
        nextIndex = nextEnabledIndex(tabs, index, -1);
        break;
      case 'Home':
        nextIndex = firstEnabledIndex(tabs);
        break;
      case 'End':
        nextIndex = lastEnabledIndex(tabs);
        break;
      case 'Enter':
      case ' ':
        nextIndex = tabs[index]?.disabled ? null : index;
        break;
      default:
        // An arrow key belonging to the other orientation (or any other unhandled key) is left
        // alone: no preventDefault, so the browser's own default action still runs.
        return;
    }
    event.preventDefault();
    if (nextIndex === null) return;
    const next = tabs[nextIndex];
    if (!next) return;
    this.#select(next.value);
    this.#focusTab(next.value);
  };

  // Every tab button is always present in the DOM regardless of selection (only `aria-selected`/
  // `tabindex` differ), so the target button exists synchronously and focus can move right after
  // firing the selection change, without waiting for a re-render.
  #focusTab(value: string): void {
    this.querySelector<HTMLButtonElement>(`[data-tab-value=${JSON.stringify(value)}]`)?.focus();
  }

  protected override template(): TemplateResult {
    stylesheetCheck?.();
    const tabs = this.tabs!;
    const { label, labelledby, rootClass, tabClass, testId, value } = this;
    // The roving tab stop is distinct from the selection. When the selected tab is disabled or
    // absent, the first enabled tab is the Tab entry (focus only; nothing is selected).
    const selectedIndex = tabs.findIndex((t) => t.value === value && t.disabled !== true);
    const tabStopIndex = selectedIndex >= 0 ? selectedIndex : (firstEnabledIndex(tabs) ?? -1);
    const button = (tab: TabSpec, index: number): TemplateResult => {
      const isSelected = tab.value === value;
      return html`<button
        aria-controls=${tab.ariaControls ?? nothing}
        aria-selected=${isSelected ? 'true' : 'false'}
        class=${cx(tabReset, tabClass, tab.class)}
        data-tab-value=${tab.value}
        data-testid=${tab.testId ?? nothing}
        ?data-disabled=${tab.disabled === true}
        ?data-selected=${isSelected}
        ?disabled=${tab.disabled === true}
        id=${tab.id ?? `${this.#baseId}-${tab.value}`}
        role="tab"
        tabindex=${index === tabStopIndex ? 0 : -1}
        type="button"
        @click=${() => this.#select(tab.value)}
        @keydown=${(event: KeyboardEvent) => this.#onKeydown(event, index)}
      >
        ${tab.content}
      </button>`;
    };
    // Keyed, so that the button with the focus stays the button of its tab when the list changes.
    return html`
      <div
        aria-label=${label ?? nothing}
        aria-labelledby=${labelledby ?? nothing}
        aria-orientation=${ifDefined(this.orientation === 'vertical' ? 'vertical' : undefined)}
        class=${rootClass ?? ''}
        data-testid=${testId ?? nothing}
        role="tablist"
      >
        ${keyedRepeat(tabs, (tab) => tab.value, button)}
      </div>
    `;
  }
}

/**
 * `<sb-tabs>` for a lit template. `onTabChange` receives `{ value }`, the selected tab. It takes a
 * `label` or a `labelledby`: the tabs cannot name the tablist, and no `<label>` can.
 *
 * ```ts
 * tabs({ label: 'Sections', value: section, tabs: SECTIONS, onTabChange: ({ value }) => show(value) });
 * ```
 */
export const tabs = /* @__PURE__ */ elementFactory(TabsElement, 'tabs') as (
  options: FactoryOptions<typeof tabsDeclaration> & ({ label: string } | { labelledby: string })
) => TemplateResult;

/** StateBloom's default tag for the tabs (the `sb-*` prefix, ADR-0006 §2). Pass an explicit tag to
 * {@link defineTabs} to register under another. */
export const TABS_DEFAULT_TAG = 'sb-tabs';

/**
 * Register {@link TabsElement} under `tag` (default {@link TABS_DEFAULT_TAG}). Registration is
 * caller-invoked rather than a module-load side effect, so the module stays tree-shakeable; mirrors
 * @statebloom/view's `defineTooltip()`/`defineMenu()`. Guarded and idempotent via `defineElement`.
 */
export function defineTabs(tag: `${string}-${string}` = resolveTag('tabs')): void {
  defineElement(tag, TabsElement);
}

// The default-prefix tag (see `avatar.ts`).
declare global {
  interface HTMLElementEventMap {
    'tab-change': CustomEvent<TabsTabChangeDetail>;
  }
  interface HTMLElementTagNameMap {
    'sb-tabs': TabsElement;
  }
}
