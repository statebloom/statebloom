# @statebloom/router design notes

This document records why the package's source files are built the way they are: the trade-offs
and rejected alternatives that the file headers leave out. The consumer contract is in
[README.md](./README.md); each section here names the source file it explains.

## transition.ts

The consumer-facing behaviour (focus target, per-route override, the `speak` rule, dedupe, timing)
is described in the README's
[Route-transition accessibility contract](./README.md#route-transition-accessibility-contract)
section. This section covers why the module is shaped that way.

A navigation is an event a keyboard or assistive-technology user has to be told about, not only a
URL change. Without this module, focus stays on the link the user activated (often a node the new
view has removed), the route change is never announced, and `document.title` reads the same for
every route, so history entries, tab titles and bookmarks cannot be told apart.

The module is a plain factory the host calls. It does not subscribe to the navigator. The package prescribes no
composition policy, and wiring `navigator.subscribe()` inside it would be such a policy, and a
hidden one: it would decide when in the host's navigation pipeline the DOM effects fire, which is
the one thing the host has to control, because the new view has to be mounted first. An explicit
call also keeps the behaviour visible in the host's router loop, where it can be found by search,
instead of being implied by a package import.

Timing is the second reason for the host-invoked shape. `apply()` queries the container for a
heading and focuses it synchronously, so a host that mounts views in a later navigator subscriber
than its router loop must defer the call (a microtask is enough when mounting is synchronous) or
make it after mounting. Otherwise the default focus target resolves against the outgoing view's
heading. Only the host knows its mounting order.

Both focus and the live region exist because each covers a different half. Focus alone is not
enough: the fallback target, the main region, usually has no accessible name, so focusing it
announces nothing useful, and a route that sends focus elsewhere would leave the navigation silent.
The live region alone is not enough either: it says the view changed but leaves keyboard focus and
the screen reader's virtual cursor in the old view. Shipping both unconditionally causes the
duplicate-announcement problem that `announcer.ts` exists to prevent, so the `'auto'` rule keeps
the surface that carries the meaning and silences the second speaker. When focus lands on an `<h1>`
that says "Projects" and the announcement is "Projects", the heading has already spoken.

A hash-only change is not a route change because it is an in-page jump the platform already
handles; moving focus to the heading would fight it. A repeated identical URL is not one either,
because a host's router loop can re-evaluate on triggers that are not navigations, such as an
auth-state change. A key comparison would call every such re-evaluation a navigation.

A page load is not a route change. Taking focus away from the start of the document on boot is
hostile to the user, and announcing the view the user just opened is noise. A fresh document does
need its title, so the first `apply()` writes only that.

## same-origin.ts

The consumer contract is in the README's
[Resolving a navigation target](./README.md#resolving-a-navigation-target) section.

A navigation target often comes from the URL itself, a `?next=` value after sign-in for example.
Without a shared check, the three navigators would handle a target on another origin three ways: the
Navigation API navigator would load the other site, the History navigator would throw the browser's
`SecurityError` from `pushState`, and the memory navigator would drop the origin and keep the path,
so a test of the sign-in flow would pass while production redirected off the site. One function,
called by every navigator before it touches the platform, makes the three agree.

The check throws instead of normalizing the target to a path. Turning `//evil.example/x` into
`/evil.example/x` would navigate somewhere the caller did not ask for and hide the bug that let the
value through; a throw surfaces it where the value is used. It is a `TypeError` because the
argument has the wrong kind of value, the same class `new URL` throws for one it cannot parse.

The target is resolved against `document.baseURI` and compared with `window.location.origin`,
because that is what `pushState` and `navigation.navigate()` do: a relative target resolves against
the document's base URL, and the result must be on the document's own origin.
