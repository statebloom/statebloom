---
'@statebloom/view': minor
'@statebloom/ui': minor
---

The red tone is `danger` in tone values and utility keys, as in the `--sb-danger-*` tokens (#837), which do
not change. Nothing was published, so there are no aliases.

| Old                                                                    | New                                  |
| ---------------------------------------------------------------------- | ------------------------------------ |
| `tone="destructive"`, `tone: 'destructive'`                            | `tone="danger"`, `tone: 'danger'`    |
| `--color-destructive`, `--color-destructive-*`                         | `--color-danger`, `--color-danger-*` |
| `bg-destructive`, `text-destructive-soft-text` and the other utilities | `bg-danger`, `text-danger-soft-text` |
| the `destructive` group of `tokens.json`                               | `danger`                             |
| `CalloutMessages.destructive`                                          | `CalloutMessages.danger`             |
| `'destructive'` in `ForcedColorsTone`, `CalloutGlyph`                  | `'danger'`                           |
