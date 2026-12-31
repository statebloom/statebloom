---
'@statebloom/vite-plugin': patch
'create-statebloom': patch
---

The declared `vite` floor is now `^8.3.7`, so no declared range admits a release affected by GHSA-p4f5-76q4-ffq7 (the development server permits remote code execution: vite 8.0.0 to 8.1.6, 8.2.0 to 8.2.4 and 8.3.0 to 8.3.6). `@statebloom/vite-plugin` takes `^8.3.7` as its peer range, which drops vite 8.0 to 8.3.6, and a project made by `create-statebloom` declares `vite` `^8.3.7`.
