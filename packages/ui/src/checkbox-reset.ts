// How `checkbox-group` learns of a native form reset: from its "select all" box. The browser runs
// `formResetCallback` on the box only for a reset nobody cancelled, for the form the box is in at
// that moment, and before `form.reset()` returns. A listener for the form's `reset` event would have
// to move with the group, and runs while a later listener can still cancel the reset.
//
// Internal to this package; not exported from its index. Imports nothing; ships no human text.

/** What to run after a box restored its own default, by box. Set by the group that owns the box. */
export const checkboxResetHooks = new WeakMap<HTMLElement, () => void>();
