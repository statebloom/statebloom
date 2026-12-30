---
'@statebloom/vite-plugin': minor
'create-statebloom': patch
---

**Breaking:** editing a module that calls `defineView` at top level and also exports module-scope state, such as `export const count = signal(0)`, reloads the page instead of updating in place, so the component and the modules importing that state never hold different instances. The dev server logs the exports that caused the reload. Components, tag constants and functions that use no such state stay hot (#306). Migration: move shared state into its own module to keep in-place updates.
