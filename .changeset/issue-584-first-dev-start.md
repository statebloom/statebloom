---
'@statebloom/vite-plugin': patch
---

Fixed: the first start of the dev server reloaded the page once and could log "Failed to fetch dynamically
imported module" (#584). The plugin now names `@statebloom/view/dev`, which it imports, as a dependency to
bundle at the start.
