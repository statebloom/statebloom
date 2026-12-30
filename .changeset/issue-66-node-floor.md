---
'@statebloom/boundaries': minor
'@statebloom/core': minor
'@statebloom/devtools': minor
'@statebloom/store': minor
'@statebloom/observe': minor
'@statebloom/router': minor
'@statebloom/testing': minor
'@statebloom/ui': minor
'@statebloom/view': minor
'@statebloom/vite-plugin': minor
'create-statebloom': minor
'@statebloom/lint-preset': minor
---

**Breaking:** the `engines.node` range of every package is now `^22.18 || ^24 || >=26`, up from `^22.11 || ^24 || >=26`. The scaffold's Vite 8 and Vitest 5 refuse Node 22.11, and its TypeScript `oxlint.config.ts` loads only on Node 22.18 or later. Migration: run Node 22.18 or later (or 24, or 26 and up). CI now scaffolds, builds and tests a new app on Node 22.18 (#66).
