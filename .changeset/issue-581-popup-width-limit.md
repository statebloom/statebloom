---
'@statebloom/view': patch
'@statebloom/ui': patch
---

Fixes popups that were wider than the screen, where the last columns of the calendar of `sb-date-picker`
could not be reached on a phone with 200% text (WCAG 1.4.4). A popup anchored by `AnchorController`
now gets a `max-width` that keeps it inside the viewport, also when its own `min-width` is larger.
Content that does not wrap scrolls inside the popup. This holds for menus, popovers, tooltips, selects,
comboboxes and the calendar.
