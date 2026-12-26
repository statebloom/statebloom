// Checkbox Group: a labelled `<fieldset>` of `checkbox.ts` items with a "select all" summary
// checkbox (the closest analog is Radix Themes' `Checkbox.Group`). It adds behaviour, not just a
// visual layout. Design reasoning: packages/ui/DESIGN.md, "checkbox-group.ts".
//
// Pattern: WAI-ARIA APG "Checkbox" (https://www.w3.org/WAI/ARIA/apg/patterns/checkbox/), mixed-state
// example. Markup: `<fieldset><legend>{label}</legend>{summary checkbox}{item checkboxes}</fieldset>`.
//
// What the group owns: the summary's derived state (all checked -> checked, none -> unchecked,
// some -> indeterminate) and the toggle-all commit. What stays the caller's job: what the items
// mean, the item set (`update()` changes checked/disabled state only), and the accessible name.
//
// Rules:
//   - `label` is required with no default: it is call-site copy (as `dialog.ts`'s
//     `DialogAction.label`).
//   - Disabled: `<fieldset disabled>` is set, and `disabled` is also passed to every item's own
//     configuration, because jsdom does not cascade a fieldset's disabled state to custom elements.
//   - Toggle-all sets every non-disabled item to the summary's new value and leaves disabled items
//     untouched.
//   - Form reset: a native reset restores the `checked` the caller last configured for each item. A
//     box cannot do that alone, since the group hands it every choice as a configuration.
//   - Form restore (Back, session restore): the group takes the choice of every restored item box. It
//     does not become the default of a reset. Neither calls `onChange`.
//   - Tag ownership: `tag` names the tag `CheckboxElement` is registered under. A host that bound it
//     to its own tag must pass that tag (one constructor, one tag per registry). Registration goes
//     through the guarded, idempotent `defineElement`.
//   - It returns an imperative handle, not a template: the item tag is a runtime value, which a
//     lit-html template cannot render, so items are built with `document.createElement(tag)`.
import { defineElement, tag as resolveTag } from '@statebloom/view/view';
import { checkboxGroupHooks, type CheckboxGroupHooks } from './checkbox-group-hooks.js';
import { cn } from './cn.js';
import {
  defineCheckbox,
  type CheckboxConfiguration,
  type CheckboxElement,
  type CheckboxLayout,
} from './checkbox.js';
import { ConfigurationElement } from './configuration-element.js';

/** One item in a {@link checkboxGroup}. */
export interface CheckboxGroupItem {
  readonly checked: boolean;
  /** Disabled items are skipped by the summary's toggle-all and rendered disabled individually,
   * independent of {@link CheckboxGroupOptions.disabled}, which disables the whole group. */
  readonly disabled?: boolean;
  readonly label: string;
  readonly testId?: string;
  /** Stable identity for this item, matched against on every `update()`/toggle, and the value the
   * item contributes to an owning `<form>` when checked (see {@link CheckboxGroupOptions.name}). */
  readonly value: string;
}

/** The three-way derived summary state; see {@link checkboxGroupSummaryState}. Uses the same
 * vocabulary as `checkbox.ts`'s `data-state`/`aria-checked` (see that file's header), kept as its own
 * local type rather than importing checkbox.ts's internal (unexported) state type. */
export type CheckboxGroupSummaryState = 'checked' | 'indeterminate' | 'unchecked';

/** Options for `checkboxGroup()`. */
export interface CheckboxGroupOptions {
  /** Escape-hatch extra classes on the `<fieldset>`: the override contract (§2/§9). */
  readonly class?: string;
  /** Disables the whole group (every item, including the summary). See the file header for why this
   * is threaded explicitly into each item's own `disabled` rather than relying solely on native
   * `<fieldset disabled>` cascading. */
  readonly disabled?: boolean;
  /** The controlled item set at construction. See `update()`'s doc comment for how later updates
   * apply to this set. */
  readonly items: readonly CheckboxGroupItem[];
  /** The group's accessible name, rendered as the `<fieldset>`'s `<legend>`. Required, no default
   * (see file header: call-site-specific copy, the same stance `dialog.ts`'s `DialogAction.label` takes). */
  readonly label: string;
  /** Threaded onto every rendered checkbox (summary + items); see `checkbox.ts`'s `CheckboxLayout`.
   * Default `'inline'`. */
  readonly layout?: CheckboxLayout;
  /** Form field name every item checkbox submits under: inside a `<form>`, each checked,
   * non-disabled item contributes `name=item.value`, like a native group of same-named checkboxes. The
   * summary checkbox never submits. Omit it and the group contributes nothing to a form. */
  readonly name?: string;
  /** Called with the full next item array after every commit, either a summary toggle-all or a single item
   * toggle. The group re-renders itself from this same array; a caller that also wants to own the
   * array (e.g. to persist it) may pass it straight back via `update()`. */
  readonly onChange: (items: readonly CheckboxGroupItem[]) => void;
  /** Accessible name for the summary ("select all") checkbox. Default `'Select all'`. */
  readonly selectAllLabel?: string;
  /** Tag `CheckboxElement` is (or will be) registered under; see the file header on tag ownership.
   * Defaults to the resolved default checkbox tag. A host that already bound its own tag must pass it. */
  readonly tag?: `${string}-${string}`;
  /** `data-testid` on the `<fieldset>`; per-item ids come from {@link CheckboxGroupItem.testId}, and
   * the summary's is `${testId}.select-all` when both are supplied. */
  readonly testId?: string;
}

/** The handle a caller drives a {@link checkboxGroup} through, the same shape as `dialog.ts`'s
 * `DialogHandle` (`element`/`update`/`destroy`), adapted for an inline (non-overlay) composition:
 * `element` is returned rather than auto-appended to `document.body`, since a checkbox group has no
 * portal/anchoring concern of its own. */
export interface CheckboxGroupHandle {
  /** Remove the group from the DOM. Idempotent. */
  destroy(): void;
  /** The `<fieldset>` host. Append it wherever the caller wants the group to render. */
  readonly element: HTMLFieldSetElement;
  /**
   * Replace the controlled items and re-render every checkbox + the derived summary. Scoped to the
   * item set the group was constructed with (matched by `value`): an item whose `value` was not
   * present at construction is ignored, and a construction-time item missing from `next` is left as
   * it was. The set of items itself (not just their `checked`/`disabled`) cannot be changed (see the
   * file header on what the group owns).
   *
   * Every checkbox is updated in place: a state change does not replace the DOM node, so a reference
   * to a queried `[role="checkbox"]` element stays valid across a call to `update()` or a click on a
   * different checkbox in the group, and focus is never disturbed.
   */
  update(next: readonly CheckboxGroupItem[]): void;
}

/**
 * Derive the three-way summary state from a set of items, the pure fold this primitive exists to
 * own (see the file header on what the group owns). An empty item set is `'unchecked'` (there is
 * nothing to be indeterminate about), matching a native "select all" checkbox with no rows: it does
 * not render as checked.
 */
// Disabled items are excluded from the fold: "select all" means "all available items", the same
// posture `radio-group.ts`'s arrow navigation takes toward its disabled members (skipped, not
// counted). Toggle-all (below) never touches a disabled item's `checked`, so including it in the
// denominator would make `'checked'` unreachable for the lifetime of the group whenever any disabled
// item starts unchecked.
export function checkboxGroupSummaryState(
  items: readonly Pick<CheckboxGroupItem, 'checked' | 'disabled'>[]
): CheckboxGroupSummaryState {
  const eligible = items.filter((item) => item.disabled !== true);
  if (eligible.length === 0) return 'unchecked';
  const checkedCount = eligible.filter((item) => item.checked).length;
  if (checkedCount === 0) return 'unchecked';
  if (checkedCount === eligible.length) return 'checked';
  return 'indeterminate';
}

const checkedByValue = (items: readonly CheckboxGroupItem[]): Map<string, boolean> =>
  new Map(items.map((item) => [item.value, item.checked]));

const fieldsetClass = 'flex flex-col gap-2 rounded-control border border-border p-3';
const legendClass = 'px-1 text-sm font-semibold text-app-fg';

/** What {@link checkboxGroup} and {@link CheckboxGroupElement} drive the shared group through. */
interface CheckboxGroupController extends Pick<CheckboxGroupHandle, 'element' | 'update'> {
  /** Replace every option except `tag`, including the set of items and their order. */
  configure(next: CheckboxGroupOptions): void;
}

function createCheckboxGroup(initial: CheckboxGroupOptions): CheckboxGroupController {
  let options = initial;
  const tag = options.tag ?? resolveTag('checkbox');
  // Caller-invoked, guarded, idempotent; see `defineCheckbox`'s own doc comment and this file's
  // header on tag ownership.
  defineCheckbox(tag);

  let current = options.items;
  // The `checked` the caller last configured per item, by `value`: what a form reset restores.
  let defaults = checkedByValue(current);

  const fieldset = document.createElement('fieldset');
  const legend = document.createElement('legend');
  legend.className = legendClass;
  fieldset.append(legend);

  function renderFrame(): void {
    fieldset.className = cn(fieldsetClass, options.class);
    fieldset.disabled = options.disabled === true;
    if (options.testId) fieldset.dataset.testid = options.testId;
    else delete fieldset.dataset.testid;
    legend.textContent = options.label;
  }

  function newCheckbox(hooks: CheckboxGroupHooks): CheckboxElement {
    const el = document.createElement(tag) as CheckboxElement;
    checkboxGroupHooks.set(el, hooks);
    return el;
  }

  let summarySlot: CheckboxElement | null = null;
  const itemSlots = new Map<string, CheckboxElement>();
  const renderedItems = new Map<string, CheckboxGroupItem>();

  function commit(next: readonly CheckboxGroupItem[]): void {
    current = next;
    options.onChange(next);
    render();
  }

  // Pushing a new `checked`/`indeterminate` onto an already-configured checkbox is a plain
  // `.configuration =` update: `CheckboxElement.configurationIdentity()` makes its state part of its
  // configuration identity, so `FormAssociatedElement`'s setter rebuilds the draft rather than keeping
  // the stale one. Cross-element updates (one checkbox's click updating another's rendered state, this
  // group's whole purpose) therefore happen in place, so no node churns and focus survives with no
  // special handling. `checkbox-group.a11y.test.ts` asserts node identity and focus directly.
  function itemConfiguration(item: CheckboxGroupItem): CheckboxConfiguration {
    return {
      checked: item.checked,
      disabled: options.disabled === true || item.disabled === true,
      label: item.label,
      onChange: (nextChecked) => {
        commit(current.map((i) => (i.value === item.value ? { ...i, checked: nextChecked } : i)));
      },
      ...(item.testId === undefined ? {} : { testId: item.testId }),
      ...(options.name === undefined ? {} : { name: options.name }),
      value: item.value,
      ...(options.layout === undefined ? {} : { layout: options.layout }),
    };
  }

  function render(): void {
    const added: CheckboxElement[] = [];
    const summary = checkboxGroupSummaryState(current);
    const summaryConfig: CheckboxConfiguration = {
      checked: summary === 'checked',
      disabled: options.disabled === true,
      indeterminate: summary === 'indeterminate',
      label: options.selectAllLabel ?? 'Select all',
      onChange: (nextChecked) => {
        // Toggle-all skips individually disabled items; see the file header.
        commit(current.map((i) => (i.disabled ? i : { ...i, checked: nextChecked })));
      },
      ...(options.testId === undefined ? {} : { testId: `${options.testId}.select-all` }),
      ...(options.layout === undefined ? {} : { layout: options.layout }),
    };
    if (summarySlot === null) {
      // The summary is in every group, so its reset stands for the group's. No `onChange`: like a
      // native reset, it is not a user's change.
      summarySlot = newCheckbox({
        reset: () => {
          current = current.map((i) => ({ ...i, checked: defaults.get(i.value)! }));
          render();
        },
      });
      added.push(summarySlot);
    }
    summarySlot.configuration = summaryConfig;

    for (const item of current) {
      const { value } = item;
      let slot = itemSlots.get(value);
      // An item object unchanged since its last render needs no re-configure: `commit`/`update` keep
      // untouched items by identity, so one click renders only that item + the summary.
      if (slot !== undefined && renderedItems.get(value) === item) continue;
      if (slot === undefined) {
        slot = newCheckbox({
          restored: (checked) => {
            current = current.map((i) => (i.value === value ? { ...i, checked } : i));
            render();
          },
        });
        itemSlots.set(value, slot);
        added.push(slot);
      }
      renderedItems.set(value, item);
      slot.configuration = itemConfiguration(item);
    }
    // Last: the browser may restore a box, and so render again, as soon as it is in the document.
    fieldset.append(...added);
  }

  /**
   * Remove the boxes of the items that are gone from `current`. `before` is the order until now. Focus
   * in one of them goes to the next box that can take it, then the previous ones, then "select all".
   */
  function removeStale(before: readonly CheckboxGroupItem[]): void {
    const kept = new Set(current.map((item) => item.value));
    const { activeElement } = fieldset.getRootNode() as Document | ShadowRoot;
    const at = before.findIndex((item) => itemSlots.get(item.value)!.contains(activeElement));
    if (at !== -1 && !kept.has(before[at]!.value)) {
      const neighbours = [...before.slice(at + 1), ...before.slice(0, at).toReversed()]
        .filter((item) => kept.has(item.value))
        .map((item) => itemSlots.get(item.value)!);
      [...neighbours, summarySlot!]
        .map((slot) => slot.querySelector<HTMLButtonElement>('[role="checkbox"]'))
        .find((box) => box?.disabled === false)
        ?.focus();
    }
    for (const [value, slot] of itemSlots) {
      if (kept.has(value)) continue;
      slot.remove();
      itemSlots.delete(value);
    }
  }

  /** Put the item boxes in the order of `slots`, around the one that holds focus: a move drops it. */
  function arrange(slots: readonly CheckboxElement[]): void {
    const placed = [...fieldset.children].slice(2); // after the legend and the summary
    if (slots.every((slot, index) => slot === placed[index])) return;
    const focused = slots.findIndex((slot) => slot.contains(document.activeElement));
    const fixed = Math.max(focused, 0);
    slots[fixed]!.before(...slots.slice(0, fixed));
    slots[fixed]!.after(...slots.slice(fixed + 1));
  }

  renderFrame();
  render();

  return {
    configure: (next: CheckboxGroupOptions): void => {
      const configured = defaults;
      const chosen = checkedByValue(current);
      const before = current;
      options = next;
      defaults = checkedByValue(next.items);
      // An item whose configured `checked` did not change keeps the user's choice, as `sb-checkbox`
      // keeps its draft.
      current = next.items.map((item) =>
        configured.get(item.value) === item.checked
          ? { ...item, checked: chosen.get(item.value) ?? item.checked }
          : item
      );
      // Every item takes the group-wide options again (`disabled`, `name`, `layout`).
      renderedItems.clear();
      renderFrame();
      render();
      // After the render, which decides which of the boxes left can take focus.
      removeStale(before);
      arrange(
        [...new Set(current.map((item) => item.value))].map((value) => itemSlots.get(value)!)
      );
    },
    element: fieldset,
    update: (next: readonly CheckboxGroupItem[]): void => {
      // Merge by `value` into the construction-time set: omitted items stay as they were, values
      // unknown at construction are ignored.
      const byValue = new Map(next.map((i) => [i.value, i]));
      current = current.map((i) => byValue.get(i.value) ?? i);
      for (const { checked, value } of next) if (defaults.has(value)) defaults.set(value, checked);
      render();
    },
  };
}

/**
 * Build a Checkbox Group: a `<fieldset>` containing a derived-summary "select all" checkbox plus one
 * checkbox per item, composing `checkbox.ts` for every rendered control (see packages/ui/DESIGN.md for the
 * derivation/ownership/tag-collision reasoning):
 *
 * ```ts
 * const group = checkboxGroup({
 *   items: [
 *     { checked: false, label: 'Free', value: 'free' },
 *     { checked: true, label: 'Pro', value: 'pro' },
 *   ],
 *   label: 'Plans',
 *   onChange: (next) => { items = next; },
 *   tag: 'sb-checkbox', // required once the host has bound its own tag; see the file header
 * });
 * host.append(group.element);
 * ```
 */
export function checkboxGroup(options: CheckboxGroupOptions): CheckboxGroupHandle {
  const { element, update } = createCheckboxGroup(options);
  return {
    destroy: (): void => {
      element.remove();
    },
    element,
    update,
  };
}

/** Configuration for `<sb-checkbox-group>`: the options of {@link checkboxGroup}, with an optional
 * callback, since the element also dispatches `items-change`. */
export interface CheckboxGroupConfiguration extends Omit<CheckboxGroupOptions, 'onChange'> {
  /** Called with the full next item array after every toggle. */
  readonly onChange?: (items: readonly CheckboxGroupItem[]) => void;
}

/** Detail of the `items-change` event of `<sb-checkbox-group>`. */
export interface CheckboxGroupItemsChangeDetail {
  /** Every item, with its state after the toggle. */
  readonly items: readonly CheckboxGroupItem[];
}

/**
 * `<sb-checkbox-group>`: {@link checkboxGroup} as an element. Unlike the handle, a new configuration
 * can change everything, including which items there are and their order; the checkbox of an item
 * that stays is kept, with its focus. When the focused item goes, the next one gets focus, then the one
 * before it, then "select all". Only `tag` is read once, at the first render. A toggle calls
 * `configuration.onChange` and dispatches `items-change`. As in `<sb-checkbox>`, a new configuration
 * that repeats the `checked` value the previous one had for an item keeps what the user has chosen
 * since.
 */
export class CheckboxGroupElement extends ConfigurationElement<CheckboxGroupConfiguration> {
  protected readonly displayClass = 'contents';
  #group: CheckboxGroupController | undefined;

  protected update(): void {
    this.writeTagClasses(this.displayClass);
    const { configuration } = this;
    if (configuration === null) {
      this.#group?.element.remove();
      this.#group = undefined;
      return;
    }
    const options: CheckboxGroupOptions = { ...configuration, onChange: this.#change };
    if (this.#group) {
      this.#group.configure(options);
    } else {
      this.#group = createCheckboxGroup(options);
      this.append(this.#group.element);
    }
  }

  readonly #change = (items: readonly CheckboxGroupItem[]): void => {
    this.configuration?.onChange?.(items);
    this.dispatchEvent(
      new CustomEvent<CheckboxGroupItemsChangeDetail>('items-change', {
        bubbles: true,
        composed: true,
        detail: { items },
      })
    );
  };
}

/** StateBloom's default tag for the checkbox group (the `sb-*` prefix, ADR-0006 §2). Pass an explicit tag to
 * {@link defineCheckboxGroup} to register under another. */
export const CHECKBOX_GROUP_DEFAULT_TAG = 'sb-checkbox-group';

/**
 * Register {@link CheckboxGroupElement} under `tag` (default {@link CHECKBOX_GROUP_DEFAULT_TAG}). Registration is
 * caller-invoked, so importing this module has no side effect, and idempotent via `defineElement`.
 */
export function defineCheckboxGroup(
  tag: `${string}-${string}` = resolveTag('checkbox-group')
): void {
  defineElement(tag, CheckboxGroupElement);
}

// The default-prefix tag (see `avatar.ts`).
declare global {
  interface HTMLElementEventMap {
    'items-change': CustomEvent<CheckboxGroupItemsChangeDetail>;
  }
  interface HTMLElementTagNameMap {
    'sb-checkbox-group': CheckboxGroupElement;
  }
}
