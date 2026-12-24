---
'@statebloom/view': minor
'@statebloom/ui': minor
---

VoiceOver reads the error of an invalid field when focus returns to it. It leaves out a description that
is a `role="alert"`, so `aria-describedby` now points at a hidden copy of the text and the visible alert
stays as it was (#454).

**Breaking:** the visible error of `sb-input`, `sb-textarea`, `sb-input-otp`, `sb-checkbox`, `sb-switch`,
`sb-date-picker` and `field()`, and the summary of `FormAssociatedElement`, no longer has an `id`; the
hidden copy has it. The summary has `data-validation-summary`. Migration: code or a test that finds the
visible message by its `id` uses `[role="alert"]` instead, and a query by its text can now match two
elements.
