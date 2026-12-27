---
'@statebloom/view': minor
'@statebloom/ui': minor
---

`<sb-input>` and `<sb-textarea>` work from HTML alone (#562). Write the native field inside the tag, and
the element styles it and adds the hint and the error:
`<sb-input hint="We never share it"><label>Email <input name="email" type="email"></label></sb-input>`.
Or write attributes, and the element renders the field:
`<sb-input label="Email" name="email" type="email"></sb-input>`. `input()` and `textarea()` are the typed
functions for lit templates. `labelledby`, `describedby`, `autofocus` and an outside `<label for>` reach
the field.

`<sb-checkbox>` works the same way, around your own `<input type="checkbox">` or with attributes, and
`<sb-checkbox-group>` takes attributes and the property `items`. `checkbox()` and `checkboxGroup()` are
their functions.

`<sb-slider>` takes your own `<input type="range">` or attributes, with `mode="range"` for two thumbs and
the pair `value-lower` and `value-upper`. `<sb-date-picker>` takes attributes, with `value-start` and
`value-end` for a range, and has a `hint`. `slider()` and `datePicker()` are their functions.

`<sb-input-otp>` and `<sb-declarative-form>` take attributes and properties, and `inputOtp()` and
`declarativeForm()` are their functions. The labels of the form's buttons, `hide-cancel`, `disabled` and
`readonly` are attributes.

`declaredOptions(declaration, Base)` from `@statebloom/view/element` gives an element with a base class of its
own, such as a `FormAssociatedElement`, declared options and events.

**Breaking:** these elements have no `configuration` property, and their `…Configuration` types are gone.
Migration: set each option as an attribute or a property, or call the function. `class` is `root-class`
on the tag and stays `class` in the function. A callback is a listener for `input` or `change`, or
`onInput` and `onChange` of the function, which receive the value and the event.

**Breaking:** `value` drives a field and `defaultValue` starts it; `controlled` is gone. Migration: a
`value` meant as a starting value becomes `defaultValue` (the `value` attribute in HTML), and
`controlled: true` goes.

**Breaking:** only the declarative form still extends `FormAssociatedElement`: `isDirty`, `resetDraft()`,
`readOnly` and `:state(dirty|loading|readonly)` are gone from the others, and `messages` from those without
text of their own (`sb-input`, `sb-textarea` and `sb-input-otp`).

**Breaking:** `defineDeclarativeForm()` takes no `inputTag` and `textareaTag`. The form uses the tag each
element is registered under.

`FormAssociatedElement` gives the error and the invalid state to a published field such as `<sb-input>`
inside the form through its `describedby` and `invalid` options.

**Breaking:** `checkboxGroup()` returns a template and has no `update()` and `destroy()`. Migration: put it
in a lit template and pass `value`, the array of checked values, or create an `<sb-checkbox-group>`.
`onChange` receives the checked values, not the items. `checked` of an item is only its default.
`<sb-checkbox-group>` renders its own boxes, not `<sb-checkbox>` tags.

"Select all" in a checkbox group no longer fires `input` and `change` when every item is disabled.

A switch, a checkbox, a radio card and a segmented control that take over markup already on the page no
longer fade in from another look.

**Breaking:** a slider for a range needs `mode: 'range'`; a pair as `value` no longer turns it on.
`onChange` of `slider()` runs when a thumb is let go or a key moved it, and `onInput` while it moves.
`ariaLabel`, `ariaLabelledby` and `id` are gone. Migration: `label` with `hideLabel`, `labelledby`, and an
`id` on the tag.

**Breaking:** the value of a date range is the pair `[start, end]`, and `['', '']` for none, in place of
`{ start, end }` and `null`; so is the `range` of a preset. `describedBy` is `describedby`, and `id` goes on
the tag. The picker closes its calendar before it reports a choice, and reports none when the same date is
picked again.

**Breaking:** on the declarative form `onCommit` is `commit`, `onCommitError` is `commitError` and `content` is
`body`. `onCancel` and `onDraftChange` are the events `form-cancel` and `draft-change`, or `onFormCancel` and
`onDraftChange` of `declarativeForm()`. `draft-change` does not fire for values written from code.
`DeclarativeFormConfiguration` is gone.

**Breaking:** `FormAssociatedElement` has no `configuration` property and no `configurationIdentity()`. Migration:
give the subclass properties of its own and call the protected `configure(data)` from them. The first call
builds the draft and later ones keep it; use `rebaseDraft()` or `setDraft()` to replace it.
`DEFAULT_INPUT_OTP_LENGTH` is gone; the default length is still 6.
