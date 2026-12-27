---
'@statebloom/ui': patch
---

The `dark` theme's `neutral` tone now sits on the same lightness ladder as the other dark tones, so
a `primary` `button()` with `tone: 'neutral'` is a light fill with dark text instead of a mid-gray
fill at about 2.4:1 against `surface`, and the default `badge()` is a dark tinted chip instead of a
near-white pill. Changed in `dark` (and in `system` when the OS prefers dark): `--sb-neutral-soft`,
`--sb-neutral-soft-border`, `--sb-neutral-soft-text`, `--sb-neutral-strong`, `--sb-neutral-strong-hover` and
`--sb-neutral-contrast`. The dark `info` family (`--sb-info-soft`, `--sb-info-soft-border`,
`--sb-info-soft-text`, `--sb-info-strong`, `--sb-info-strong-hover`) uses hue 245 again, as it does in the
light and high-contrast themes, instead of 220 (#82).
