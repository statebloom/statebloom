---
'@statebloom/ui': patch
---

A `select` field in `sb-declarative-form` whose value none of its `options` holds shows no choice, and `parse` and `onCommit` receive `''` for it (#613). The browser used to show the first enabled option while the form committed the unlisted value, both for an initial value that is not listed and after a refresh removed the chosen option. The draft keeps the value, so the choice shows again when its option comes back. A `required` select in this state is refused. If you relied on the first option looking selected, set it in `initialValues`, or list an option with the value `''`.
