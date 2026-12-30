---
'@statebloom/testing': patch
---

`statebloom-verify` no longer prints `pass` for checks it did not run. The `a11y` rung reads `skip`
when the page was not scanned and no accessibility test ran, `--browser` without `axe-core` lists the
missing scan under "Not exercised", and a `tsconfig.json` that only has `references` is checked with
`tsc -b --noEmit` (#775).
