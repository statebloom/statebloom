# Sessions with people

One file per session with a person who uses assistive technology, named `YYYY-MM-DD-<topic>.json`.
A session is about tasks on a page, not about one component, so it is no entry of a
[conformance record](../README.md). Nothing here is required, and no session holds a release back.

```json
{
  "date": "2027-01-31",
  "way": "Screen reader and touch. Uses a phone every day.",
  "technology": [
    { "name": "TalkBack", "version": "16.0", "platform": "Android", "device": "Pixel 9" }
  ],
  "commit": "0123456789abcdef0123456789abcdef01234567",
  "tasks": ["Choose a topic and send the contact form."],
  "findings": [
    { "text": "The hint of the message field was read twice.", "issue": 123 },
    { "text": "The reader spells the product name.", "reason": "The reader's own pronunciation." }
  ]
}
```

- `way` is how the person works with the computer, in words that do not identify them.
- `technology` lists each tool with its version and platform (`Windows`, `macOS`, `iOS`, `Android`),
  and with the device on iOS and Android.
- `commit` is the full hash of the checkout that served the page.
- Each finding has `issue`, the bug filed for it, or `reason`, why there is none.

The repository is public. Write no name, contact, employer, medical detail or quote that identifies a
person, and ask before you record a session at all. A field that is not listed above fails
`pnpm run check:conformance`.
