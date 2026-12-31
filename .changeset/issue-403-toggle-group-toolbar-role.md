---
'@statebloom/view': minor
---

**Breaking:** `sb-toggle-group` (and the segmented control built on it) now defaults to
`role="toolbar"` with `aria-orientation`, instead of `role="group"`, so assistive technology says
that arrow keys move inside its single Tab stop (#403). A `role` you set wins. Migration: update
selectors and tests that look for the `group` role, and set `role="group"` on a toggle group inside
another toolbar. `AriaDefaults.set()` also accepts `aria-orientation`, and `null` to withdraw a
default.
