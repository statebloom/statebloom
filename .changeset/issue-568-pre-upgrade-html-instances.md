---
'@statebloom/view': patch
'@statebloom/ui': patch
---

`pre-upgrade.css` now keeps room for every element written in HTML with its content in the markup:
`sb-callout`, `sb-empty-state`, `sb-error-state`, `sb-item`, `sb-pagination`, `sb-sync-status`,
`sb-resizable`, a skeleton with `root-class`, a `textarea` with `rows`, a typed date field, a narrow
`sb-app-shell` and an accordion with no `value`. In an accordion with a `value`, write `hidden` on the
closed panels. Content that a script sets still has no room, and the README says how to reserve it.
`PreUpgradeRule` has an optional `below`, a container width.
