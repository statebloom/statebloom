---
'@statebloom/ui': minor
'@statebloom/view': minor
---

**Breaking:** components look the same on a page without a CSS reset as they do with Tailwind's
preflight. With `styles.css` alone, the hints and errors of fields, `breadcrumb()`, `pagination()`,
`item()`, `emptyState()`, the headings and descriptions of dialogs and drawers, the list of
`sb-combobox`, the date picker, `sparkline()`, `field()`, `formErrorSummary()`, `fieldArray()` and
`declarativeForm()` no longer keep the margins, padding and borders the browser gives their elements,
so they take less room. The title of `emptyState({ size: 'sm' })` is no longer bold. The tab buttons
of `sb-tabs` no longer look like the browser's buttons: without `tabClass` they are plain text.
Migration: nothing to change for the layout. A tab strip that relied on the browser's button look
sets it in `tabClass`. (#657)
