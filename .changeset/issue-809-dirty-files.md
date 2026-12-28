---
'@statebloom/view': patch
'@statebloom/ui': patch
---

`isDirty` of a `FormAssociatedElement` becomes true when one `File`, `Blob`, `ArrayBuffer`, `DataView`, `RegExp`
or `Error` replaces another in the draft (#809). It stayed false, so a guard for unsaved changes let the edit
go. Two files are told apart by name, size, type and date, and two blobs by size and type.
