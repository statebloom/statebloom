---
'create-statebloom': minor
---

`create-statebloom` now writes a small styled application (#584): a table of tasks with a filter and
sorting, an edit dialog with a validated form, a save that takes time and can fail, a second page, and a
choice of light, dark or system theme that is there from the first paint. It uses `@statebloom/ui` with
`styles.css`, `@statebloom/router` and `createLocalStore`. `src/server.ts` stands in for your server, and
`src/theme.css` is where your brand's theme goes.

**Breaking:** the project of three small components is no longer the default. Migration: add `--minimal`,
as in `npm create statebloom@latest my-app -- --minimal`. Projects you already made do not change.
