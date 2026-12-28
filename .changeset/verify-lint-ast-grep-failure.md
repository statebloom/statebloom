---
'@statebloom/testing': patch
---

`statebloom-verify` fails the `lint` rung when `ast-grep` itself fails, for example on an
`sgconfig.yml` whose `ruleDirs` does not exist. It no longer reports `pass` for the ast-grep rules
of an app with no `src` directory (#728).
