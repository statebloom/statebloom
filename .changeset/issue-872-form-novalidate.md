---
'@statebloom/view': minor
---

The `<form>` in the template of a `FormAssociatedElement` needs `novalidate`, and a development build reports
one without it (SB412, #872). Without it the browser refused the next submit while an error showed, so a user
who fixed a password confirmation by retyping the password could not submit. Write
`<form novalidate @submit=${this.handleSubmit}>`, and check in `parseDraft` what native attributes such as
`required` refused. `<sb-declarative-form>` already did this.
