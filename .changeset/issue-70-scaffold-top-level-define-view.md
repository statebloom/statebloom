---
'create-statebloom': patch
'@statebloom/vite-plugin': patch
'@statebloom/view': patch
---

The scaffold now defines each component as a top-level `const X = defineView({ tag: … })` (`HelloCounter`, `RenameTitle`, `TodoView`) instead of a `defineX(tag)` factory typed as `CustomElementConstructor`. Importing the module registers the element, `ElementOf<typeof X>` keeps the props and events types, and `@statebloom/vite-plugin` makes each module its own hot-reload boundary, so a new component needs no entry in `app.ts`'s accept list. The `defineView` API example in the view API reference no longer says the factory is idempotent: a second `defineView` call for the same tag is a registration collision (SB102) (#70).
