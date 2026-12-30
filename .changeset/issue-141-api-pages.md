---
'@statebloom/view': patch
'@statebloom/ui': patch
'@statebloom/router': patch
'@statebloom/testing': patch
'@statebloom/vite-plugin': patch
'create-statebloom': patch
---

The API reference on the docs site (#141) now covers every library package and no page is longer than 5,000 words. `@statebloom/router`, `@statebloom/ui`, `@statebloom/testing`, `@statebloom/devtools` and `@statebloom/vite-plugin` have pages, each entry point is one page or an index over per-kind pages, and a page links the package README instead of copying it. `statebloom-help` (`help-exports.json`) now resolves the exports of those packages and links each export to the page it is on, and the export count in both copies of the StateBloom skill includes them. The exports that had no doc comment in `@statebloom/router`, `@statebloom/ui`, `@statebloom/testing` and `@statebloom/vite-plugin` now have one in their type declarations, and the `@statebloom/ui` README no longer says the package is absent from the API reference.
