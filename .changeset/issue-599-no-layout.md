---
'@statebloom/view': patch
---

Fixed: a grid whose row height is a CSS length, such as `calc(1lh + 0.75rem)`, reported SB410 in
happy-dom, which has no layout to measure it with, and `npm run verify` failed (#599). Its rows have a
fixed height there until there is a layout. A length that is wrong is still reported in a browser.
