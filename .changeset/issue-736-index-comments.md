---
'@statebloom/local-first': patch
---

A `--` comment at the end of a `CREATE INDEX` line, or between the lines of one, no longer breaks the schema (#736). The first left out the statement after the index, a whole table included, without an error, and the table was then missing on every boot. The second failed every boot with a syntax error. The next boot creates a table or an index that was left out.
