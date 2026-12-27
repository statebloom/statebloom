---
'@statebloom/view': minor
'@statebloom/ui': minor
---

Every form control has the members of a native one (#560): `value` and `defaultValue`, or `checked` and
`defaultChecked`, and `name`, `form`, `disabled`, `required`, `labels`, `validity`, `validationMessage`,
`willValidate`, `checkValidity()`, `reportValidity()` and `setCustomValidity()`. After a write,
`new FormData(form)` and `form.checkValidity()` are right in the same call, and no event fires. With a
native control you wrote inside the tag, the members read and write that control. `formControl()` from
`@statebloom/view/forms` gives your own element the same members.

`<sb-combobox>` and `<sb-checkbox-group>` are form-associated. `required` works on them and on
`<sb-select>`, `<sb-radio-group>` and `<sb-date-picker>`.

**Breaking:** `FormAssociatedElement` has no `associatedForm` and `serializedFormValue`. Migration: read
`form` and `value`. A subclass with a `value`, `name` or `validity` of its own has to rename it or make it
mean the same as on a native control.

**Breaking:** `<sb-combobox>` renders no hidden input, and the checkboxes in `<sb-checkbox-group>` have no
`name`. The element submits the value under its own `name`. Migration: a selector such as
`input[type="hidden"][name="city"]` becomes `sb-combobox[name="city"]`. A `name` attribute on
`<sb-checkbox>` now wins over `configuration.name`, as on the other controls.

**Breaking:** `<sb-slider>` moves a configured value outside `min` and `max` into the range, and
`<sb-date-picker>` is invalid while its date is outside `min` and `max`.

Fixes: a form reset puts the combobox back to its default, text included, and a combobox inserted again
shows its selected option (#646). Going Back no longer turns a switch or a cleared radio group on again
(#631), and a control ignores a stored state that belongs to another one.
