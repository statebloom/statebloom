---
'@statebloom/ui': patch
'@statebloom/view': minor
---

No element of `@statebloom/ui` needs an icon catalog any more. `sb-avatar` (`User`) and
`sb-date-picker` (`Calendar`, `ArrowLeft`, `ArrowRight`) draw your icon when `registerIcons` has one,
and else a glyph of their own, so they work from plain HTML and no longer throw SB402. The built-in
arrows mirror in right-to-left pages. `@statebloom/view/element` adds
`iconWithFallback(name, fallback, options)` for an element that brings its own glyph. Issue 563.
