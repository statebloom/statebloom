---
'@statebloom/ui': patch
---

Pushing a configuration that changes only `disabled` or `value` to `<sb-checkbox>` or `<sb-switch>`
no longer discards the user's choice. Before, such a push put the control back to the configured
`checked` (and `indeterminate`) state, so disabling a control while saving could undo a click. The
choice is now kept, the submitted value and `required` validity follow the new configuration, and a
form reset still returns to the configured state. A changed `checked` or `indeterminate` still
replaces the current state. (#521)
