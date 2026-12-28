---
'@statebloom/vite-hmr': patch
---

`statebloomDefineViewHmr` no longer wraps a workspace package's `dist/` output, or files beside `src/`, when the project sits below a directory named `src`, such as `~/src/my-app` (#938). `injectDefineViewHmr` takes the project's directory as an optional third argument for the same rule.
