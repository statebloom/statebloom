---
'@statebloom/ui': minor
'@statebloom/view': minor
---

The modal scrim behind `dialog()` and `drawer()` (`OverlayElement`) is `backdrop:bg-overlay`, the
per-theme `--sb-overlay` token, instead of a fixed 40% black: 45% near-black in the light themes, 70%
black in dark and 80% in dark-high-contrast. New tokens: `--sb-focus-ring-width` (2px), which every
focus ring and focus outline now reads through the bridged `ring-focus` and `outline-focus`
utilities; `--sb-icon-stroke` (2), which `icon()` reads through `stroke-icon` (`iconClass()` adds it;
the `<svg>` keeps `stroke-width="2"` for a page without the stylesheet); the container breakpoints
`--container-sb-sm` (26rem), `--container-sb-md` (40rem) and `--container-sb-lg` (48rem), used as
`@sb-sm:`, `@sb-md:` and `@sb-lg:` in place of `@min-[26rem]:`, `@min-[40rem]:` and
`@min-[48rem]:`; and `--transition-duration-base` (200ms) and `--transition-duration-slow` (300ms),
the values `MOTION_DURATION_BASE` and `MOTION_DURATION_SLOW` already used.
`@statebloom/ui/merge` registers the new utilities.

**Breaking:** a host that supplies its own `@theme` instead of `@statebloom/ui/tokens.css` gets no
focus-ring width and no container reflow until it defines the new keys. Migration: add
`--ring-width-focus`, `--outline-width-focus` and `--stroke-width-icon` (for example
`var(--sb-focus-ring-width)` and `var(--sb-icon-stroke)` with those two set on `:root`) to its
`@theme inline`, and `--container-sb-sm: 26rem`, `--container-sb-md: 40rem` and
`--container-sb-lg: 48rem` to its `@theme` (#86).
