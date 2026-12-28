---
'@statebloom/ui': minor
---

**Breaking:** the design token `accent.strong-fg` is removed: its custom property
`--accent-strong-fg`, its Tailwind bridge `--color-accent-strong-fg` (the `*-accent-strong-fg`
utilities, such as `text-accent-strong-fg`) and its declaration in `themes/catppuccin.css`. It held
the same colour as `accent.contrast` in every theme. Migration: replace `--accent-strong-fg` with
`--sb-accent-contrast` and `*-accent-strong-fg` classes with `*-accent-contrast` (#207).
