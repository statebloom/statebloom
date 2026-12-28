---
'@statebloom/ui': minor
'@statebloom/view': minor
---

New: `<sb-number-input>` and `numberInput()`, a field for a number:

```html
<sb-number-input label="Weight" name="weight" min="0" step="0.5" value="2.5"></sb-number-input>
```

It reads and shows the number as the user's locale writes it, and submits plain text such as `1234.5`. `value` is
a number or `null`. Text that is not clearly a number is refused with a message and stays in the field.
`formatOptions` takes the options of `Intl.NumberFormat`. It was not tested with a screen reader yet.

**`sb-declarative-form` uses it for `kind: 'number'`.** Before, a typed `1,5` became 15 in Chromium and WebKit.
What changes for you:

- The field reads and shows numbers in the user's locale. In German that is `1.234,5`, and `1.5` is refused.
- The draft and what is submitted keep their format: a text such as `'1234.5'`, or `''`. The text is now always
  the shortest one: a typed `1.50` is `'1.5'`, and `007` is `'7'`. Use `kind: 'input'` with
  `inputmode: 'numeric'` for a code.
- `1e3` is refused.
- A year would show as `1,984`. Give the field `formatOptions: { useGrouping: false }`, which is new.
- Leaving the field with text that is not a number shows the `enterNumber` message at once, not only on submit.
- The native input has no `type="number"`, no `name` and no fixed id. Find the field with
  `[name="count"]`, and the input inside it. Its two step buttons have the label in their names too, so a test
  that uses `getByLabel('Count')` finds three elements: use `getByRole('spinbutton', { name: 'Count' })`.

A translation of the message catalog needs the new group `numberInput`.

In `@statebloom/view/element`, an option of `declareElement()` can be `nullable: true`. It is then `null` while it is
empty, and writing `null` empties it where its default would show otherwise.
