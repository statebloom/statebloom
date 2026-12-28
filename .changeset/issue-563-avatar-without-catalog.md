---
'@statebloom/ui': patch
'@statebloom/view': minor
---

`sb-avatar` no longer needs a registered `User` icon. It draws your `User` icon when `registerIcons`
has one, and else a small glyph of its own, so it works from plain HTML and no longer throws SB402.
`@statebloom/view/element` adds `hasIcon(name)`, which tells an element whether the catalog has an
icon. Issue 563.
