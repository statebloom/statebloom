---
'@statebloom/view': minor
'@statebloom/ui': patch
'@statebloom/testing': minor
'create-statebloom': minor
---

**Breaking:** `statebloom-verify` and a new project check templates with `statebloom-template-check`, from `@statebloom/template-check`, in place of `lit-analyzer`. The old check reported valid attributes and properties of StateBloom elements as unknown, also in the code the scaffold README teaches. The new one hands each binding of an `html` template to the project's own `tsc`, so every documented pattern passes, and a misspelled tag, attribute, property or event or a value of the wrong type fails. Migration: install `@statebloom/template-check`, remove `lit-analyzer`, `ts-lit-plugin` and the `plugins` entry in `tsconfig.json`, and replace `lit-analyzer src` with `statebloom-template-check` in the `lint` script.

- The scaffold uses TypeScript 7. The findings no longer appear in the editor while you type; the VS Code task "Check templates" lists them in the Problems panel.
- A component typed with `ElementOf<typeof View>` needs no `@fires` comment: its events come from the definition.
- **Breaking:** `attribute` in a `defineView` prop takes a lower-case name only. HTML reads attribute names in lower case, so another spelling never matched. Migration: write the name in lower case.
- `@statebloom/view/element` exports the types `TemplateChecks`, `AttributesWithoutProperty` and `templateSurface`, for the check and for an element class written by hand.
