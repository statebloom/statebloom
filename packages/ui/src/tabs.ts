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
//   - No built-in appearance: `class`, `tabClass` and `TabSpec.class` are the only classes rendered,
//     and all default to none. Style the active tab with `data-[selected]:…` in `tabClass`.
import {
  cx,
  defineElement,
  html,
  ifDefined,
  nothing,
  render,
  resolveTextDirection,
  tag as resolveTag,
  type TemplateResult,
  upgradeProperties,
} from '@statebloom/view/view';
import { HTMLElementBase } from './html-element-base.js';
import { hasCommandModifier } from './modifier-keys.js';
import { reportChoice } from '@statebloom/view/forms';

/** One tab and its panel in `<sb-tabs>`. */
export interface TabSpec {
  /** Mirrors `aria-controls` on the rendered tab button: the id of whatever panel element the
   * consumer independently renders/places for this tab. `sb-tabs` never resolves or touches this
   * element; it only reflects the value onto the tab button (see the file header's panel content
   * model note). */
  readonly ariaControls?: string;
  /** Escape-hatch extra classes appended after `configuration.tabClass`, for a single tab that needs
   * something the rest do not (rare). */
  readonly class?: string;
  /** The tab button's content: a plain label, or an icon + label `TemplateResult` (e.g. built with
   * `icon()`). */
  readonly content: TemplateResult | string;
  readonly disabled?: boolean;
  /** Element id applied to the rendered tab button. Lets an external panel's `aria-labelledby` target
   * it. Auto-generated (`${instance-id}-tab-${value}`) when omitted. */
  readonly id?: string;
  readonly testId?: string;
  /** The value committed via `onChange` and compared against `configuration.selected`. Must be unique
   * within `configuration.tabs`. */
  readonly value: string;
}

/** Configuration for `<sb-tabs>`. */
export interface TabsConfiguration {
  /** Accessible name for the tablist when there is no visible heading to associate via
   * `ariaLabelledby`. */
  readonly ariaLabel?: string;
  /** Accessible name via reference to an existing visible heading, e.g. the panel's own `<h1>`. */
  readonly ariaLabelledby?: string;
  /** Escape-hatch extra classes on the `role="tablist"` wrapper. No default; see file header. */
  readonly class?: string;
  /** Called with the newly-selected tab's `value` on every selection (click, arrow/Home/End
   * navigation, or Enter/Space on the focused tab, including re-selecting the already-active tab). */
  readonly onChange?: (value: string) => void;
  /**
   * Which arrow keys navigate the tablist. `'horizontal'` (the default) binds
   * `ArrowLeft`/`ArrowRight`; `'vertical'` binds `ArrowUp`/`ArrowDown`.
   * Uses `orientation` instead of a bespoke `direction`/`axis` to match the WAI-ARIA APG
   * "Tabs" pattern's own `aria-orientation` vocabulary and `slider.ts`'s existing `orientation`
   * concept in this same package, per the naming spine
   * (`guides/design_system_authoring.md` §1).
   *
   * Whichever orientation is not selected is left untouched: in `'horizontal'` mode
   * `ArrowUp`/`ArrowDown` fall through to the browser's own default action (e.g. page scroll), and
   * symmetrically for `'vertical'`. Only the bound pair calls `event.preventDefault()`.
   *
   * **RTL:** in a right-to-left document the horizontal pair inverts:
   * `ArrowLeft` moves to the next tab, `ArrowRight` to the previous, because the next tab is the
   * visually-left one there. The vertical pair never inverts: `direction` mirrors the inline axis
   * only, and `ArrowUp`/`ArrowDown` run along the block axis. Direction is resolved per keystroke via
   * `@statebloom/view`'s `resolveTextDirection(this)`, so no `dir` prop or configuration flag exists
   * or is needed: set `dir` on any ancestor (normally `<html>`) and this follows. See
   * `guides/design_system_authoring.md` §5j for the posture and `tabs.rtl.test.ts` for the
   * assertions, including the "vertical must not invert" guard.
   */
  readonly orientation?: 'horizontal' | 'vertical';
  /** The selected tab's `value`. Every assignment of `configuration` selects it; a user's choice of
   * another tab holds until the next one. */
  readonly selected: string;
  /** Classes applied to every tab button. No default; see file header. Encode active/inactive
   * appearance with `data-[selected]:…`/`data-[disabled]:…` Tailwind variants (ADR-0008), the same
   * idiom `slider.ts` uses for `data-[dragging]:…`. */
  readonly tabClass?: string;
  readonly tabs: readonly TabSpec[];
  /** `data-testid` on the `role="tablist"` wrapper. */
  readonly testId?: string;
}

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

// No `@customElement` JSDoc tag here: this class is framework-neutral (the host supplies the tag
// string at runtime via `defineTabs(tag)`, and a consumer can register it under any tag). A host
// that wants lit-analyzer recognition annotates its own registration.
/**
 * The tab strip custom element (`<sb-tabs>`): a `role="tablist"` of `role="tab"` buttons with a
 * roving `tabindex`. It takes a {@link TabsConfiguration} through its `configuration` property and
 * selects a tab with the arrow, Home, End, Enter and Space keys. It renders no panels; each tab's
 * `ariaControls` points at a panel the page renders itself.
 */
export class TabsElement extends HTMLElementBase {
  readonly #baseId = `sb-tabs-${(tabsSeq += 1)}`;
  #config: TabsConfiguration | null = null;
  #value = '';

  /** The `value` of the selected tab, or `''`. Writing it selects that tab. */
  public get value(): string {
    return this.#value;
  }

  public set value(value: string) {
    this.#value = String(value ?? '');
    if (this.#config) this.#render();
  }

  public set configuration(config: TabsConfiguration) {
    this.#config = config;
    this.#value = config.selected;
    this.#render();
  }

  public get configuration(): TabsConfiguration | null {
    return this.#config;
  }

  public connectedCallback(): void {
    upgradeProperties(this, ['configuration', 'value']);
    if (this.#config) this.#render();
  }

  #select(value: string): void {
    const report = (): void => this.#config?.onChange?.(value);
    if (value === this.#value) {
      report();
      return;
    }
    this.value = value;
    reportChoice(this, report);
  }

  // Automatic activation, wrapping: computes the next tab from `config.tabs`' order (not by reading
  // the DOM), so behavior is deterministic regardless of whether a prior selection's re-render has
  // completed; each tab's handler is anchored to its own index.
  #onKeydown = (event: KeyboardEvent, index: number): void => {
    if (hasCommandModifier(event)) return;
    const config = this.#config;
    const tabs = config?.tabs ?? [];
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
    // not cached at configure time, so a runtime `dir` flip or a `dir="ltr"` island inside an RTL
    // document both behave correctly.
    const orientation = config?.orientation ?? 'horizontal';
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

  #template(): TemplateResult {
    const config = this.#config;
    if (!config) return html`${nothing}`;
    const tabs = config.tabs;
    // The roving tab stop is distinct from the controlled selection. When the selected tab is
    // disabled or absent, the first enabled tab is the Tab entry (focus only; nothing is selected).
    const selectedIndex = tabs.findIndex((t) => t.value === this.#value && t.disabled !== true);
    const tabStopIndex = selectedIndex >= 0 ? selectedIndex : (firstEnabledIndex(tabs) ?? -1);
    return html`
      <div
        aria-label=${config.ariaLabel ?? nothing}
        aria-labelledby=${config.ariaLabelledby ?? nothing}
        aria-orientation=${ifDefined(config.orientation === 'vertical' ? 'vertical' : undefined)}
        class=${config.class ?? ''}
        data-testid=${config.testId ?? nothing}
        role="tablist"
      >
        ${tabs.map((tab, index) => {
          const isSelected = tab.value === this.#value;
          const id = tab.id ?? `${this.#baseId}-${tab.value}`;
          return html`
            <button
              aria-controls=${tab.ariaControls ?? nothing}
              aria-selected=${isSelected ? 'true' : 'false'}
              class=${cx(config.tabClass, tab.class)}
              data-tab-value=${tab.value}
              data-testid=${tab.testId ?? nothing}
              ?data-disabled=${tab.disabled === true}
              ?data-selected=${isSelected}
              ?disabled=${tab.disabled === true}
              id=${id}
              role="tab"
              tabindex=${index === tabStopIndex ? 0 : -1}
              type="button"
              @click=${() => this.#select(tab.value)}
              @keydown=${(event: KeyboardEvent) => this.#onKeydown(event, index)}
            >
              ${tab.content}
            </button>
          `;
        })}
      </div>
    `;
  }

  #render(): void {
    render(this.#template(), this);
  }
}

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
  interface HTMLElementTagNameMap {
    'sb-tabs': TabsElement;
  }
}
