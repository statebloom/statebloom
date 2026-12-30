---
'@statebloom/view': patch
'@statebloom/ui': patch
'create-statebloom': patch
'@statebloom/lint-preset': patch
---

`custom-elements.json` and `web-types.json` of `@statebloom/view` and `@statebloom/ui` are now generated from the element sources, and `check:generated` fails when they drift. The generated files add what the hand-written ones had left out: the `name` attribute of `sb-input`, `sb-textarea`, `sb-slider`, `sb-date-picker` and `sb-otp-input` (and of `sb-select`), the `:state()` names in `cssStates`, and the `var(--…)` reads of each element in `cssProperties`. Property descriptions now come from the doc comment on the accessor. The scaffold no longer points at a `hello-view.ts` that does not exist, the scaffold README names the check that exists (`pnpm run check:create-statebloom-nobuild`), and the lint-preset README no longer says the justfile sets `PATH` or names scripts of another repository. The prose check now also fails when a shipped doc names a file or a `just` recipe the repository does not have.
