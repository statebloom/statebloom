---
'@statebloom/view': minor
---

**Breaking:** the assertive region of `announce()` is `aria-live="assertive"` without `role="alert"`:
with both, NVDA with Firefox said every message twice (#451). `sb-select`, `sb-menu`,
`sb-context-menu`, `sb-menubar` and `sb-command` highlight a row on `pointermove` and `pointerdown` and
no longer on `pointerover`, `pointerenter` or `mousemove`, so a mouse pointer that rests on the open
list does not take the highlight back when an arrow key scrolls it, or when it opens under the pointer
(#450). The field of `sb-command` has no `aria-activedescendant` until the user types or moves in the
results, so a screen reader announces the field on focus; the first result is still highlighted, and
Enter runs it (#452). Migration: find the region of assertive messages with `[aria-live="assertive"]`
where you used `[role="alert"]` or `getByRole('alert')`; in a test that hovers a row with a dispatched
event, dispatch a `pointermove` with a `movementX`; and find the first result of `sb-command` by its
`aria-selected` before a key was pressed.
