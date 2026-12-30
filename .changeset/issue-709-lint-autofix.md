---
'@statebloom/lint-preset': minor
'@statebloom/view': patch
'create-statebloom': minor
---

`ast-grep scan --update-all` corrects a bare signal read (SB201), which a new project runs as
`npm run lint:fix`. The rule no longer reports a parameter or variable that shadows a signal's name
(#709).
