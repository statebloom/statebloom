---
'@statebloom/testing': patch
---

`statebloom-verify` no longer hangs on a tool that does not finish, such as the DOM boot of an app
with an endless loop at startup. After five minutes the tool is killed with every process it
started, and the rung fails with a "timed out" finding (#824).
