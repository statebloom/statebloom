---
'@statebloom/view': minor
'@statebloom/ui': minor
---

**Breaking:** `FormAssociatedElement.disabled` is now public and reads and writes the `disabled`
attribute. In a subclass, `this.disabled` no longer includes a disabled `<fieldset>`. Migration: use
`this.isDisabled()` where you mean whether the element is disabled. Setting `disabled` from
JavaScript on `<sb-checkbox>`, `<sb-switch>`, `<sb-input>`, `<sb-textarea>`, `<sb-input-otp>` or
`<sb-declarative-form>` now disables the control and leaves it out of the form's data. (#548)
