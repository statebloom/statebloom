---
'@statebloom/template-check': patch
---

`statebloom-template-check` reports `missing-import` when the only import of the module that registers a
tag is erased from the build: `export type { … } from`, and an import or re-export whose names all
carry `type`, unless the project sets `verbatimModuleSyntax` (#904).
