---
'@statebloom/ui': minor
---

`tokens.css` adds a `dark-high-contrast` theme: `data-theme="dark-high-contrast"`, and what
`system` (or no `data-theme`) picks when the OS asks for both `prefers-color-scheme: dark` and
`prefers-contrast: more`. Those users used to get the light `high-contrast` page. `--sb-focus-ring`
is now `var(--sb-accent-strong)` in every theme, so overriding the accent moves the focus ring with
it; it was a copy of the shipped accent value before. `variants.css` replaces Tailwind's `dark`
variant with one that follows `data-theme` (`dark`, `dark-high-contrast` and the Catppuccin dark
flavors) and the OS preference under `system`, where Tailwind's own `dark:` followed only the OS.
The README has a brand-accent recipe listing the seven `--sb-accent-*` properties to set per mode
(#80).
