# @statebloom/router

A small, framework-neutral Navigation-API SPA router. It knows only URLs, route tables, and a
signal primitive, with no coupling to any consumer's domain: no i18n, no store names and no
application type crosses this boundary.

It is deliberately un-opinionated about composition: it gives you the matcher, the navigator
implementations, and the active-match signal, and leaves _how you wire them_ (singleton navigator,
environment detection, dependency-injection binder) entirely to the host.

## Start the router

```ts
const stop = startRouter({
  navigator: createHistoryNavigator(),
  container: document.querySelector('main')!,
  routes: [
    { path: '/', mount: mountHome },
    { path: '/settings', lazy: () => import('./settings-page.js') },
  ],
  loadError: mountLoadError,
  title: (match) => (match?.route.path === '/settings' ? 'Settings' : 'Home'),
});
```

`startRouter` matches each location, mounts the route's view, moves focus, announces the page, sets
`document.title` and follows clicks on same-origin links. A `lazy` route names a module that exports
`mount`; the old view stays until it has loaded, and the scroll position is restored after that. The
parts below stay exported for a loop of your own. The
[Routing guide](https://docs.statebloom.dev/routing/) shows both.

## Without JavaScript, and deep links

Script draws every route, so the server answers each address with the same `index.html`. A visitor
without JavaScript gets what that file holds, at every address, and no view. Put a `<noscript>`
message in it, as the scaffold does.

A deep link such as `/summary`, opened or reloaded, asks the server for that path, and no file has it.
With or without JavaScript, the host must answer it with `index.html` and status 200, and serve the
files that exist as they are. For the hosts the scaffold names:

- **Cloudflare Pages** does this without a rule, as long as the build output has no top-level
  `404.html`. The scaffold writes none.
- **Netlify** needs a rule, which the scaffold does not ship. Add `public/_redirects` with the line
  `/*  /index.html  200`.

Vite's dev and preview servers answer deep links by themselves, so they do not show a missing rule.

## Seven concerns, one flat public surface

| Concern        | Exports                                                                                                                                                                    | For                                                                                                                                        |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `location`     | `parsePath`, `createPath`, `joinPaths`, `stripBasename`, `resolveTo`, `Location`, `To`                                                                                     | Pure string functions that parse, build, join, and resolve the pieces of a URL. No DOM.                                                    |
| `intercept`    | `shouldHandleLinkClick`, `shouldInterceptNavigateEvent`                                                                                                                    | The two predicates that decide whether a link click / a `navigate` event should be handled as an in-app (SPA) transition.                  |
| `navigator`    | `createMemoryNavigator`, `createHistoryNavigator`, `createNavigationApiNavigator`, `RouterNavigator`, `NavigateOptions`                                                    | Three interchangeable `RouterNavigator` implementations behind one interface — in-memory (tests), the History API, and the Navigation API. |
| `match`        | `matchRoutes`, `matchPath`, `compilePath`, `RouteObject`, `RouteMatch`, `MountLayout`, `ParamsFromPath`, `RouteParamKeys`                                                  | A `RouteObject[]` matcher: ranked-branch matching, type-level param-key extraction, and optional per-route Zod param validation.           |
| `urlCodec`     | `urlCodec`, `bindUrlCodec`, `UrlCodec`, `UrlParam`, `UrlParamsFor`, `ParsedUrlState`, `BoundUrlState`, `UrlStateNavigator`                                                 | The inverse of `match`: a bidirectional codec between a query string and typed state, with a Zod schema per field.                         |
| `currentMatch` | `currentMatch`, `setCurrentMatch`, `RouteMatchState`                                                                                                                       | A module-level signal holding the active route match — written by the host's router loop, read reactively by param accessors / views.      |
| `transition`   | `createRouteTransition`, `RouteTransitionController`, `RouteTransitionMeta`, `RouteTransitionOptions`, `RouteTransitionResult`, `RouteFocusTarget`, `RouteTransitionSpeak` | The route-change accessibility contract: focus move, polite announcement, `document.title`. Host-invoked per navigation.                   |

Beyond the `intercept` predicates, `createNavigationApiNavigator` (`navigator.ts`) leaves every
`reload` navigation to the platform, so `location.reload()` loads a new document.

In a browser without the Navigation API (`window.navigation` is missing),
`createNavigationApiNavigator()` returns the navigator of `createHistoryNavigator()`, with its
scroll, focus and state behaviour, and warns once in development. That navigator intercepts no link
clicks, so without a click handler that calls `navigate()` (see `shouldHandleLinkClick`) a link
loads a document. A destination for which `isDocumentNavigation` returns `true` still loads as one
when you `navigate()` to it.

`shouldInterceptNavigateEvent` leaves a navigation to the platform as a fragment navigation only
when the event reports both `hashChange` and `destination.sameDocument`. The standard defines
`hashChange` as true only for a same-document navigation, but WebKit reports it for any destination
that differs from the current URL in the fragment alone, including one that drops the fragment
(`/p#x` to `/p`), which is a document load. Intercepting that navigation keeps it in the app;
trusting `hashChange` alone would let the load run and cancel the requests in flight.

## Host-owned dependency keys

`RouteObject` is generic over its dependency-key union and defaults it to `string`:

```ts
type RouteObject<TDepKey extends string = string> = {
  deps?: readonly TDepKey[];
  // …path, mount, layout, children, index, paramsSchema
};
```

The package never names a store. A host binds `TDepKey` to _its own_ closed union and threads it
through the matcher:

```ts
type AppRouteDepKey = 'authStore' | 'navigator' | 'projectStore' | 'workspaceStore';
const table = [
  { path: '/', mount, deps: ['authStore', 'navigator'] },
] as const satisfies RouteObject<AppRouteDepKey>[];

const matches = matchRoutes(table, location.pathname); // RouteMatch<AppRouteDepKey>[] | null
```

`deps` is inert metadata to this engine — the matcher carries it through untouched. A host's own
binder reads it to wrap `mount`/`layout` with exactly those dependencies. That binder, and the closed
set of valid keys, live with the host's route table and are absent from this package.

## Route param validation: the host owns the posture

A route may attach a `paramsSchema` (a `z.ZodType<Record<string, string>>`). During matching it is
validated against the cumulative matched-params object at that route's level; a failure makes the
branch a non-match, so `matchRoutes` falls through to the next-ranked branch (typically a `*`
catch-all) — the same mechanism as any routing miss. The package holds no zod runtime import (the
type is referenced type-only; `.safeParse` is called on the _host-constructed_ schema object), which
is why `zod` is an optional peer dependency (`^4.6.6`; `paramsSchema` is optional, so an app that
never uses it need not install zod at all) and zod is never bundled: the host authors the schemas
with its own zod, and a second copy here would be dead weight and risk dual-instance brand
mismatches. The
fail-loud-in-dev / fail-soft-in-prod policy is the host's to apply around this
seam; the engine's own contract is simply "a rejected schema means this branch does not match".

## Route params are untrusted text

`matchPath` and `matchRoutes` percent-decode params, so a param can contain `/` even though its
pattern segment matched none: matching `/users/:id` against `/users/..%2F..%2Fadmin` gives the `id`
`../../admin`. Anyone who can make a user follow a link chooses that value. Concatenated into a
request path, it can reach another endpoint: `new URL('/api/users/' + id, origin)` has the pathname
`/admin`.

Before putting a param in a path, encode it as one segment with `encodeURIComponent` and reject the
values `.` and `..`, which encoding leaves as they are. For a splat (`*`) that spans several
segments, split on `/`, then reject and encode each segment the same way. Or constrain the param
with `paramsSchema`, written to reject `/`, `.` and `..`, so that such a URL does not match the
route:

```ts
const userRoute = {
  path: '/users/:id',
  mount,
  paramsSchema: z.object({ id: z.string().regex(/^[A-Za-z0-9_-]+$/) }),
} satisfies RouteObject;
```

## Route-transition accessibility contract

A navigation changes the URL and must also notify keyboard and screen-reader users. `createRouteTransition` is the framework default for the three things every SPA has to do
and most forget: move focus into the new view (SC 2.4.3), announce the change (SC 4.1.3), and update
`document.title` (SC 2.4.2).

The navigators do not move focus on route changes by themselves: a push, replace or traversal
leaves it where it is, such as in a filter field being typed in, and `createRouteTransition` is the
one place that moves it. The exception is a push or replace to a URL with a fragment:
`createHistoryNavigator` focuses the [fragment's target](#scroll-restoration-across-the-three-navigators),
and with the Navigation API the browser moves focus as it does for a native fragment navigation.
Focus on an element the new view removes is lost either way.

It is host-invoked: consistent with the rest of this package, nothing here subscribes to a
navigator on your behalf:

```ts
const transition = createRouteTransition({
  getContainer: () => document.getElementById('main-content'),
});

// in your router loop, once per navigation, after the next view has mounted:
transition.apply(navigator.getLocation(), {
  title: 'Projects · Acme',
  announcement: 'Projects', // defaults to `title`
});
```

**Timing.** `apply()` reads the DOM as it is when you call it. If your view mounting happens
in a later navigator subscriber than your router loop, defer the call (a microtask suffices when the
mount is synchronous) — otherwise the default focus target resolves against the _outgoing_ view's
heading. A consuming application does this when wiring its router loop.

**Focus target.** `'default'` is the container's `<h1>` (override with `headingSelector`), falling
back to the container itself. The element is made programmatically focusable without joining the
tab order: `tabindex="-1"` is injected only if it is not already focusable, and removed again on
blur, or at once when the element cannot take focus, so no permanent attribute is left on your markup. Focus is set with `preventScroll: true` so
the focus move never fights scroll restoration.

**Per-route override (no reimplementation needed).** `RouteTransitionMeta.focus` accepts:

| Value                       | Effect                                                                                    |
| --------------------------- | ----------------------------------------------------------------------------------------- |
| `'default'`                 | The container's heading, else the container. (Default.)                                   |
| `'container'`               | The container itself, never its heading.                                                  |
| `'none'`                    | No focus move at all — the announcement then always fires, so the change is never silent. |
| an `HTMLElement`            | Focus that element.                                                                       |
| `() => HTMLElement \| null` | Resolved at apply time; returning `null` falls back to `'default'`.                       |

**One spoken channel per navigation.** Focusing a heading makes the screen reader read it; writing
the same text into a live region makes it read it _again_. `speak: 'auto'` (the default) therefore
announces only when the focus move will not itself carry the route's identity — focus opted out, no
target found, or a focused element whose text does not already contain the announcement. `'always'`
and `'never'` are the explicit overrides. The announcement goes through `announce()` from
`@statebloom/view`, the one shared polite live region, never a router-local one — so it inherits
that primitive's cross-source de-duplication.

**What counts as a navigation.** `apply()` dedupes on `pathname` by default, so a hash-only
change (an in-page jump the platform already handles), a query-only change (a filter or sort order
bound to the URL with `bindUrlCodec`) and a repeated identical URL (a router loop re-evaluating on
some non-navigation trigger) are all complete no-ops — no focus move, no announcement, no title
write. A query-only change that took focus to the heading would pull it out of the filter field the
user is typing in. `outcome.skipped` reports which (`'search-only'`, `'hash-only'`, `'same-url'`).
Pass `searchIsNavigation: true` to `createRouteTransition` when a search change shows a different
view on the same path (a `?tab=` that swaps the page); `apply()` then dedupes on `pathname + search`.
Either way a change of path is a navigation. `apply()` cannot dedupe on
`Location.key`: `nextKey()` mints a fresh key for every emitted location, including an identical URL.
The first `apply()` is not a navigation either — a page load should not steal focus or announce —
so it establishes the baseline and writes only `document.title`.

**Where the title comes from is the host's business.** There is no `title` field on `RouteObject` and
no title table here: a title is a string in the consumer's language (often in the consumer's _data_),
so the host resolves it and passes it in (e.g. via a route-title mapping function).

## Resolving a navigation target

`navigate(to)` takes a target inside the app: a path, a relative path, a query-only or
fragment-only target, or an absolute URL on the current origin. All three navigators resolve it the
same way, against the current entry, by the URL standard's relative-reference rules:

| Target       | From `/projects/one?q=old#intro` | Rule                                                |
| ------------ | -------------------------------- | --------------------------------------------------- |
| `?q=new`     | `/projects/one?q=new`            | Query-only keeps the path, drops the fragment.      |
| (empty)      | `/projects/one?q=old`            | Keeps the path and the query, drops the fragment.   |
| `#section`   | `/projects/one?q=old#section`    | Fragment-only keeps the path and the query.         |
| `../sibling` | `/sibling`                       | `.`/`..` segments are normalized.                   |
| `two`        | `/projects/two`                  | A relative path replaces the base's last segment.   |
| `/abs/path`  | `/abs/path`                      | An absolute path replaces the path, query and hash. |

A trailing-slash base (`/projects/one/`) keeps its last segment (`two` → `/projects/one/two`). The
History and Navigation API navigators get this from the browser. `createMemoryNavigator` has no
`window`, so it applies the same algorithm with `URL` over the fixed origin `http://memory.invalid`
(an initial entry resolves against the root); it never reads `window` or `document`. Pinned by
`navigator.test.ts`, whose table is cross-checked against `new URL`. This is unrelated to the
host-level `resolveTo()` helper, which is a path-joining utility and does not implement this
contract.

**Targets on another origin throw.** When `to` resolves to a different origin, `navigate(to)` and
`createHref(to)` throw a `TypeError` in all three navigators, before any history entry changes or
`pushState`/`navigation.navigate()` is called. That covers a network-path reference (`//host/x`,
and `/\host/x` or `\\host/x`, which the URL parser reads the same way), an absolute URL on another
origin (`https://other.example/x`), and another scheme (`javascript:`, `data:`, and `blob:` even on
the current origin). A URL with a username or password throws too. The message names the origin or
scheme the target resolves to and omits the target, so credentials in it are not repeated. The
current origin is `window.location.origin` for the History and Navigation API navigators, with the
target resolved against `document.baseURI` as the browser resolves it, and `http://memory.invalid`
for `createMemoryNavigator`, which applies the check to its initial entries too. A value taken
from the URL, such as `?next=//evil.example`, therefore cannot send the app to another site through
the router. The router navigates within the app only: leave the site with `location.assign(url)` or a
plain `<a href>`. `resolveTo()` throws the same `TypeError` when its result starts with `//` or `/\`.

## History entry state

All three navigators keep a structured clone of `navigate(to, { state })`, as `history.pushState()`
does, so changing the object afterwards does not change the entry. They throw a `DataCloneError`
before any entry changes for a value that cannot be cloned, such as a function.

Read the state from `getLocation().state`. `createHistoryNavigator` stores it in `history.state`
inside an envelope that also names the entry, which is how it knows where a traversal arrived.
`history.state` written by other code is read as it is.

A navigation that passes no `state` leaves the entry's `state` `null`, including a replace.
`bindUrlCodec` passes the current state through on `canonicalize()` and
`update(patch, { replace: true })`, since both rewrite the current entry. A push
(`update(patch)`) makes a new entry whose `state` is `null`.

## Scroll restoration across the three navigators

The three implementations deliberately differ, and the divergence is documented at the top of
`navigator.ts`:

| Navigator                      | Push / replace                                                                                                             | Traversal (back/forward)                                                                                                     |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `createNavigationApiNavigator` | The platform's `"after-transition"` scroll: the fragment's target, or the top.                                             | Restores the position the entry was left at, after the view is mounted.                                                      |
| `createHistoryNavigator`       | The same, done by the navigator: the document start, or the fragment's target element (see below).                         | The browser's `history.scrollRestoration` on `popstate`; the navigator restores the position itself for a view mounted late. |
| `createMemoryNavigator`        | No DOM, no viewport — scroll is not a concept it can have; it never touches `window`.                                      | Same.                                                                                                                        |
| any, `scroll: 'preserve'`      | The viewport stays where it is, also for a target with a fragment. The memory navigator accepts the option and ignores it. | Does not apply.                                                                                                              |

**Keeping the scroll position.** `navigate(to, { scroll: 'preserve' })` changes the URL without
scrolling, for a change that keeps the view: a filter, a sort order, a selected row.
`bindUrlCodec(…).update(patch, { replace: true })` preserves by default. A push (`update(patch)`)
starts at the top, which suits pagination. Pass `scroll: 'auto'` or `scroll: 'preserve'` to `update()`
to choose the other. A preserving replace, `canonicalize()` included, does not cancel a scroll that is still due: when a
subscriber canonicalizes the URL it was notified of, or a filter changes while a view loads, the
navigator still goes to the top, the fragment or the restored position.

**Views that mount later.** A position can be restored only once the page is tall enough. When a
route is lazy or waits for data, return a promise from the `subscribe` listener that settles after the
view is in the document:

```ts
navigator.subscribe(async () => {
  const { mount } = await loadRoute(navigator.getLocation().pathname);
  mount(main);
});
```

Both DOM navigators wait for the promises of all listeners, then restore the traversal's position or
scroll to the fragment's target. A push or replace without a fragment goes to the top at once. A
navigation that starts in the meantime cancels the pending scroll, except a preserving replace. A rejected promise ends the wait
and is still reported as an unhandled rejection. Without a promise, a view that mounts late owns its
own scroll. Two limits apply:

- The navigator records positions in memory, for the document's viewport only. After a reload,
  entries left before it depend on the browser's own restoration, and a nested scroll container is
  the app's to restore.
- With the Navigation API the navigation stays in progress while it waits: the browser may show its
  loading indicator, and `navigation.transition` and `navigatesuccess` wait too. Do not return a
  promise that may never settle.

Setting `history.scrollRestoration = 'manual'` turns the navigators' own restoration off.

**Fragments through the History API.** `pushState`/`replaceState` change the URL but never run the
platform's fragment navigation, so `createHistoryNavigator` performs the scroll itself for any
target URL that carries a fragment (`#target`, a full same-path URL, or another path), push or
replace: the element the fragment indicates is scrolled into view, found as the platform finds it
(an element id, then an `<a name>`, each as written and then percent-decoded). The empty fragment
and `#top` go to the document start; a fragment with no element is a no-op on the same document (as
it is natively) and starts at the top on another path. The lookup runs in a microtask after
subscribers are notified, or once the promises they returned settle, so it resolves against the
destination view. As the
platform does, the navigator also moves the sequential-focus starting point to the target, so the next
Tab continues from the section and not from the link that was activated: the target gets focus with
`preventScroll` (no second scroll), and `tabindex="-1"` is injected only when it is not already
focusable and removed again on blur, or at once when the target cannot take focus (a `hidden` one). There
is no retry or polling. Pinned by
`navigator.scroll.test.ts` and, against real Chromium geometry, `navigator.browser.test.ts`.

## URL-state codecs and repeated query keys

`urlCodec` (`url-codec.ts`) pairs each query key's Zod schema with its `encode`, so `parse` and
`serialize` are inverses, and `bindUrlCodec(...).canonicalize()` replaces a non-canonical URL with its
canonical form. A field is single-valued by default: it reads the first occurrence of its key, and
a URL that repeats the key (`?status=open&status=closed`) is left exactly as it is by `canonicalize()`,
and by a `patch()` or `update()` of another field: `update({ page: 2 })` keeps both `status` values. A
patch that names the field replaces all of them, also with the value the first one has: after
`update({ status: 'open' })` there is one. `serialize(state, base)` and `href(pathname, state, base)` take a
whole state, which names every field, so they replace every value of each key the codec owns. Declare
`multiple: true` on a field to model the repeated shape: its
schema receives every raw value as a `string[]` (`[]` when absent) and `encode` returns the values to
write back, in order. Foreign keys always pass through untouched.

A field's schema should be total (end it with `.catch(...)`). One that is not still decodes to its
declared type: a rejected raw value decodes as "absent", and a schema that rejects
absent too (plain `z.string()` rejects `null`) decodes to the field's first `samples` entry.
`urlCodec` throws at definition for a field whose schema rejects absent and that lists no samples.

## Subscriber errors

All three navigators notify every subscriber on each navigation even when one throws; the failure
then surfaces from `navigate()` (or the underlying event) — the single error, or an `AggregateError`
when several subscribers threw. Unsubscribing from inside a listener takes effect immediately.

## Disposing a navigator

`createHistoryNavigator` adds a `popstate` and a `scroll` listener to `window`, and `createNavigationApiNavigator`
adds `currententrychange` and `navigate` listeners to the `Navigation` object. `dispose()` removes
them; a disposed navigator does not follow traversals. Call it when you replace a navigator (a
test or a host remounting its app); otherwise every navigator created on one window keeps its
listeners. The memory navigator adds none, so its `dispose()` does nothing.

## Static route segments

A static segment such as `/über` or `/a b` matches the pathname as authored or in its percent-encoded
form (`/%C3%BCber`, `/a%20b`), which is what browsers and the navigators report.

## Matcher caching

`matchRoutes` flattens, ranks and compiles a route table once and caches it by the array's identity,
so repeated navigations against the same table construct no `RegExp`. Treat a table as immutable once
it has been matched against; build a new array to change routes.

## No navigation blocking

`RouterNavigator` is `navigate`/`go`/`subscribe`/`getLocation`/`createHref`/`dispose` only. There is no hook to
veto a navigation (an "unsaved changes" guard), and the History navigator's `go()` cannot be cancelled:
the URL has already changed when `popstate` fires. A host that needs a guard owns it above the router.

## Maturity

Pre-publish. Version `0.1.0` and `private: true`; it is not published to any npm registry under any
name.
The package is exercised by full routing test suites (unit + typed-param + e2e). There is no
external adopter yet and the shape has not been through a public
breaking-change cycle: treat every export as subject to change without a deprecation window until the
package is actually published under `@statebloom/*`.

## Dependencies

- **`@statebloom/view`** (dependency) — the `signal` primitive backing `currentMatch`, the `Dispose`
  type, and `announce()` (the single shared live region the route-transition contract speaks through;
  this package never creates a live region of its own). The only runtime dependency.
- **`zod`** (optional peer, `^4.6.6`) — types only; used to describe `RouteObject.paramsSchema`. The host supplies the
  runtime and the actual schema instances. See "Route param validation" above.
