---
'@statebloom/view': patch
---

Fixed: a published form element, such as `<sb-input>`, threw "this.attachInternals is not a function" when
it was shown in happy-dom. Tests that run there can now render it (#584). It answers for its value and
its constraints there; submitting it with a form and `:state()` still need a browser.
