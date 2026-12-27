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

**Breaking:** these elements have no `configuration` property, and their `…Configuration` types are gone.
Migration: set each option as an attribute or a property, or call the function. `class` is `root-class`
on the tag and stays `class` in the function. A callback is a listener for `input` or `change`, or
`onInput` and `onChange` of the function, which receive the value and the event.

**Breaking:** `value` drives a field and `defaultValue` starts it; `controlled` is gone. Migration: a
`value` meant as a starting value becomes `defaultValue` (the `value` attribute in HTML), and
`controlled: true` goes.

**Breaking:** these elements no longer extend `FormAssociatedElement`: `isDirty`, `resetDraft()`,
`readOnly`, `:state(dirty|loading|readonly)` and `messages` are gone from them.

**Breaking:** `defineDeclarativeForm()` takes no `inputTag` and `textareaTag`. The form uses the tag each
element is registered under.

`FormAssociatedElement` gives the error and the invalid state to a published field such as `<sb-input>`
inside the form through its `describedby` and `invalid` options.
