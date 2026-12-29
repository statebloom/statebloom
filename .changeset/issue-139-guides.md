---
'@statebloom/view': patch
'create-statebloom': patch
---

The agent skill's "What the framework handles for you" table links the docs site's new Data store, Routing and Testing components guides for its data store, routing and component tests rows; the component tests row's example is now the scaffold's `src/hello-counter.test.ts` (#139). A scaffolded project gains `src/app.test.ts`, which checks that `<sb-todo-view>` renders the store, and a conflict test in `src/todo-store.test.ts`; `src/hello-counter.test.ts` waits for each render with `settle()`.
