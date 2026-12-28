---
'@statebloom/view': minor
'@statebloom/ui': patch
---

When a field with an error leaves the `fields` of `<sb-declarative-form>`, its error goes too (#882). The
summary kept it, and the element stayed invalid, so the browser refused to submit a form around it. The
errors of the other fields stay.

A subclass of `FormAssociatedElement` whose fields come and go calls the new protected
`dropFieldErrors(fields)` for the names that left.
