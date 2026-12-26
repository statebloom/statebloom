---
'@statebloom/view': patch
'@statebloom/ui': patch
---

`<sb-toaster>` no longer hides the control that has keyboard focus (WCAG 2.4.11). When the toast stack
would hide more than half of it, the stack moves to the bottom of the window until the last toast is
gone; in a very short window it is also limited to half the window's height and scrolls. A
`scroll-padding-top` rule your page has for toasts can be removed. `styles.css` in `@statebloom/ui` has
the classes this needs. (#503)
