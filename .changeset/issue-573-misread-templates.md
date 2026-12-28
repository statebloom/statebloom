---
'@statebloom/view': patch
---

`render()` checks each value at the place where lit-html writes it (#573). lit-html can write a value to another attribute or element than the template says: after a comment that ends with `--!>`, after a repeated attribute, or where the browser drops a tag or moves content out of a `<table>`. The check looked at the text of the template, so a text from data that was bound to `title` could be written to `href` and run as script. It now asks lit-html for the place, whatever the markup is. The first render of a template copies it once more, and later renders cost the same as before.
