---
'@statebloom/ui': patch
'@statebloom/view': patch
---

Text-entry controls are 16px below the `md` breakpoint, so iOS Safari no longer zooms the page when
one is focused. `sb-input` (with or without an addon), `sb-otp-input`'s input, `sb-textarea`, the
`sb-date-picker` trigger and entry inputs, the inputs of `sb-combobox` and `sb-command`, and `formClasses.input`, `select` and
`textarea` use `text-base md:text-sm`; from `md` up they stay 14px. The regenerated `styles.css`
adds the `md:text-sm` rule. A `class` override that sets its own text size replaces the narrow-viewport
size. (#55)
