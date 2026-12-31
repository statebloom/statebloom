---
'@statebloom/template-check': minor
'@statebloom/lint-preset': minor
'@statebloom/view': minor
'@statebloom/testing': minor
'create-statebloom': minor
---

**Breaking:** the check of `html` templates is a package of its own, `@statebloom/template-check`, with the command `statebloom-template-check` (#694). `@statebloom/lint-preset` keeps the lint rules and no longer has a command. Migration: install `@statebloom/template-check`, write `statebloom-template-check` for `statebloom-templates` in scripts, and `statebloom-template-check-ignore` for `statebloom-templates-ignore` in comments.

- `${count}` in a text or an attribute, where `count` is a signal, is reported as `bare-signal-read` with the code SB201, also when the signal is imported or comes from an object.
- An element made with `defineView({ tag })` at the top level of a module needs no entry on `HTMLElementTagNameMap`. The check reads its attributes, properties and events off the definition. An entry you wrote is still used.
- `--json` prints the findings as one JSON document.
- The check runs on TypeScript 5.9, 6.0 and 7.1.
- `TemplateChecks` in `@statebloom/view/element` has the members `child` and `read`, so the check needs the `@statebloom/view` released with it.
