---
'@statebloom/ui': minor
---

**New:** classes for layout and text, in `@statebloom/ui/layout.css` and in `styles.css` (#582).

`sb-page`, `sb-stack`, `sb-cluster`, `sb-grid`, `sb-heading`, `sb-text` and `sb-divider` work without
scripts, on any element. `data-gap` and `data-size` take `sm`, `md` and `lg`. With your own Tailwind build,
import the file as `@import '@statebloom/ui/layout.css' layer(components);` so your utilities win.

If your page already uses one of these class names for something else, it now gets these rules from
`styles.css` wherever your own rules leave a property unset.
