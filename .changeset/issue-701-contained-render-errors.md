---
'@statebloom/view': minor
'@statebloom/testing': minor
---

**Breaking:** an error in `template()` or `state()` of a `defineView` element, or in a controller during an
update, stays in the element (#701). The `set()` or `requestUpdate()` that caused the update returns, the other
elements update, and the next change of what the template read tries again. The element shows the new option
`fallback(error, inputs)` of `defineView`, or nothing. Every build logs the error with its tag (SB107), and the
new `onRenderError(handler)` gives it to the application's error reporting. `mount()`, `mountElement()`,
`unmount()` and `cleanup()` of `@statebloom/testing` throw what a mounted element contained. Migration: replace a
`try` around the write with a `fallback` and `onRenderError()`; a test of a `fallback` appends the element
itself instead of calling `mount()`.
