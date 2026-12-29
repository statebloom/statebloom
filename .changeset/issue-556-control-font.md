---
'@statebloom/ui': patch
'@statebloom/view': patch
---

With the prebuilt `styles.css` and no reset, the buttons, inputs, selects and textareas that the
packages style now take the font family of their parent instead of the browser's default. This covers
`button()` and `buttonClass()`, `<sb-input>`, `<sb-textarea>`, `<sb-otp-input>`, `<sb-date-picker>`,
the declarative form, `formClasses`, `<sb-combobox>`, `<sb-command>` and the overlay close button
(#556).
