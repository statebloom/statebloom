---
'@statebloom/ui': minor
'@statebloom/view': minor
---

**Breaking:** the text field of `sb-command` draws its border with `--sb-border-control` in place of
`--sb-border`, as the other fields do (#443), and the line of `resizableHandleClass()` is
`--sb-border-control` in place of `--sb-border-strong`, and `--sb-accent-strong` under the pointer (#444). The
marks that show where the keyboard is, and the edge of the command field, now have at least 3:1
contrast in every theme (WCAG 1.4.11). A highlighted row of `menuItemClass()`, `selectItemClass()`,
`sb-combobox` and `sb-command` keeps its tint and gains a one-pixel inset outline in `--sb-focus-ring`
(#442). Forced colors look as before. Migration: a stylesheet that sets `--sb-border` on `sb-command` to
color its field, or `--sb-border-strong` on a resizable handle to color its line, sets
`--sb-border-control` there.
