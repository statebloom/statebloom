---
'@statebloom/view': minor
'@statebloom/lint-preset': minor
'create-statebloom': patch
---

`RovingTabindexController` takes an `onActivate(index, item)` option. It runs when Enter or Space is pressed on an item (once per press, not on key repeat) and cancels the key's default, so a list that selects on click can select from the keyboard too. A key pressed in a control nested inside an item, or with Ctrl, Meta or Alt held, does not activate it; without the option, Enter and Space are left alone as before.

`@statebloom/lint-preset` adds the `click-on-non-interactive` ast-grep rule (warning). It reports an `@click` in an `html`/`raw` template on an element that is not natively interactive and has no `role`, `tabindex`, `href` or key handler in its tag. The `create-statebloom` scaffold runs it with `ast-grep scan src`, and its README lists it.
