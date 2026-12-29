---
'@statebloom/view': minor
'@statebloom/ui': minor
'create-statebloom': patch
---

**Breaking:** `<sb-accordion>`, `<sb-resizable>` and `<sb-tabs>` fire an event of their own in place of `change` (#1027), so a listener on one no longer hears the fields inside it and a form around it sees no change. Writing `value` from code fires nothing. `AccordionChangeDetail` and `ResizableChangeDetail` are gone.

- `<sb-accordion>` fires `open-change` with `{ values }`, typed as `AccordionOpenChangeDetail`.
- `<sb-resizable>` fires `size-change` with `{ value, dragging }`, typed as `ResizableSizeChangeDetail`. `dragging` is `true` while the user drags, and `false` for the end of a drag, a key and a step button.
- `<sb-tabs>` fires `tab-change` with `{ value }`, typed as `TabsTabChangeDetail`. `tabs()` takes `onTabChange` in place of `onChange` and `onInput`.

Migration: rename the listener, and read `event.detail`. To save the size of a pane, act when `dragging` is `false`.
