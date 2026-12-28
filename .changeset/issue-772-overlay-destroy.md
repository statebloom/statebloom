---
'@statebloom/ui': patch
---

`destroy()` of `dialog()`, `alertDialog()` and `drawer()` disconnects the templates in the body and the actions.
A `ref` callback in them is called with `undefined`, and directives such as `until` stop. `update()` after
`destroy()` does nothing (#772).
