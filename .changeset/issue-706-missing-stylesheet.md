---
'@statebloom/ui': minor
'@statebloom/view': minor
---

Development reports components of `@statebloom/ui` on a page without their stylesheet (SB415, #706). The console
message says what is missing and the lines to add: `styles.css`, or in a Tailwind build `variants.css` or the
`@source` line of a package. The check runs once per page, and a production build has none of it. An application
with styles of its own switches it off with `:root { --sb-styles: own }`.
