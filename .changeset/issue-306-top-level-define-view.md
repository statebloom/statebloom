---
'@statebloom/vite-plugin': patch
---

The plugin finds a top-level `defineView` call by parsing the module, not with a regular expression (#306). A module whose only call is in a function, and which shows `defineView(` at the start of a line in a comment or a string, kept the old template after an edit. The update now goes on to the module that calls the function. A view declared after another binding, as in `const TAG = 'x-y', View = defineView({ tag: TAG })`, now updates in place. A line with very many spaces no longer slows the dev server down.
