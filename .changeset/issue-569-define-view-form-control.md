---
'@statebloom/view': minor
---

`defineView` can make a form control (#569). `formAssociated: formValue({ default: '' })`, with the new
`formValue` from `@statebloom/view/forms`, gives the element `value`, `defaultValue`, `name`, `disabled`,
`required`, `validity` and the other members of a native control. It submits, resets and validates with
its form, and the browser restores it. `state()` reads and writes the value through `host.field`, which
also fires `input` and `change`, says whether the field is disabled, and takes a constraint. The default
gives the type of the value; one that is neither text nor a number takes a `parse` and a `stringify`.

A view without the option does not load the form code.

Development reports a wrong use of the option (SB312), and a field whose template does not put the label
on its control (SB405).
