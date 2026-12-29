// Checkbox Group: a labelled `<fieldset>` of checkboxes with a "select all" summary, as one form control,
// `<sb-checkbox-group>` (the closest analog is Radix Themes' `Checkbox.Group`). It adds behaviour, not
// just a visual layout. Design reasoning: packages/ui/DESIGN.md, "checkbox-group.ts".
//
// Pattern: WAI-ARIA APG "Checkbox" (https://www.w3.org/WAI/ARIA/apg/patterns/checkbox/), mixed-state
// example. Markup: `<fieldset><legend>{label}</legend>{summary box}{item boxes}</fieldset>`.
//
// What the group owns: the summary's derived state (all checked -> checked, none -> unchecked,
// some -> indeterminate), the toggle-all commit and the choice. What stays the caller's job: what the
// items mean, and the accessible name.
//
// Rules:
//   - `value` is the choice: the values of the checked items, in the order of the items. An item's
//     `checked` is its default, which shows until the user or the host chooses, and which a form reset
//     restores. `defaultValue` replaces the defaults of all items.
//   - An item that arrives after the user's last choice shows its default.
//   - Toggle-all sets every item that is not disabled and leaves the others alone. When that changes
//     nothing, nothing is reported.
//   - The boxes are plain controls of the group, not `<sb-checkbox>` elements: the group submits,
//     resets, restores and validates for all of them.
import {
  declaredElement,
  declareElement,
  elementFactory,
  type OutsideLabel,
} from '@statebloom/view/element';
import {
  type ConstraintViolation,
  formControl,
  formMessageSource,
  type FormSubmission,
} from '@statebloom/view/forms';
import { type ControlMessages, messageSource, type MessageSource } from '@statebloom/view/messages';
import {
  defineElement,
  html,
  keyedRepeat,
  nothing,
  tag as resolveTag,
  type TemplateResult,
} from '@statebloom/view';
import { checkboxMarkup, handleCheckboxKey } from './checkbox-markup.js';
import { cn } from './cn.js';
import { groupRequiredMarker } from './field-label.js';
import type { CheckboxGroupMessages } from './messages.js';

const checkboxGroupText: MessageSource<CheckboxGroupMessages & ControlMessages> =
  /* @__PURE__ */ messageSource(
    { checkboxGroup: { required: 'required', selectAll: 'Select all' } },
    formMessageSource
  );

/** One item of a checkbox group. */
export interface CheckboxGroupItem {
  /** Whether the item is checked until something changes the choice. */
  readonly checked?: boolean;
  /** A disabled item is left alone by "select all" and is not submitted. */
  readonly disabled?: boolean;
  readonly label: string;
  /** The `data-testid` of the box. */
  readonly testId?: string; // parse-once-exempt: a test id (data-testid)
  /** Names the item in the group's `value`, and what the form gets when it is checked. Unique. */
  readonly value: string;
}

/** The three-way derived summary state; see {@link checkboxGroupSummaryState}. */
export type CheckboxGroupSummaryState = 'checked' | 'indeterminate' | 'unchecked';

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
  const checkedCount = eligible.filter((item) => item.checked === true).length;
  if (checkedCount === 0) return 'unchecked';
  if (checkedCount === eligible.length) return 'checked';
  return 'indeterminate';
}

/** What `<sb-checkbox-group>` and `checkboxGroup()` take. */
export const checkboxGroupDeclaration = /* @__PURE__ */ declareElement({
  display: 'sb:contents',
  props: {
    /** The group's name, shown as the `<legend>`. */
    label: { type: 'string' },
    /** The name the form submits every checked item under. */
    name: { default: '', reflect: true },
    /** Disables every box, "select all" included. */
    disabled: { default: false, reflect: true },
    /** At least one item has to be checked for the form to be valid. Shows a ` *` after the label, and
     * the group's accessible name ends with the `required` message. */
    required: { default: false, reflect: true },
    /** The label beside each box, or a card around both that is one click target. */
    layout: { type: ['card', 'inline'], default: 'inline' },
    /** The name of the "select all" box, in place of the built-in text. */
    selectAllLabel: { type: 'string' },
  },
  properties: {
    /** The items, in order. */
    items: undefined as readonly CheckboxGroupItem[] | undefined,
    /** The values of the checked items, in the order of the items. */
    value: [] as readonly string[],
    /** The `value` until it is changed, and after a form reset: the items with `checked`, unless set. */
    defaultValue: [] as readonly string[],
  },
  events: { input: 'native', change: 'native' },
  formValue: 'value',
  messages: checkboxGroupText,
  required: ['items'],
  rootClass: true,
  control: { labelClick: 'focus', rendered: '[role="checkbox"]:not(:disabled)' },
});

const fieldsetClass =
  'sb:mx-0 sb:flex sb:flex-col sb:gap-2 sb:rounded-control sb:border sb:border-border sb:p-3';
const legendClass = 'sb:px-1 sb:text-sm sb:font-semibold sb:text-app-fg';

let groupSeq = 0;

/**
 * `<sb-checkbox-group>`: a list of checkboxes with a "select all" box, as one form control. The items are
 * a property:
 *
 * ```ts
 * const group = document.querySelector('sb-checkbox-group');
 * group.items = [
 *   { label: 'Free', value: 'free' },
 *   { checked: true, label: 'Pro', value: 'pro' },
 * ];
 * group.addEventListener('change', () => save(group.value));
 * ```
 *
 * The form gets one entry per checked, enabled item under the element's `name`. The items can change at
 * any time: the box of one that stays is kept, with its focus. When the focused item goes, the next one
 * gets focus, then the one before it, then "select all".
 */
export class CheckboxGroupElement
  extends /* @__PURE__ */ formControl(/* @__PURE__ */ declaredElement(checkboxGroupDeclaration))
{
  readonly #groupId = `sb-checkbox-group-${(groupSeq += 1)}`;
  /** The group's name, for the validity message. */
  #name = '';
  /** The items there were at the user's last choice; `undefined` when `value` speaks for all of them. */
  #chosenAmong: ReadonlySet<string> | undefined;
  /** The items as they were last rendered, and which of them had focus before this render. */
  #shown: readonly CheckboxGroupItem[] = [];
  #focused = -1;

  get #items(): readonly CheckboxGroupItem[] {
    return this.items ?? [];
  }

  protected override constrainOption(name: string, value: unknown): unknown {
    if (name !== 'value' && name !== 'defaultValue') return value;
    const items = this.#items;
    const wanted = value === undefined ? undefined : new Set(value as readonly string[]);
    const among = name === 'value' ? this.#chosenAmong : undefined;
    const defaults =
      among !== undefined && items.some((item) => !among.has(item.value))
        ? new Set(this.defaultValue)
        : undefined;
    return items
      .filter((item) =>
        defaults !== undefined && !among!.has(item.value)
          ? defaults.has(item.value)
          : (wanted?.has(item.value) ?? item.checked === true)
      )
      .map((item) => item.value);
  }

  protected override optionChanged(name: string): void {
    if (name === 'value') this.#chosenAmong = undefined;
    if (this.isActive) this.syncForm();
  }

  protected override get formAnchor(): HTMLElement | null {
    return this.focusTarget;
  }

  protected override formDisabledChanged(): void {
    if (this.isActive) this.syncForm();
    this.requestUpdate();
  }

  protected override resetFormValue(): void {
    this.resetValues();
  }

  protected override restoreFormState(state: string | null): void {
    let values: unknown;
    try {
      values = JSON.parse(state ?? '');
    } catch {
      return;
    }
    if (Array.isArray(values) && values.every((value) => typeof value === 'string')) {
      this.value = values;
    }
  }

  protected override formSubmission(): FormSubmission {
    const { name, value } = this;
    const checked = new Set(value);
    const entries = new FormData();
    if (name !== '') {
      for (const item of this.#items) {
        if (checked.has(item.value) && item.disabled !== true) entries.append(name, item.value);
      }
    }
    return {
      state: JSON.stringify(value),
      value: entries.keys().next().done === true ? null : entries,
    };
  }

  protected override formViolation(): ConstraintViolation | null {
    return this.value.length > 0 ? null : this.missingValue(this.#name, this.text);
  }

  protected override template(): TemplateResult {
    this.#noteFocus();
    const { label, layout, required, testId } = this;
    const outside: OutsideLabel | undefined = label === undefined ? this.outsideLabel() : undefined;
    this.#name = label ?? outside?.text ?? '';
    const checked = new Set(this.value);
    const disabled = this.isDisabled();
    const shared = { layout, onKeydown: this.#onKeydown };
    const word = this.text.required;
    const marker = groupRequiredMarker(required, word);
    // A `group` takes no `aria-required`. Without a legend to say it, the description does.
    const noteId = required && label === undefined ? `${this.#groupId}-required` : undefined;
    return html`<fieldset
      aria-describedby=${noteId ?? nothing}
      aria-label=${outside !== undefined && outside.ids === undefined ? outside.text : nothing}
      aria-labelledby=${outside?.ids ?? nothing}
      class=${cn(fieldsetClass, this.rootClass)}
      data-testid=${testId ?? nothing}
      ?disabled=${disabled}
    >
      ${
        label === undefined
          ? nothing
          : html`<legend class=${legendClass}>${label}${marker}</legend>`
      }${noteId === undefined ? nothing : html`<span hidden id=${noteId}>${word}</span>`}
      <div class="sb:inline-flex">
        ${checkboxMarkup({
          ...shared,
          autofocus: this.autofocus,
          disabled,
          id: `${this.#groupId}-all`,
          label: this.selectAllLabel ?? this.text.selectAll,
          onToggle: this.#toggleAll,
          state: this.#summary(checked),
          testId: testId === undefined ? undefined : `${testId}.select-all`,
        })}
      </div>
      ${keyedRepeat(
        this.#items,
        (item) => item.value,
        (item) =>
          html`<div class="sb:inline-flex">
            ${checkboxMarkup({
              ...shared,
              disabled: disabled || item.disabled === true,
              id: this.#boxId(item),
              label: item.label,
              onToggle: () => this.#toggle(item),
              state: checked.has(item.value) ? 'checked' : 'unchecked',
              testId: item.testId,
            })}
          </div>`
      )}
    </fieldset>`;
  }

  protected override updated(): void {
    this.#keepFocus();
    this.#shown = this.#items;
    this.syncForm();
  }

  get #activeElement(): Element | null {
    return (this.getRootNode() as Document | ShadowRoot).activeElement;
  }

  #noteFocus(): void {
    const active = this.#activeElement;
    this.#focused =
      active !== null && this.contains(active)
        ? this.#shown.findIndex((item) => this.#boxId(item) === active.id)
        : -1;
  }

  /** A box that moved or went with its item lost focus: give it back, or to the nearest box left. */
  #keepFocus(): void {
    const before = this.#shown;
    const at = this.#focused;
    if (at === -1 || this.#box(before[at]!) === this.#activeElement) return;
    const next = [before[at]!, ...before.slice(at + 1), ...before.slice(0, at).toReversed()]
      .map((item) => this.#box(item))
      .find((box) => box?.disabled === false);
    (next ?? this.focusTarget)?.focus({ preventScroll: true });
  }

  /** Percent-encoding leaves one id token for any value. */
  #boxId({ value }: CheckboxGroupItem): string {
    return `${this.#groupId}-item-${encodeURIComponent(value)}`;
  }

  #box(item: CheckboxGroupItem): HTMLButtonElement | null {
    return this.querySelector(`[id="${this.#boxId(item)}"]`);
  }

  #summary(checked: ReadonlySet<string>): CheckboxGroupSummaryState {
    return checkboxGroupSummaryState(
      this.#items.map(({ disabled = false, value }) => ({ checked: checked.has(value), disabled }))
    );
  }

  readonly #toggleAll = (): void => {
    const checked = new Set(this.value);
    const next = this.#summary(checked) !== 'checked';
    this.#choose(({ disabled, value }) => (disabled === true ? checked.has(value) : next));
  };

  #toggle(toggled: CheckboxGroupItem): void {
    if (toggled.disabled === true) return;
    const checked = new Set(this.value);
    this.#choose(({ value }) => checked.has(value) !== (value === toggled.value));
  }

  /** The user's choice: the items that `isChecked`. */
  #choose(isChecked: (item: CheckboxGroupItem) => boolean): void {
    if (this.isDisabled()) return;
    const items = this.#items;
    const before = this.value;
    const next = items.filter(isChecked).map((item) => item.value);
    if (next.length === before.length && next.every((value, index) => value === before[index])) {
      return;
    }
    this.value = next;
    this.#chosenAmong = new Set(items.map((item) => item.value));
    this.emit('input');
    this.emit('change');
  }

  readonly #onKeydown = (event: KeyboardEvent): void => {
    const box = event.currentTarget as HTMLButtonElement;
    // The keys go through the click handler, which knows the item.
    handleCheckboxKey(event, () => box.click(), box.disabled ? null : this.form);
  };
}

/**
 * `<sb-checkbox-group>` for a lit template. `onChange` and `onInput` receive the checked values:
 *
 * ```ts
 * checkboxGroup({ items: PLANS, label: 'Plans', onChange: (values) => plans.set(values), value: plans() });
 * ```
 */
export const checkboxGroup = /* @__PURE__ */ elementFactory(CheckboxGroupElement, 'checkbox-group');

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
  interface HTMLElementTagNameMap {
    'sb-checkbox-group': CheckboxGroupElement;
  }
}
