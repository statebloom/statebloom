---
'@statebloom/view': minor
'@statebloom/ui': minor
---

New `safeUrl(url)` in `@statebloom/view` and `@statebloom/view/view`, for a link whose URL comes from data: it returns the URL unchanged, or `undefined` when its scheme is `javascript:`, `vbscript:` or `data:` (#550). Development builds report each refused URL once with the new diagnostic SB208, without printing the URL.

**Breaking:** `breadcrumb()`, `<sb-breadcrumb>` and `skipLink()` no longer write such an `href`. A crumb with one renders as plain text, without its `onClick`, and `skipLink()` returns an `<a>` with no `href` and no click handler. Migration: give the item a real URL, or use a `button()` for an action such as `javascript:void(0)` with an `onClick`.
