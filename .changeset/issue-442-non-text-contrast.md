---
'@statebloom/ui': patch
'@statebloom/view': patch
---

The marks that show where the keyboard is, and the edge of the command field, have at least 3:1
contrast in every theme (WCAG 1.4.11). A highlighted row of `menuItemClass()`, `selectItemClass()`,
`sb-combobox` and `sb-command` keeps its tint and gains a one-pixel inset outline in `--focus-ring`
(#442). The text field of `sb-command` draws its border with `--border-control`, as the other fields
do (#443). The line of `resizableHandleClass()` is `--border-control`, and `--accent-strong` under the
pointer (#444). Forced colors look as before.
