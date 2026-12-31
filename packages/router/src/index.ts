// @statebloom/router: a small, framework-neutral Navigation-API SPA router.
//
// No coupling to any consumer's domain: it knows only URLs, route tables, and a signal primitive
// from `@statebloom/view`. Seven concerns, one flat public surface:
//
//   • location   — parse/build/join/resolve URL pieces (pure string functions).
//   • intercept  — the "should this click / navigate event be handled as an SPA transition?" predicates.
//   • navigator  — three `RouterNavigator` implementations (memory / History API / Navigation API)
//                  behind one interface, plus the interface itself.
//   • match      — a route table (`RouteObject`) matcher: ranked-branch matching, typed-param-key
//                  extraction, and optional per-route Zod param validation (fail-loud posture is the
//                  host's; here a failed schema simply makes the branch not match). Generic over its
//                  dependency-key union so no consumer store name lives in this package.
//   • urlCodec   — the inverse of `match`: a bidirectional codec between a query string and typed
//                  state, with both directions declared at one call site. Zod is the only
//                  validation mechanism, type-only here — a field brings its own schema.
//   • currentMatch — a module-level signal holding the active route match, written by the host's router
//                    loop and read reactively by param accessors / views.
//   • transition  — the route-change accessibility contract: move focus to the new view, speak
//                   the change through the shared `announce()` live region, and write `document.title`.
//                   A host-invoked `createRouteTransition(...).apply(location, meta)`, never a hidden
//                   navigator subscription (see below, and that module's header).
//
//   • startRouter  — the loop that joins them, for a host that needs no policy of its own.
//
// A host composes these: it news up a navigator, defines a `RouteObject<HostDepKey>[]` table, matches
// on each navigation, mounts the matched leaf, and writes `setCurrentMatch`. The package prescribes no
// composition policy (singleton navigator, environment detection, DI binder) — that stays with the host.
export * from './location.js';
export * from './intercept.js';
export * from './navigator.js';
export * from './match.js';
export * from './url-codec.js';
export * from './current-match.js';
export * from './transition.js';
export * from './start-router.js';
