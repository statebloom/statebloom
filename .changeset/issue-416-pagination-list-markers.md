---
'@statebloom/ui': patch
---

`pagination()` no longer shows list bullets on its `<ul>` and `<li>` items when the prebuilt
`styles.css` is used without a CSS reset. Its list is now `list-style: none` in every mode (#416).
