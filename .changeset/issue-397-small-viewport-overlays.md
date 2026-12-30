---
'@statebloom/view': minor
'@statebloom/ui': patch
---

Menus, popovers and dialogs stay fully reachable on a very small screen, such as a 1280x1024 window at
400% zoom (WCAG 1.4.10). A popup anchored by `AnchorController` that is taller than the space beside
its trigger now gets a `max-height` and scrolls, with the focused or highlighted item kept in view. A
submenu too wide for either side opens below its item. `sb-popover` content is a Tab stop while it
scrolls. A dialog or drawer whose title and description leave little room for the body scrolls as a
whole, and a long word in its header wraps (#397).
