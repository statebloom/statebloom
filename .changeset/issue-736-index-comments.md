---
'@statebloom/local-first': patch
---

A `--` comment at the end of a `CREATE INDEX` line, or between the lines of one, no longer breaks the schema (#736). The first left out the statement after the index, a whole table included, without an error. The second failed the boot with a syntax error.
