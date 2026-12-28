---
'@statebloom/ui': patch
---

`<sb-declarative-form>` no longer hands the browser a password, one-time code or card value as
restorable state after a later `fields` leaves its field out. The element now remembers every name that
was marked as a secret for as long as it lives, also when a later field with that name has no secret
`autocomplete` token. Such a field is not restored. A value that a stored state put into a field before
`fields` first marked it goes back to its `initialValues` entry.
