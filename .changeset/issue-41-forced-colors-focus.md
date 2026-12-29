---
'@statebloom/ui': patch
'@statebloom/view': patch
---

Focused controls keep a visible focus outline under forced colors (Windows High Contrast). The class strings of the input, textarea, button, checkbox, switch, slider, date picker, breadcrumb, accordion, select, menu triggers, radio card, segmented control, resizable handle and OTP input in `@statebloom/ui`, and of the combobox, command palette input, skip link and the form primitives in `@statebloom/view`, use `focus:outline-hidden` / `focus-visible:outline-hidden` in place of `outline-none`. In normal rendering nothing changes; under `forced-colors: active` the control now draws a 2px system-colored outline where it previously drew nothing, because forced colors remove the `ring-*` box-shadow. The prebuilt `styles.css` carries the new utilities. A consumer `class` that adds `outline-none` to one of these controls removes the outline again (#41).
