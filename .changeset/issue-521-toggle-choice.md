---
'@statebloom/ui': patch
---

Writing only `disabled` or `value` on `<sb-checkbox>` or `<sb-switch>` no longer discards the user's
choice. Before, such a write put the control back to its first `checked` (and `indeterminate`) state,
so disabling a control while saving could undo a click. The choice is now kept, the submitted value and
`required` validity follow the new options, and a form reset still returns to the default. A changed `checked` or `indeterminate` still
replaces the current state. (#521)
