# router-demo

A minimal, runnable demonstration of [`@statebloom/router`](../../packages/router). It shows the
whole router loop with **no domain coupling** (no stores, no framework, no application type):

- news up an in-memory `RouterNavigator` (`createMemoryNavigator`);
- defines a two-route table typed with the demo's _own_ `DemoDepKey` union, showing the router
  package names none of a consumer's dependency keys (the `RouteObject<TDepKey>` generic);
- matches URLs with `matchRoutes`, including a `:thingId` route guarded by a Zod `paramsSchema` whose
  numeric-only rule makes an invalid id fall through to the `*` catch-all;
- drives push + back navigation and publishes the active match into the shared `currentMatch` signal.

See `src/router-demo.ts` for the ~60-line walkthrough and `src/router-demo.test.ts` for it exercised
end to end.

`src/router-shell.ts` runs the same table in a page: it renders each route's view into `<main>`
with `@statebloom/view`, intercepts same-origin link clicks, and calls `createRouteTransition` after
each render, so focus moves to the new heading, the page is announced and `document.title` is set. A
query-only change leaves focus where it is. `src/router-shell.test.ts` checks this in happy-dom. The
docs site's [Routing guide](https://docs.statebloom.dev/routing/) walks through both files.

```bash
pnpm -C examples/router-demo test    # run the demo's assertions
pnpm -C examples/router-demo build   # type-check + emit
```
