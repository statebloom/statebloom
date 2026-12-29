---
'@statebloom/ui': minor
---

New: `<sb-file-input>` and `fileInput()`, a field for files. Write your own `<input type="file">` inside it,
or attributes:

```html
<sb-file-input hint="PDF, up to 5 MB each" max-size="5000000">
  <label for="docs">Attachments</label>
  <input type="file" id="docs" name="docs" accept=".pdf" multiple />
</sb-file-input>
<sb-file-input
  label="Attachments"
  name="docs"
  accept=".pdf"
  multiple
  max-size="5000000"
></sb-file-input>
```

A label of yours is styled like the other field labels, beside the input or around it. The input can also
stand inside its `<label>`, but VoiceOver with Safari then does not say its name.

Chosen files are a list with name, size and a Remove button, and files can be dropped on the field.
`accept`, `max-size`, `max-files` and `multiple` give a message that names the file and the limit. The server
must check every file again. `files` reads and writes the list, and `fileStates` shows the progress, the end
or the error of an upload that your application makes. The element sends nothing itself.

A translation of the message catalog needs the new group `fileInput`.
