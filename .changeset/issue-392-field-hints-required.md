---
'@statebloom/ui': minor
'@statebloom/view': minor
---

Declarative form fields take a `hint`, shown with the field and added to the control's
`aria-describedby`. `field()` and `fieldA11y()` return `ariaRequired` in `FieldControlBinding`; apply
it as `aria-required` on the control so that `required: true` is announced (#392).
