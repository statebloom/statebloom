---
'@statebloom/view': minor
'@statebloom/ui': minor
---

**Breaking:** a toast is no longer a live region of its own. `<sb-toaster>` speaks every toast once
through the shared `announce()` regions, an `error` toast assertively and a success politely, because a
live region that enters the page together with its text is often not read (WCAG 4.1.3). Every toast now
has `role="status"` and `aria-live="off"`; an `error` toast had `role="alert"`. Migration: select an
error toast by `[data-toast-type="error"]` instead of `[role="alert"]`.

`<sb-toaster>` has a `duration` attribute: how long a success toast without an action stays, in
milliseconds (default 5000), or `off` to keep it until the user dismisses it. The `duration` option of a
toast still wins.

`spinner()` announces its label the same way, and `emptyState()` has an `announce` option that speaks its
title and description when a filter or a search matches nothing.

Different messages passed to `announce()` within 50 ms are now spoken together, where the last one used
to replace the others. The new `mountAnnouncer()` adds the live regions to the page ahead of the first
message. The READMEs say how to keep the toast stack from covering the focused control (#398).
