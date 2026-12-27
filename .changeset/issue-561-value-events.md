---
'@statebloom/view': minor
'@statebloom/ui': minor
---

Every value control fires the browser's `input` and `change` from its tag (#561), after its value, form
value and validity are updated, so autosave, dirty tracking and HTMX triggers on a `<form>` hear it.
`input` is an `InputEvent`; `change` comes when the value is committed. This covers `<sb-switch>`,
`<sb-checkbox>`, `<sb-checkbox-group>`, `<sb-slider>`, `<sb-date-picker>`, `<sb-input>`,
`<sb-textarea>`, `<sb-input-otp>`, `<sb-tabs>`, `<sb-combobox>`, `<sb-select>`, `<sb-radio-group>`,
`<sb-toggle>`, `<sb-toggle-group>`, `<sb-accordion>` and `<sb-resizable>`. Writing a value from code, a
form reset and a restore fire nothing. Text that only filters a combobox or a command list, and an
unfinished date, fire nothing either.

**Breaking:** select, radio group, toggle, toggle group, accordion and resizable no longer fire a
`CustomEvent` named `change`, and the `SelectChangeDetail`, `RadioGroupChangeDetail`,
`ToggleChangeDetail`, `ToggleGroupChangeDetail`, `AccordionChangeDetail` and `ResizableChangeDetail`
types are gone. Migration: read `value`, `values` or `pressed` from `event.target`. A listener on an
accordion or a resizable also hears `change` from fields inside it, so check `event.target`.

**Breaking:** `<sb-checkbox-group>` fires no `items-change`, and `CheckboxGroupItemsChangeDetail` is gone.
Migration: listen for `change` and read `value`, or use `configuration.onChange` for the items.

**Breaking:** `<sb-slider>`, `<sb-date-picker>` and `<sb-combobox>` no longer call `onChange` on a form
reset or a restore. Migration: a host that keeps the value in its `configuration` listens for the form's
`reset` event.

`<sb-resizable>` no longer fires `change` when its `value` is written from code. `<sb-radio-group>` fires
nothing when the user picks the radio that is already selected. `<sb-tabs>` has a `value`, and shows
the tab the user picks until the next `configuration`.

`@statebloom/view/forms` exports `reportInput()`, `reportChange()` and `reportChoice()`, which fire these
events from an element of your own.
