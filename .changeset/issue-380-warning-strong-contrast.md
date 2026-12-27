---
'@statebloom/ui': patch
---

`--sb-warning-strong` and `--sb-warning-strong-hover` are darker in the light and Catppuccin Latte themes,
so warning fills reach 3:1 against `--sb-surface-muted`. Latte's `--sb-warning-contrast` is now light
(base), as on its other tone fills. `progress({ tone: 'warning' })` paints with `--sb-warning-strong`,
like the other tones (#380).
