---
'@statebloom/view': patch
---

A mouse pointer that rests on an open `sb-select`, `sb-menu`, `sb-context-menu`, `sb-menubar` or
`sb-command` no longer takes the highlight back when an arrow key scrolls the list, or when the list
opens under it. Moving the pointer, a press and a tap highlight a row as before (#450). A test that
hovers a row with a dispatched `pointerover` or `pointerenter` dispatches a `pointermove` with a
`movementX` instead.

The assertive region of `announce()` is `aria-live="assertive"` without `role="alert"`: with both, NVDA
with Firefox said every message twice (#451).

The field of `sb-command` has no `aria-activedescendant` until the user types or moves in the results,
so a screen reader announces the field on focus. The first result is still highlighted, and Enter
runs it (#452).
