---
'@statebloom/ui': minor
'@statebloom/view': minor
'@statebloom/devtools': minor
---

**Breaking:** every design token on `:root` starts with `--sb-` (#666). A property of your page
with a name like `--border` or `--surface` no longer restyles the components. There is no alias
for an old name.

The components of `@statebloom/ui` and `@statebloom/view`, the Catppuccin themes and the devtools
overlays read the new names. The overlays also stop reading `--surface-elevated`,
`--surface-sunken`, `--surface-warning`, `--text-primary` and `--text-warning`, which nothing
defined: on a page with `tokens.css` they follow its theme, and on a page without it their colors
stay as they were. Utility classes such as `bg-surface` and `text-app-fg`, the Tailwind
keys (`--color-surface`, `--radius-control`, `--text-2xs`) and the `--sb-radius-*` steps do not
change.

Migration: rename the property wherever your CSS or script sets or reads it, with the table below. An
old name that is left over paints nothing and raises no error, so search your code for each of them.

| Old name                 | New name                    |
| ------------------------ | --------------------------- |
| `--app-bg`               | `--sb-app-bg`               |
| `--app-fg`               | `--sb-app-fg`               |
| `--surface`              | `--sb-surface`              |
| `--surface-muted`        | `--sb-surface-muted`        |
| `--overlay`              | `--sb-overlay`              |
| `--border`               | `--sb-border`               |
| `--border-strong`        | `--sb-border-strong`        |
| `--border-control`       | `--sb-border-control`       |
| `--text-muted`           | `--sb-text-muted`           |
| `--text-soft`            | `--sb-text-soft`            |
| `--focus-ring`           | `--sb-focus-ring`           |
| `--accent-soft`          | `--sb-accent-soft`          |
| `--accent-soft-border`   | `--sb-accent-soft-border`   |
| `--accent-soft-text`     | `--sb-accent-soft-text`     |
| `--accent-strong`        | `--sb-accent-strong`        |
| `--accent-strong-hover`  | `--sb-accent-strong-hover`  |
| `--accent-contrast`      | `--sb-accent-contrast`      |
| `--success-soft`         | `--sb-success-soft`         |
| `--success-soft-border`  | `--sb-success-soft-border`  |
| `--success-soft-text`    | `--sb-success-soft-text`    |
| `--success-strong`       | `--sb-success-strong`       |
| `--success-strong-hover` | `--sb-success-strong-hover` |
| `--success-contrast`     | `--sb-success-contrast`     |
| `--warning-soft`         | `--sb-warning-soft`         |
| `--warning-soft-border`  | `--sb-warning-soft-border`  |
| `--warning-soft-text`    | `--sb-warning-soft-text`    |
| `--warning-strong`       | `--sb-warning-strong`       |
| `--warning-strong-hover` | `--sb-warning-strong-hover` |
| `--warning-contrast`     | `--sb-warning-contrast`     |
| `--danger-soft`          | `--sb-danger-soft`          |
| `--danger-soft-border`   | `--sb-danger-soft-border`   |
| `--danger-soft-text`     | `--sb-danger-soft-text`     |
| `--danger-strong`        | `--sb-danger-strong`        |
| `--danger-strong-hover`  | `--sb-danger-strong-hover`  |
| `--danger-contrast`      | `--sb-danger-contrast`      |
| `--info-soft`            | `--sb-info-soft`            |
| `--info-soft-border`     | `--sb-info-soft-border`     |
| `--info-soft-text`       | `--sb-info-soft-text`       |
| `--info-strong`          | `--sb-info-strong`          |
| `--info-strong-hover`    | `--sb-info-strong-hover`    |
| `--info-contrast`        | `--sb-info-contrast`        |
| `--neutral-soft`         | `--sb-neutral-soft`         |
| `--neutral-soft-border`  | `--sb-neutral-soft-border`  |
| `--neutral-soft-text`    | `--sb-neutral-soft-text`    |
| `--neutral-strong`       | `--sb-neutral-strong`       |
| `--neutral-strong-hover` | `--sb-neutral-strong-hover` |
| `--neutral-contrast`     | `--sb-neutral-contrast`     |
| `--focus-ring-width`     | `--sb-focus-ring-width`     |
| `--icon-stroke`          | `--sb-icon-stroke`          |
