---
'@statebloom/ui': patch
---

The `dark` theme's `neutral` tone now sits on the same lightness ladder as the other dark tones, so
a `primary` `button()` with `tone: 'neutral'` is a light fill with dark text instead of a mid-gray
fill at about 2.4:1 against `surface`, and the default `badge()` is a dark tinted chip instead of a
near-white pill. Changed in `dark` (and in `system` when the OS prefers dark): `--neutral-soft`,
`--neutral-soft-border`, `--neutral-soft-text`, `--neutral-strong`, `--neutral-strong-hover` and
`--neutral-contrast`. The dark `info` family (`--info-soft`, `--info-soft-border`,
`--info-soft-text`, `--info-strong`, `--info-strong-hover`) uses hue 245 again, as it does in the
light and high-contrast themes, instead of 220 (#82).
