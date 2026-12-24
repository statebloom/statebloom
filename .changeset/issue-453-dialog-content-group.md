---
'@statebloom/view': patch
'@statebloom/ui': patch
---

VoiceOver reads the role, title and message of an alert dialog when it opens. The scrolling content
region of `sb-overlay`, `dialog()`, `alertDialog()` and `drawer()` (`[data-overlay-content]`) is still a
`role="group"` and a Tab stop, but it no longer has the dialog's title as its accessible name. A test
that finds it by that name can use `[data-overlay-content]` (#453).

Opening a dialog moves focus once, straight to the initial target, where it used to pass over the close
button first. VoiceOver could leave out the dialog's title because of that second move (#453).
