---
'@statebloom/testing': patch
'@statebloom/view': patch
'create-statebloom': patch
---

Every instruction to run `statebloom-help` or `statebloom-verify` now says `npx --no <command>`: the agent guide and skill shipped in `@statebloom/view`, the scaffold's `AGENTS.md`, skill and README, the `@statebloom/testing` README, and the two lines `statebloom-verify` prints (the fix for a coded diagnostic and the browser rung's rerun command). With `--no`, `npx` runs the command from the project's `node_modules` or stops; a bare `npx statebloom-help` in a directory without `@statebloom/view` would instead look the name up on the registry and offer to install an unrelated package of that name.
