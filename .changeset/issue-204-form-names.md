---
'@statebloom/view': minor
'@statebloom/ui': minor
'@statebloom/lint-preset': minor
---

**Breaking:** `defineFormElement` is removed from `@statebloom/view/forms`, and the `type` of a `DeclarativeFormElement` `kind: 'input'` field replaces its `inputMode`. `defineFormElement` was an alias of `defineElement`; `inputMode` selected the input's `type=` while `inputmode` set the real attribute, which read as a typo of each other. `inputmode` keeps its name. Migration: call `defineElement(tag, Class)` (from `@statebloom/view`) where you called `defineFormElement`, and write `type: 'email'` where a field had `inputMode: 'email'`; a field that still passes `inputMode` no longer typechecks. The `custom-element-registration` and `no-bare-custom-element-define` rules no longer name `defineFormElement` (#204).
