---
'@statebloom/view': patch
'@statebloom/ui': patch
---

A `sb-resizable` pane that scrolls is a Tab stop while its content does not fit, so the keyboard can
scroll it in every browser; Safari gives a scrolling box no Tab stop of its own. It takes
`role="group"` when it has no role, and `resizablePaneClass()` draws its focus ring. `sb-popover`
content that scrolls sideways, or grows while it is open, is now a Tab stop too (#411).
