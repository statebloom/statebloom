---
'@statebloom/view': minor
'@statebloom/ui': minor
---

`OverlayElement` (`sb-overlay`) finds its Tab-wrap ends and its initial focus by testing which
elements are Tab stops, not with a CSS selector, so Tab no longer leaves a dialog for `<body>` when
it ends in an `<input type="hidden">`, a `tabindex="-1"` control, or a hidden, inert or disabled one;
`summary` and `contenteditable` elements count as Tab stops. An `autofocus` element in the content
keeps focus on open instead of being overridden, and the new `initialFocus`
names the element to focus. When the element focused before the dialog opened has left the document,
focus goes to the new `fallbackFocus()` or, without it, to the page's `<main>`
landmark. Removing an open overlay now restores focus too. `PopoverElement` uses the same Tab-stop
test for its initial focus (#116).

`dialog()`, `alertDialog()` and `drawer()` take the same two options: `initialFocus` is the `id` of
the element to focus on open (give a footer action an `id` to start an alert dialog on its safe
action), and `fallbackFocus()` is passed through unchanged.
