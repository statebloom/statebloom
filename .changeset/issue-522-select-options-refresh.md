---
'@statebloom/ui': patch
---

Refreshing the `options` of a `select` field in `sb-declarative-form` could show one choice while
`onCommit` received another: after the user had picked an option, reordering or inserting options
left the selection on whatever had moved into its position. The select now shows the value the draft
holds after every configuration push. (#522)
