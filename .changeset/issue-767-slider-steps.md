---
'@statebloom/ui': patch
---

`sb-slider` moves a thumb only to a step counted from `min`, as a native range input does (#767). With `min="0"`,
`max="11"` and `step="3"`, the end of the track and the End key gave 11; pointer and keys now stop at 9. A
key moves a value between two steps to the next one, and Page Up with a `large-step` that is not a multiple of `step`
stops at the last step it reaches. A `value` written from code is still only moved into `min` and `max`.
