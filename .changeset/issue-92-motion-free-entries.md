---
'@statebloom/view': minor
'@statebloom/ui': minor
---

New `@statebloom/view` subpaths `/virtual-list`, `/table`, `/context`, `/announcer` and `/anchor`
each export one concern of the package. A page that loads one with no bundler (an import map, a CDN)
fetches no more than that concern: none of them loads `motion`, and only `/anchor` loads
`@floating-ui/dom`. The virtual list no longer loads `motion` through `AnimationController`.

No `@statebloom/ui` module loads `motion` any more. `drawer()` slides through native
`Element.animate()` with the same timing, and still runs no slide under
`prefers-reduced-motion: reduce`. The date picker and the drawer import only the entries
of `@statebloom/view` they use.

**Breaking:** `drawerEnterKeyframes()` and `drawerExitKeyframes()` return `PropertyIndexedKeyframes`
(the DOM type `Element.animate()` takes) instead of `motion`'s `DOMKeyframesDefinition`. Migration:
annotate a stored result as `PropertyIndexedKeyframes`, or pass it to `Element.animate()`. (#92)
