---
'@statebloom/view': minor
'@statebloom/ui': minor
---

**Breaking:** host state is exposed as custom states instead of `data-*` attributes (#495). The
form elements built on `FormAssociatedElement` expose `:state(loading)`, `:state(readonly)` and
`:state(dirty)` in place of `data-loading`, `data-readonly` and `data-dirty`. `sb-resizable` exposes
`:state(collapsed)` in place of `data-collapsed`, and `:state(horizontal)` in place of
`data-orientation` (a vertical separator has no state). Both gain `hasCustomState(name)`.
`resizableClass()` and `resizableGutterClass()` use these states, and `variants.css` adds
`state-horizontal`, `state-collapsed`, `state-loading`, `state-readonly` and `state-dirty`.
`data-filtered` on table headers and `data-toast-persistent` on toasts are now bare attributes with
an empty value instead of `"true"`.

Migration: replace `[data-loading]` with `:state(loading)` (likewise `readonly`, `dirty` and
`collapsed`), `[data-orientation="horizontal"]` with `:state(horizontal)` and
`[data-orientation="vertical"]` with `:not(:state(horizontal))`. Replace `[data-filtered="true"]`
and `[data-toast-persistent="true"]` with `[data-filtered]` and `[data-toast-persistent]`. A
Tailwind build that uses `resizableClass()` must import `@statebloom/ui/variants.css`.
