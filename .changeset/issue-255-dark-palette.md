---
'@statebloom/ui': minor
---

The `dark` theme (and `system` when the OS prefers dark) has its own palette instead of one that
looked like Catppuccin Mocha. Surfaces, borders and text are a neutral grey-blue; `--sb-accent-*`, and
the focus ring that follows it, use the light theme's teal hue instead of blue; and the `success`,
`warning`, `danger` and `info` fills are darker and less pastel. Token names are unchanged, as are
the `dark-high-contrast` theme and the Catppuccin flavors. If you copied a dark value, for example
`--sb-app-bg` into a brand accent's `--sb-accent-contrast`, copy the new one (#255).
