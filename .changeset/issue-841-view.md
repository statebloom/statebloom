---
'@statebloom/view': minor
---

**Breaking:** each diagnostic has one name (#841).

- `SignalStringifiedError` is now `BareSignalReadError`.
- `DefineViewInvalidAttributeError` is now `InvalidAttributeValueError`.
- `statebloom-help` no longer prints a former name (`Was:`), and its `--json` diagnostics have no `name`.
  Look a diagnostic up by its code, its anchor or the anchor in capitals: `SIGNAL_STRINGIFIED`, `STRICT_READ_UNTRACKED`
  and `INVALID_ATTRIBUTE_FALLBACK` are gone. No code and no anchor changed.
