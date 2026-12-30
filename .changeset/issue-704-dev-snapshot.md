---
'@statebloom/view': minor
'@statebloom/devtools': minor
---

New `devSnapshot()` in `@statebloom/view/dev` for an agent or a script (#704). One call in a development page
returns the renders with their causes, the signal graph, around one named node with `{ signal: 'name' }`, and the
intent logs of the stores that `installStatebloomDevtools()` was given. The object has a `version`, is safe to
serialise and has no value of a signal; the logs have the redaction of the inspector. `NodeInspection` has
`createdAt`, the place where an unnamed signal was created.
