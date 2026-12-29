---
'@statebloom/ui': patch
---

The highlighted box of `sb-otp-input` follows the caret. After an arrow key or a click it marks the box
the next digit lands in, where it used to stay after the last digit. With a selection it marks every
selected box, so `data-otp-active` can be on more than one box at a time. The caret also stays in place
when a rejected character or an extra digit is dropped, where it used to jump to the end (#292).
