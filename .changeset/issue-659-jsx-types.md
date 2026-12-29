---
'@statebloom/ui': minor
'@statebloom/view': minor
---

JSX types for React 19, Preact and Solid: `@statebloom/ui/jsx/react`, `jsx/preact` and `jsx/solid`, and the same three under `@statebloom/view`. Import one for its types, as `import type {} from '@statebloom/ui/jsx/react'`, and the `sb-*` tags type-check with their attributes, properties and events, so a declaration of your own for them can go. They add nothing to a bundle. Each exports the interface of its tags, such as `ReactUiElements`, for elements registered under another prefix ([#659](https://github.com/statebloom/statebloom/issues/659)).
