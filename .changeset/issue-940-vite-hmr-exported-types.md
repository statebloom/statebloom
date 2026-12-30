---
'@statebloom/vite-plugin': patch
---

`injectDefineViewHmr` no longer takes an exported `interface`, `type` or `declare` of TypeScript source for module-scope state, so the module still accepts its own updates (#940). Modules served by `statebloom` were not affected.
