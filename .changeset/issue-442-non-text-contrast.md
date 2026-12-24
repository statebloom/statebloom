---
'@statebloom/ui': minor
'@statebloom/view': minor
---

**Breaking:** the text field of `sb-command` draws its border with `--border-control` in place of
`--border`, as the other fields do (#443), and the line of `resizableHandleClass()` is
`--border-control` in place of `--border-strong`, and `--accent-strong` under the pointer (#444). The
marks that show where the keyboard is, and the edge of the command field, now have at least 3:1
contrast in every theme (WCAG 1.4.11). A highlighted row of `menuItemClass()`, `selectItemClass()`,
`sb-combobox` and `sb-command` keeps its tint and gains a one-pixel inset outline in `--focus-ring`
(#442). Forced colors look as before. Migration: a stylesheet that sets `--border` on `sb-command` to
color its field, or `--border-strong` on a resizable handle to color its line, sets
`--border-control` there.
