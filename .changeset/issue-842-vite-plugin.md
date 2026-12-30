---
'@statebloom/vite-plugin': minor
'@statebloom/view': minor
---

**Breaking:** the Vite plugin has the name Vite asks for, and both halves say HMR (#842). There are no aliases.

| Old                                     | New                          |
| --------------------------------------- | ---------------------------- |
| package `@statebloom/vite-hmr`          | `@statebloom/vite-plugin`    |
| `statebloomDefineViewHmr()`             | `statebloom()`               |
| plugin name `statebloom-defineview-hmr` | `statebloom:define-view-hmr` |
| `installDefineViewHotReload`            | `installDefineViewHmr`       |
| `uninstallDefineViewHotReload`          | `uninstallDefineViewHmr`     |
| `acceptDefineViewHotReload`             | `acceptDefineViewHmr`        |
| `applyDefineViewHotUpdate`              | `applyDefineViewHmrUpdate`   |
| `DefineViewHotUpdateResult`             | `DefineViewHmrUpdateResult`  |
| `drainDefineViewHotReloadReload`        | `drainDefineViewHmrReload`   |

In a `vite.config.ts`, write `import { statebloom } from '@statebloom/vite-plugin'` and `plugins: [statebloom()]`.
