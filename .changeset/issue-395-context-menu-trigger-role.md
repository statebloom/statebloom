---
'@statebloom/view': minor
'@statebloom/ui': minor
---

**Breaking:** `sb-context-menu` adds `role="button"` only to a plain trigger, such as a `<div>` or
`<span>` with no role and no control inside. Any other trigger, such as a table row or a card with
links or buttons in it, keeps its role and its contents stay available to assistive technology. It gets
`aria-haspopup` and `aria-expanded` only where its role allows them. Every trigger now has
`data-context-menu-open` while its menu is open, and `contextMenuTriggerClass()` uses it for the open
look (#395). Migration: style an open trigger with `[data-context-menu-open]` instead of
`[aria-expanded='true']`, and give a trigger that keeps its role a visible menu button that calls
`show()`.
