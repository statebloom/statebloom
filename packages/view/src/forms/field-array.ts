// Field-array primitive: a stateless lit-html template function (the same shape as field.ts) that
// renders only the chrome of add/remove repeated field groups (`<fieldset>`/`<legend>`, rows, a
// Remove button per row, one Add button); the array's data stays in the concrete form's `Draft`.
// Rationale is in packages/view/DESIGN.md. Draft wiring goes straight to the form's `updateDraft`:
//
// ```ts
// interface ChecklistDraft { items: readonly string[] }
// // inside a FormAssociatedElement<_, ChecklistDraft, _> subclass's template():
// fieldArray({
//   legend: 'Checklist items',
//   items: this.draft.items,
//   onAdd: () => this.updateDraft({ items: [...this.draft.items, ''] }),
//   onRemove: (index) =>
//     this.updateDraft({ items: this.draft.items.filter((_, i) => i !== index) }),
//   renderItem: (value, index) =>
//     field(
//       { id: `checklist-item-${index}`, label: `Item ${index + 1}` },
//       (b) => html`<input
//         id=${b.id}
//         .value=${value}
//         @input=${(e: Event) => {
//           const next = [...this.draft.items];
//           next[index] = (e.currentTarget as HTMLInputElement).value;
//           this.updateDraft({ items: next });
//         }}
//       />`
//     ),
// });
// ```
//
// Rules:
//   - Derive each row's `field()` id from its current index so derived ids never collide.
//   - Pass `key` when a row holds state its template does not rewrite on every render; without it
//     rows match DOM by position and removing a row leaves that state on the next item.
//   - Focus follows the list. After Remove (once the caller's `onRemove` has re-rendered, at the
//     latest in the next microtask) focus moves to the Remove button of the row that took the
//     removed row's place, the previous row's when the last row went, and the Add button when the
//     list is empty; after Add it moves to the first control of the new last row. A removed row
//     would otherwise drop focus to `<body>` (WCAG 2.4.3).
//   - The text of the buttons comes from the message catalog unless the caller passes it.
import { html, type TemplateResult } from 'lit-html';
import { cx } from '../cx.js';
import { type FieldArrayMessages, messageSource, type MessageSource } from '../messages.js';
import { keyedRepeat, type KeyedRepeatKeyFn } from '../template-directives.js';
import { formClasses } from './form-associated-element.js';

/** Options accepted by {@link fieldArray}. */
export interface FieldArrayOptions<T> {
  /** Neutral label for the Add button. Default: the `add` message, "Add". */
  readonly addLabel?: string | undefined;
  /** Escape-hatch extra classes on the `<fieldset>`, appended after the primitive's own (§9). */
  readonly class?: string | undefined;
  /** The current array of row data, owned by the caller's `Draft` and never by this primitive. */
  readonly items: ReadonlyArray<T>;
  /**
   * Identifies each row's item, so a row's DOM follows its item when rows are removed, inserted or
   * reordered. Without it rows are matched to DOM by position: removing a row keeps the DOM of the
   * rows before it and points it at the next item, so any state the row's template does not write
   * on every render lands on the wrong row: the text of an uncontrolled `<textarea>`, a chosen file,
   * an open `<details>`, a nested stateful element's own draft. Pass a key whenever a row holds such
   * state; a row whose controls are fully controlled (`.value=${value}`, as in the file header)
   * renders correctly either way. Return a value unique within `items` and stable for the item's
   * life, such as its id, never the index.
   */
  readonly key?: KeyedRepeatKeyFn<T> | undefined;
  /** The group's accessible name, rendered as the `<legend>`. */
  readonly legend: string;
  /** Invoked when the Add button is activated. Typically appends a new row to the caller's draft array. */
  readonly onAdd: () => void;
  /** Invoked with a row's index when its Remove button is activated. Typically filters that index out
   * of the caller's draft array. */
  readonly onRemove: (index: number) => void;
  /**
   * Per-row accessible label for that row's Remove button. It must contain the button's visible
   * text (WCAG 2.5.3), so pass `removeText` with it. Default: the `removeItem` message,
   * "Remove item 1", or `` `${removeText} ${index + 1}` `` with a `removeText` that has a letter or
   * digit.
   */
  readonly removeLabel?: ((index: number) => string) | undefined;
  /** Visible text of every row's Remove button. Default: the `remove` message, "Remove". */
  readonly removeText?: string | undefined;
  /** Renders one row's field(s) given its current value and index. The row's own `field()`/control
   * `id`s must be derived from `index` (see file header) to stay unique across rows. */
  readonly renderItem: (item: T, index: number) => TemplateResult;
}

const fieldArrayText: MessageSource<FieldArrayMessages> = /* @__PURE__ */ messageSource({
  fieldArray: {
    add: 'Add',
    remove: 'Remove',
    removeItem: (position) => `Remove item ${position}`,
  },
});
// A symbol such as `✕` is no name for the button, so it keeps the default label.
const WORD = /[\p{L}\p{N}]/u;

// Anything a row's `renderItem` may render that takes focus. A custom element that delegates focus
// (`sb-input`) is reached through the native control inside it.
const FOCUSABLE =
  'input:not([type="hidden"]):not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])';

/** The direct children of `parent` carrying `attribute`. Rows and buttons are direct children, so
 * a nested field array inside a row's content is never matched. */
function childrenWith(parent: Element, attribute: string): HTMLElement[] {
  return [...parent.children].filter((child): child is HTMLElement =>
    child.hasAttribute(attribute)
  );
}

/** After a Remove click: the clicked row is gone once the caller has re-rendered, so hand focus to
 * the row now at that index (the previous row when the last one went), or to Add when none is left. */
function focusAfterRemove(fieldset: Element, removeButton: Element, index: number): void {
  queueMicrotask(() => {
    // A positional (unkeyed) list can keep this very button for the next item; it still has focus.
    if (removeButton.isConnected) {
      return;
    }
    const rows = childrenWith(fieldset, 'data-field-array-row');
    const row = rows[Math.min(index, rows.length - 1)];
    const target =
      row === undefined
        ? childrenWith(fieldset, 'data-field-array-add')[0]
        : childrenWith(row, 'data-field-array-remove')[0];
    target?.focus();
  });
}

/** After an Add click: if the caller appended a row, focus its first control. */
function focusAfterAdd(fieldset: Element, rowsBefore: number): void {
  queueMicrotask(() => {
    const rows = childrenWith(fieldset, 'data-field-array-row');
    if (rows.length <= rowsBefore) {
      return;
    }
    const content = childrenWith(rows.at(-1)!, 'data-field-array-content')[0];
    content?.querySelector<HTMLElement>(FOCUSABLE)?.focus();
  });
}

/**
 * The field-array primitive: a `<fieldset>` of repeated row groups with Add/Remove controls.
 * Stateless: the caller supplies `items` and reacts to `onAdd`/`onRemove` by updating its own draft
 * (see the draft-wiring pattern in the file header).
 */
export function fieldArray<T>(options: FieldArrayOptions<T>): TemplateResult {
  const {
    addLabel,
    class: extra,
    items,
    key,
    legend,
    onAdd,
    onRemove,
    removeLabel,
    removeText,
    renderItem,
  } = options;
  const text = fieldArrayText.read();
  const resolveRemoveLabel =
    removeLabel ??
    (removeText !== undefined && WORD.test(removeText)
      ? (index: number) => `${removeText} ${index + 1}`
      : (index: number) => text.removeItem(index + 1));
  // `items-center` (not `items-start`): the Remove button aligns to the vertical middle of its row's
  // control instead of the row's top. With `items-start`, a `renderItem` that stacks a label above
  // its input (the field() composition this primitive documents) pulls Remove level with the label
  // rather than the input it removes. For a single-line control the two are identical.
  //
  // `has-[:user-invalid]:` is relational: the row reacts when it contains an invalid control,
  // whatever `renderItem` rendered inside it (checkbox, input, a whole nested `field()`), with no JS
  // computing a parent class. Ring, not border: a border would need extra padding to avoid clipping
  // the row's own content and could shift layout; a ring paints outside the box without reflow.
  const row = (item: T, index: number): TemplateResult => html`
    <div
      class="sb:flex sb:items-center sb:gap-3 sb:rounded-control sb:has-[:user-invalid]:ring-1 sb:has-[:user-invalid]:ring-[color:var(--sb-danger-strong)]"
      data-field-array-row
    >
      <div class="sb:flex-1" data-field-array-content>${renderItem(item, index)}</div>
      <button
        aria-label=${resolveRemoveLabel(index)}
        class=${cx(formClasses.button, formClasses.buttonGhost)}
        data-field-array-remove
        type="button"
        @click=${(event: Event) => {
          const button = event.currentTarget as HTMLElement;
          const fieldset = button.closest('fieldset');
          onRemove(index);
          if (fieldset !== null) {
            focusAfterRemove(fieldset, button, index);
          }
        }}
      >
        ${removeText ?? text.remove}
      </button>
    </div>
  `;

  return html`
    <fieldset class=${cx('sb:mx-0 sb:space-y-3 sb:border-0 sb:p-0', extra)}>
      <legend class=${`${formClasses.label} sb:p-0`}>${legend}</legend>
      ${key === undefined ? items.map(row) : keyedRepeat(items, key, row)}
      <button
        class=${cx(formClasses.button, formClasses.buttonOutline)}
        data-field-array-add
        type="button"
        @click=${(event: Event) => {
          const fieldset = (event.currentTarget as HTMLElement).closest('fieldset');
          const rowsBefore =
            fieldset === null ? 0 : childrenWith(fieldset, 'data-field-array-row').length;
          onAdd();
          if (fieldset !== null) {
            focusAfterAdd(fieldset, rowsBefore);
          }
        }}
      >
        ${addLabel ?? text.add}
      </button>
    </fieldset>
  `;
}
