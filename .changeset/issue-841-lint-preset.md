---
'@statebloom/lint-preset': minor
---

**Breaking:** renamed rules (#841). Update `ast-grep-ignore` comments that name them.

- `no-bare-custom-element-define` (and `-tsx`) is now `bare-custom-element-define`.
- `effect-without-disposer` is now `effect-outlives-element`, the anchor of SB215.
