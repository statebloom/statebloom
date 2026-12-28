---
'create-statebloom': minor
---

The `no-build.html` page of a new project now loads nothing from another origin. It loads
`no-build.js`, which imports `vendor/statebloom-view.js`: the root entry of `@statebloom/view` and
lit-html in one file, with their licence texts. The page has no import map and no inline script, so
it runs under the policy of `@statebloom/view/content-security-policy`.

The vendored file is a copy made at release time. A project made earlier keeps its CDN page. The CDN
form is now a labelled snippet in the project's README, for prototypes only.
