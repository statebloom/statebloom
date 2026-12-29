---
'@statebloom/template-check': patch
---

`statebloom-template-check` no longer passes over mistakes in three cases (#565). It reads on after a comment that ends with `--!>`, `<!-->` or `<!--->`, and after an end tag such as `</STYLE>` for `<style>`, where the browser does. An import through a path alias is found when the file name has a `$` in it, such as `@app/$$card`.
