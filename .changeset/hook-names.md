---
'@statebloom/ui': minor
'@statebloom/view': minor
'@statebloom/devtools': minor
---

**Breaking:** styling hooks, generated ids and derived test ids follow one rule each (#838).

| Old                                                    | New                                               |
| ------------------------------------------------------ | ------------------------------------------------- |
| switch `data-state="on                                 | off"`                                             | `data-state="checked                  | unchecked"` |
| context menu trigger `data-context-menu-open`          | `data-state="open                                 | closed"`                              |
| `--app-shell-top`                                      | `--sb-app-shell-top`                              |
| `data-sb-reject-notice`                                | `data-reject-notice`                              |
| `data-sb-sync-status`                                  | `data-sync-status`                                |
| `data-sb-conflict-notice`                              | `data-conflict-notice`                            |
| `data-dp-*`                                            | `data-date-picker-*`                              |
| `declarative-form-<n>-<field>-hint                     | error`                                            | `sb-declarative-form-<n>-<field>-hint | error`      |
| `declarative-form-control-<n>-<field>`                 | `sb-declarative-form-<n>-<field>-control`         |
| combobox and select option ids `…-opt-<n>`             | `…-option-<n>`                                    |
| devtools classes `sb-time-travel*`, `sb-signal-graph*` | `sb-time-travel-panel*`, `sb-signal-graph-panel*` |
| test id `<id>-input` (date picker)                     | `<id>.input`                                      |
| test ids `<id>-start-input`, `<id>-end-input`          | `<id>.startInput`, `<id>.endInput`                |
| test ids `<id>-lower`, `<id>-upper` (slider)           | `<id>.lower`, `<id>.upper`                        |
| test id `<id>.select-all` (checkbox group)             | `<id>.selectAll`                                  |
