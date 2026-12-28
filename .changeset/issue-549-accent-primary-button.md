---
'@statebloom/ui': minor
---

**Breaking:** `button()`, `buttonClass()` and `<sb-button>` take a new `tone: 'accent'`, and it is the
default for the `primary` variant, which was `neutral`. A `primary` button with no `tone` now uses
the `--sb-accent-*` tokens, like the submit button of a declarative form. This includes `dialog()` and
`drawer()` actions with no `variant` or `tone`, and the current page in `pagination()`. `outline`,
`ghost` and `subtle` still default to `neutral`. `ButtonTone` has the new member `'accent'`.
Migration: pass `tone: 'neutral'` to keep the grey button (#549).
