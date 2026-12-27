---
'@statebloom/ui': minor
'@statebloom/view': minor
'create-statebloom': minor
---

New, optional `pre-upgrade.css` for the time before elements are defined, and for a page whose
scripts fail (#568). Import `@statebloom/ui/pre-upgrade.css`, or `@statebloom/view/pre-upgrade.css`
when you use only that package. It keeps room for elements whose size is known from their attributes,
and hides the popup content you wrote in menus, menubars, context menus, popovers, tooltips and
selects until the element is defined, or for ten seconds. It has no effect on a defined element or
with JavaScript off. With another tag prefix, write your own file with `preUpgradeCss(prefix)` from
`@statebloom/ui/pre-upgrade` or `@statebloom/view/pre-upgrade`.

A new project from `create-statebloom` shows a message with JavaScript off, and when its module does
not load or throws before the app has mounted. Its skip link rule moved from an inline `<style>` to
`src/app.css`, so the page has no inline script or style.
