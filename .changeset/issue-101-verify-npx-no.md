---
'@statebloom/testing': patch
'create-statebloom': patch
---

Every command `statebloom-verify` prints is now `npx --no <tool> ...`: the rerun lines for `tsc`, `statebloom-template-check`, `oxlint`, `ast-grep` and `vitest`, and the fixes that name `oxlint`, `vitest` or `playwright install chromium`. With `--no`, `npx` runs the app's installed copy or stops; a bare `npx tsc` or `npx ast-grep` would fetch an unrelated package of that name from the registry. A rung skipped because its tool is not installed prints the install in "Not exercised" and no rerun command. The scaffold README quotes `npx --no playwright install chromium` as well.
