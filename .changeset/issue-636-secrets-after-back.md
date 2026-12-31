---
'@statebloom/ui': patch
'@statebloom/view': patch
---

Passwords, one-time codes and card numbers are empty after the user goes Back. Chromium filled them in
again in `<sb-input>`, `<sb-textarea>`, `<sb-otp-input>`, the text fields of `<sb-date-picker>` and
`<sb-declarative-form>`, while the form submitted an empty value. A text field now always shows what the
form submits.

Chromium and Firefox still write a submitted value to their session files on disk. Set
`autocomplete="off"` on a form with secret fields to keep it out. Chromium and WebKit then do
not restore the other fields of that form either.

`<sb-declarative-form>` sets that attribute on the form it renders once it has had a secret field. It then
hands its values to the browser only while it has a `name` and a form around it submits them.

A control you write inside `<sb-input>` or `<sb-textarea>` behaves as in plain HTML. The README lists what
each browser fills in again.

An element made with `formControl()` can override `pageShown()`, which runs once the browser has filled in
the page. A class with a `connectedCallback` of its own calls `super.connectedCallback()`.
