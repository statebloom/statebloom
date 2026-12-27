---
'@statebloom/ui': minor
---

Every template function, and `checkboxGroup()`, now also comes as a custom element, so the components work in plain DOM and in frameworks that do not render lit templates (#437): `sb-badge`, `sb-breadcrumb`, `sb-button`, `sb-card`, `sb-checkbox-group`, `sb-data-list`, `sb-empty-state`, `sb-error-state`, `sb-item`, `sb-pagination`, `sb-progress`, `sb-reject-notice`, `sb-skeleton`, `sb-sparkline`, `sb-spinner` and `sb-sync-status`. Register one with its `define*()` function and set its attributes and properties. `sb-card` and `sb-badge` leave their children to the page; the others take text as attributes or properties, and lists, DOM elements and templates as properties. `sb-pagination` dispatches `page-change`, `sb-checkbox-group` `change` and `sb-error-state` `action-activate`. The template functions are unchanged.

`rejectNotice()` returns focus to `returnFocus()` when the application removes the whole notice after its last write is resolved. Before, focus was lost. `sparkline()` accepts a `readonly` array.
