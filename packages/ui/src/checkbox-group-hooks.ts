// How `checkbox-group` learns that the browser changed its boxes: by a form reset, or by restoring
// form state (Back, session restore, autofill). The browser runs `formResetCallback` on a box only for
// a reset nobody cancelled, for the form the box is in at that moment, and before `form.reset()`
// returns. A listener for the form's `reset` event would have to move with the group, and runs while a
// later listener can still cancel the reset. No event at all tells a page that a box was restored.
//
// Internal to this package; not exported from its index. Imports nothing; ships no human text.

/** What a group runs for one of its boxes. */
export interface CheckboxGroupHooks {
  /** After a form reset. Set on the "select all" box only, which stands for the whole group. */
  readonly reset?: () => void;
  /** After the browser restored an item's box to `checked`. A box in a group without this hook stores
   * no form state either. */
  readonly restored?: (checked: boolean) => void;
}

/** Hooks of a box in `<sb-checkbox-group>`, which submits, resets and restores all its items itself. */
export const NO_HOOKS: CheckboxGroupHooks = {};

/** The hooks by box. Set by the group that owns the box, before the box is configured. */
export const checkboxGroupHooks = new WeakMap<HTMLElement, CheckboxGroupHooks>();
