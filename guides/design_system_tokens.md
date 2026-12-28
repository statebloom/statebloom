# Design System — Token Implementation Record

> **Intent:** [`design_system_authoring.md`](./design_system_authoring.md) — read it first for the naming
> spine (§1) and CSS substrate (§2). This document is the concrete record: real token names, real values,
> real file locations.

Where the authoring guide describes the `@theme` bridge and the OKLCH palette, this document lists the exact
tokens, the files they live in, and their values.

**Scope.** This record covers the tokens `@statebloom/ui` ships (`packages/ui/tokens.json` and the
`tokens.css` generated from it) and, in sections marked "Contributors only", the way this repository
checks its own tokens. The public Tokens page on the docs site is this file without them.

## Where tokens live

`@statebloom/ui` ships one source of tokens, `packages/ui/tokens.json`, and one generated stylesheet,
`packages/ui/tokens.css`. The package's own theme is described below.

### The packaged theme (`@statebloom/ui`)

`@statebloom/ui` ships a minimal starting-point theme for standalone adopters. Its ownership shape is
worth knowing before you edit it:

| File                      | Role                                                                                                                                                 |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `packages/ui/tokens.json` | **Hand-edited source.** A [DTCG 2025.10](https://www.designtokens.org/TR/2025.10/format/) artifact: tool-neutral, portable, exported in the tarball. |
| `packages/ui/tokens.css`  | **Generated** from `tokens.json` by `scripts/gen-ui-tokens.mjs`. Exported. `node scripts/check-statebloom-generated.mjs` fails when it is stale.     |

A token change edits `tokens.json` and then runs `node scripts/gen-ui-tokens.mjs`. The naming and
emission rules below are what that script does.

**Naming.** A token's CSS name is its path segments joined by `-`: `sb-accent.soft-border` →
`--sb-accent-soft-border`. Every custom property on `:root` starts with `--sb-`, so it cannot
collide with a property of the page, and the generator fails on a `:root` token without the prefix.
Tailwind's keys and the utility classes leave it out: `--sb-accent-soft` is `--color-accent-soft` and
`bg-accent-soft`. Two documented modifiers, both recorded as `$extensions` in the artifact: a
group with `prefix: false` contributes no segment (used by `structural`, whose members are
`--sb-app-bg`, `--sb-surface`, … with no shared prefix), and a group's `$root` token (DTCG's name
for it) adds no segment (`destructive.$root` → `--color-destructive`). Two tokens that would get the same name
fail the generator.

**Emission.** `tokens.css` has these blocks: the light block (every color token with `rootVar !== false`
and no `theme: true`, as a fully resolved literal, except `--sb-focus-ring`, see below); the same tokens
of every other type on `:where(:root)`, so a nested `data-theme` does not set them back over an override
of yours; a media block for a token with a value per media condition (`--sb-target-min`); the density
blocks (`--spacing` under `data-density`, and the `--sb-control-*` heights, which are steps of it); the dark,
high-contrast and dark-high-contrast colour values, each pinned by `data-theme` and again inside its
`prefers-*` media query, written in that order so that dark plus `prefers-contrast: more` picks
dark-high-contrast; `@theme inline` (colours with
`bridge !== false`); a plain `@theme` (groups with `theme: true`: type, motion, container
breakpoints, shadows and layer tiers, theme-independent literals, so not routed through a runtime
swap); and `@media print`, which re-declares the light colours.

**Geometry tokens on `:root`.** `--sb-focus-ring-width` (2px) and `--sb-icon-stroke` (2) are `:root`
custom properties, so a runtime override moves every focus ring and icon. The bridge gives them
Tailwind keys: `--ring-width-focus` and `--outline-width-focus` (`ring-focus`, `outline-focus`) and
`--stroke-width-icon` (`stroke-icon`). The guard fails a numeric ring or outline width under a focus
variant (`focus-visible:ring-2`). The container breakpoints `--container-sb-sm/md/lg` (26, 40 and
48rem; `@sb-sm:` and so on) cannot be custom properties, as container queries do not read them, so
they are `@theme` literals.

**Aliases on `:root` are literals, except one.** An alias with a `:root` custom property of its own
is written as a copy of its target's value, so overriding the target does not move it. The
exception carries `follow: true`: `--sb-focus-ring` is
`--sb-focus-ring: var(--sb-accent-strong)` in every theme block, because a brand that re-points the
accent wants the ring re-pointed with it, and a ring left on the shipped accent beside brand-coloured
buttons and checkboxes reads as a different control. The ring stays legible because the accent's
`-strong` fill already has to reach 3:1 against the surfaces (it is the primary button's boundary);
the second generated table below checks the ring against `app-bg`, `surface` and `surface-muted` in
every theme, and `packages/ui/tokens.node.test.ts` fails under 3:1. The bridge is a different case:
`--color-destructive: var(--sb-danger-strong)` points at `--sb-danger-strong` because `destructive` is
`rootVar: false` and has no custom property of its own.

**Brand accent: which tokens per mode.** A brand re-points the six `--sb-accent-*` properties
(`-soft`, `-soft-border`, `-soft-text`, `-strong`, `-strong-hover`, `-contrast`) once per mode, in
the selectors `tokens.css` uses, and leaves `--sb-focus-ring` alone (it follows `--sb-accent-strong`):

| Mode                 | Pinned selector                             | OS selector (on `:root:not([data-theme]), [data-theme='system']`)  |
| -------------------- | ------------------------------------------- | ------------------------------------------------------------------ |
| `light`              | `:where(:root, [data-theme='light'], …)`    | none (the light block is the default)                              |
| `dark`               | `:where([data-theme='dark'])`               | `@media (prefers-color-scheme: dark)`                              |
| `high-contrast`      | `:where([data-theme='high-contrast'])`      | `@media (prefers-contrast: more)`                                  |
| `dark-high-contrast` | `:where([data-theme='dark-high-contrast'])` | `@media (prefers-color-scheme: dark) and (prefers-contrast: more)` |

`statebloom-theme`, a command of `@statebloom/ui`, writes these values from your design tokens and checks every
pair. By hand, keep each mode's shipped lightness and change hue and chroma. `packages/ui/README.md`
§ "A brand accent" has a complete stylesheet with values that pass in all four modes.

**The dark lightness ladder.** In the package's `dark` theme every tone family (`accent`, `success`,
`warning`, `danger`, `info`, `neutral`) sits on one OKLCH lightness ladder: `-soft` 0.254 (a tint
just above `surface`), `-soft-border` 0.413, `-soft-text` 0.771, a light `-strong` fill (0.68 to
0.78), `-strong-hover` 0.05 lighter than `-strong`, and a dark `-contrast` for text on the fill. Only
hue and chroma differ between tones. `neutral` uses chroma 0.004 to 0.01 at hue 264 and `info` uses
hue 245, as in the light and high-contrast themes; `accent` uses the light theme's teal, hue 222.
The surfaces, borders and text are a grey-blue at hue 250 with chroma 0.018 or less, and the
Catppuccin flavors share none of these values. The `dark-high-contrast` theme uses a wider
ladder on near-black surfaces (`app-bg` 0.19, `surface` 0.16, `surface-muted` 0.13): `-soft` 0.25,
`-soft-border` 0.62, `-soft-text` 0.93, `-strong` 0.87, `-strong-hover` 0.92 and `-contrast` 0.15,
with each chroma capped to stay inside sRGB, and borders at 0.6, 0.7 and 0.78. Its text pairs
measure 12:1 or more. `packages/ui/tokens.node.test.ts` fails when a tone's `-soft` fill stops being a
tint of `surface` (above 1.5:1 against it) or its `-strong` fill drops below 3:1 against `surface`,
in any of the four themes. Every `-strong` fill also reaches 3:1 against `surface-muted` (the track
of a toned `progress()` bar), in the four themes and in each Catppuccin flavor;
`packages/ui/src/catppuccin-contrast.node.test.ts` fails under it.

**Contrast of the pairs `button()` and `badge()` use.** WCAG 2 contrast ratios, computed from
`tokens.json` (OKLCH to linear sRGB to relative luminance, the model axe-core's `color-contrast`
uses) and written here by `scripts/gen-ui-tokens.mjs`, so the table changes with the values. Text
needs 4.5:1. The primary fill against `surface` is the button's own boundary, which needs 3:1
(SC 1.4.11). `accent` is a `button()` tone only. `destructive` reads the `danger-*` family. A primary button is `-contrast` text on
`-strong`, hovered on `-strong-hover`; a badge and a subtle button are `-soft-text` on `-soft`; an
outline or ghost button is `-soft-text` on `surface`, except `neutral`, which uses `app-fg`.

<!-- generated:ui-token-contrast -->

| Theme                | Tone          | Primary button text | Primary button text, hovered | Primary button fill on `surface` | Badge and subtle button text | Outline and ghost button text on `surface` |
| -------------------- | ------------- | ------------------- | ---------------------------- | -------------------------------- | ---------------------------- | ------------------------------------------ |
| `light`              | `accent`      | 7.25:1              | 9.18:1                       | 7.55:1                           | 9.27:1                       | 10.91:1                                    |
| `light`              | `neutral`     | 7.16:1              | 8.86:1                       | 7.48:1                           | 6.53:1                       | 17.78:1                                    |
| `light`              | `info`        | 5.28:1              | 6.72:1                       | 5.51:1                           | 6.58:1                       | 7.71:1                                     |
| `light`              | `success`     | 5.03:1              | 5.47:1                       | 5.03:1                           | 6.54:1                       | 7.61:1                                     |
| `light`              | `warning`     | 5.22:1              | 4.53:1                       | 3.61:1                           | 6.41:1                       | 7.31:1                                     |
| `light`              | `destructive` | 6.14:1              | 8.33:1                       | 6.58:1                           | 7.21:1                       | 8.28:1                                     |
| `dark`               | `accent`      | 7.16:1              | 8.55:1                       | 7.70:1                           | 7.78:1                       | 8.86:1                                     |
| `dark`               | `neutral`     | 9.14:1              | 10.84:1                      | 8.67:1                           | 7.66:1                       | 13.71:1                                    |
| `dark`               | `info`        | 7.55:1              | 8.99:1                       | 8.12:1                           | 7.71:1                       | 8.74:1                                     |
| `dark`               | `success`     | 7.96:1              | 9.50:1                       | 7.55:1                           | 7.87:1                       | 8.97:1                                     |
| `dark`               | `warning`     | 9.37:1              | 11.12:1                      | 8.89:1                           | 7.63:1                       | 8.62:1                                     |
| `dark`               | `destructive` | 5.47:1              | 6.63:1                       | 5.88:1                           | 7.44:1                       | 8.35:1                                     |
| `high-contrast`      | `accent`      | 8.66:1              | 11.01:1                      | 8.91:1                           | 13.22:1                      | 14.99:1                                    |
| `high-contrast`      | `neutral`     | 8.95:1              | 11.43:1                      | 9.21:1                           | 13.63:1                      | 19.12:1                                    |
| `high-contrast`      | `info`        | 8.89:1              | 11.36:1                      | 9.15:1                           | 13.59:1                      | 15.45:1                                    |
| `high-contrast`      | `success`     | 8.61:1              | 11.05:1                      | 8.86:1                           | 13.35:1                      | 15.10:1                                    |
| `high-contrast`      | `warning`     | 9.06:1              | 11.53:1                      | 9.32:1                           | 13.68:1                      | 15.62:1                                    |
| `high-contrast`      | `destructive` | 9.39:1              | 11.92:1                      | 9.66:1                           | 13.93:1                      | 16.09:1                                    |
| `dark-high-contrast` | `accent`      | 13.28:1             | 15.53:1                      | 13.10:1                          | 13.03:1                      | 15.80:1                                    |
| `dark-high-contrast` | `neutral`     | 13.27:1             | 15.53:1                      | 13.10:1                          | 13.02:1                      | 18.32:1                                    |
| `dark-high-contrast` | `info`        | 13.37:1             | 15.60:1                      | 13.19:1                          | 13.04:1                      | 15.86:1                                    |
| `dark-high-contrast` | `success`     | 13.72:1             | 15.93:1                      | 13.54:1                          | 13.11:1                      | 16.05:1                                    |
| `dark-high-contrast` | `warning`     | 13.33:1             | 15.58:1                      | 13.15:1                          | 13.04:1                      | 15.83:1                                    |
| `dark-high-contrast` | `destructive` | 12.90:1             | 15.29:1                      | 12.73:1                          | 12.98:1                      | 15.58:1                                    |

The focus ring (`--sb-focus-ring`) against the surfaces it is drawn on. It needs 3:1 (SC 1.4.11).

| Theme                | Focus ring on `app-bg` | Focus ring on `surface` | Focus ring on `surface-muted` |
| -------------------- | ---------------------- | ----------------------- | ----------------------------- |
| `light`              | 6.97:1                 | 7.55:1                  | 6.55:1                        |
| `dark`               | 7.16:1                 | 7.70:1                  | 8.15:1                        |
| `high-contrast`      | 8.66:1                 | 8.91:1                  | 8.29:1                        |
| `dark-high-contrast` | 12.46:1                | 13.10:1                 | 13.58:1                       |

<!-- /generated:ui-token-contrast -->

Adopter-facing documentation: `packages/ui/README.md` § Design tokens. To override these tokens, see
its "A brand accent" section: it names the six `--sb-accent-*` properties to redeclare in each mode and
leaves every other token inherited. The docs site's Token swatches page shows every colour in every theme.

## Every token, by group

The names in these tables are the public interface of the theme. Set one on `:root`, or on any element for
what is inside it. "Name from" says whose name it is:

- **StateBloom**: a custom property of `tokens.css`. It starts with `--sb-`.
- **Tailwind**: a key of Tailwind's own scale. The components read it, so it is part of the interface too.
  `tokens.css` does not set it: `styles.css` carries Tailwind's default, and an application with Tailwind
  has its own `@theme`, which wins whatever the import order is.
- **StateBloom, a Tailwind key**: a key `tokens.css` adds to Tailwind's theme, for a utility class.

Colors show the light value; the Token swatches page of the docs site has every theme.

### Page colors

| Name                  | Default                       | What it changes                                     | Name from  |
| --------------------- | ----------------------------- | --------------------------------------------------- | ---------- |
| `--sb-app-bg`         | `oklch(0.972 0.0053 106.5)`   | The page background.                                | StateBloom |
| `--sb-app-fg`         | `oklch(0.2074 0.0085 169.39)` | Text on the page and on a surface.                  | StateBloom |
| `--sb-surface`        | `oklch(1 0 0)`                | The background of cards, fields, menus and dialogs. | StateBloom |
| `--sb-surface-muted`  | `oklch(0.9507 0.0066 106.53)` | A quieter surface: tracks, headers, a hovered row.  | StateBloom |
| `--sb-overlay`        | `rgb(20 20 20 / 0.45)`        | The scrim behind a dialog or drawer.                | StateBloom |
| `--sb-border`         | `oklch(0.9103 0.0081 114.23)` | Lines that separate, such as a card edge.           | StateBloom |
| `--sb-border-strong`  | `oklch(0.8586 0.014 120.31)`  | A stronger line, such as an outline button.         | StateBloom |
| `--sb-border-control` | `oklch(0.63 0.014 120)`       | The edge of a control you operate, at 3:1.          | StateBloom |
| `--sb-text-muted`     | `oklch(0.4475 0.0182 170.29)` | Secondary text, such as a hint.                     | StateBloom |
| `--sb-text-soft`      | `oklch(0.4647 0.014 169.73)`  | Placeholders and days of the next month.            | StateBloom |
| `--sb-focus-ring`     | `var(--sb-accent-strong)`     | The focus ring and outline.                         | StateBloom |

### Tone colors

| Name                        | Default                       | What it changes                                                                                | Name from  |
| --------------------------- | ----------------------------- | ---------------------------------------------------------------------------------------------- | ---------- |
| `--sb-accent-soft`          | `oklch(0.9428 0.0158 216.67)` | A tinted background, in the brand color: the primary button, a checked box, a highlighted row. | StateBloom |
| `--sb-accent-soft-border`   | `oklch(0.8915 0.0258 215.15)` | The edge of the tinted background.                                                             | StateBloom |
| `--sb-accent-soft-text`     | `oklch(0.3546 0.053 220.45)`  | Text on the tinted background, on a surface and on the page.                                   | StateBloom |
| `--sb-accent-strong`        | `oklch(0.4414 0.0678 222.66)` | A filled button, or a mark in this color.                                                      | StateBloom |
| `--sb-accent-strong-hover`  | `oklch(0.3866 0.0594 222.46)` | The fill under the pointer and while pressed.                                                  | StateBloom |
| `--sb-accent-contrast`      | `oklch(0.9854 0.0045 214.33)` | Text on the fill.                                                                              | StateBloom |
| `--sb-success-soft`         | `oklch(0.9465 0.0166 162.74)` | A tinted background, in the success tone.                                                      | StateBloom |
| `--sb-success-soft-border`  | `oklch(0.8895 0.0343 160.37)` | The edge of the tinted background.                                                             | StateBloom |
| `--sb-success-soft-text`    | `oklch(0.4348 0.0852 158.38)` | Text on the tinted background, on a surface and on the page.                                   | StateBloom |
| `--sb-success-strong`       | `oklch(0.53 0.1 155)`         | A filled button, or a mark in this color.                                                      | StateBloom |
| `--sb-success-strong-hover` | `oklch(0.51 0.1 155)`         | The fill under the pointer and while pressed.                                                  | StateBloom |
| `--sb-success-contrast`     | `oklch(1 0 0)`                | Text on the fill.                                                                              | StateBloom |
| `--sb-warning-soft`         | `oklch(0.9551 0.0181 78.24)`  | A tinted background, in the warning tone.                                                      | StateBloom |
| `--sb-warning-soft-border`  | `oklch(0.8923 0.0394 78.56)`  | The edge of the tinted background.                                                             | StateBloom |
| `--sb-warning-soft-text`    | `oklch(0.4597 0.09 64.77)`    | Text on the tinted background, on a surface and on the page.                                   | StateBloom |
| `--sb-warning-strong`       | `oklch(0.625 0.1 78)`         | A filled button, or a mark in this color.                                                      | StateBloom |
| `--sb-warning-strong-hover` | `oklch(0.59 0.1 78)`          | The fill under the pointer and while pressed.                                                  | StateBloom |
| `--sb-warning-contrast`     | `oklch(0.178 0.006 264)`      | Text on the fill.                                                                              | StateBloom |
| `--sb-danger-soft`          | `oklch(0.9544 0.0166 26.65)`  | A tinted background, in the destructive tone and invalid fields.                               | StateBloom |
| `--sb-danger-soft-border`   | `oklch(0.8834 0.0416 29.08)`  | The edge of the tinted background.                                                             | StateBloom |
| `--sb-danger-soft-text`     | `oklch(0.4412 0.1363 28.46)`  | Text on the tinted background, on a surface and on the page.                                   | StateBloom |
| `--sb-danger-strong`        | `oklch(0.5003 0.1821 29.51)`  | A filled button, or a mark in this color.                                                      | StateBloom |
| `--sb-danger-strong-hover`  | `oklch(0.4254 0.1509 29.44)`  | The fill under the pointer and while pressed.                                                  | StateBloom |
| `--sb-danger-contrast`      | `oklch(0.9776 0.0109 24.32)`  | Text on the fill.                                                                              | StateBloom |
| `--sb-info-soft`            | `oklch(0.945 0.026 245)`      | A tinted background, in the info tone.                                                         | StateBloom |
| `--sb-info-soft-border`     | `oklch(0.885 0.045 245)`      | The edge of the tinted background.                                                             | StateBloom |
| `--sb-info-soft-text`       | `oklch(0.44 0.1 245)`         | Text on the tinted background, on a surface and on the page.                                   | StateBloom |
| `--sb-info-strong`          | `oklch(0.518 0.125 245)`      | A filled button, or a mark in this color.                                                      | StateBloom |
| `--sb-info-strong-hover`    | `oklch(0.462 0.112 245)`      | The fill under the pointer and while pressed.                                                  | StateBloom |
| `--sb-info-contrast`        | `oklch(0.985 0.005 245)`      | Text on the fill.                                                                              | StateBloom |
| `--sb-neutral-soft`         | `oklch(0.945 0.004 264)`      | A tinted background, in the neutral tone.                                                      | StateBloom |
| `--sb-neutral-soft-border`  | `oklch(0.88 0.006 264)`       | The edge of the tinted background.                                                             | StateBloom |
| `--sb-neutral-soft-text`    | `oklch(0.4429 0.006 264)`     | Text on the tinted background, on a surface and on the page.                                   | StateBloom |
| `--sb-neutral-strong`       | `oklch(0.4489 0.008 264)`     | A filled button, or a mark in this color.                                                      | StateBloom |
| `--sb-neutral-strong-hover` | `oklch(0.399 0.008 264)`      | The fill under the pointer and while pressed.                                                  | StateBloom |
| `--sb-neutral-contrast`     | `oklch(0.985 0.002 264)`      | Text on the fill.                                                                              | StateBloom |

Each color also has a Tailwind key without `sb-` (`--color-surface` for `bg-surface`), and
`--color-destructive`, `--color-destructive-soft` and the rest point at the `danger` family.

### Type

| Name                      | Default                                                                                              | What it changes                                                                                                                | Name from                  |
| ------------------------- | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | -------------------------- |
| `--sb-font-body`          | `system-ui, -apple-system, 'Segoe UI', sans-serif`                                                   | The font of an `sb-page`. For the whole page: `body { font-family: var(--sb-font-body) }`. Controls take the font around them. | StateBloom                 |
| `--sb-font-heading`       | `var(--sb-font-body)`                                                                                | The font of an `sb-heading`.                                                                                                   | StateBloom                 |
| `--font-mono`             | `ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, 'Liberation Mono', 'Courier New', monospace` | Shortcut keys and code in a component.                                                                                         | Tailwind                   |
| `--text-2xs`              | `0.6875rem`                                                                                          | The smallest text.                                                                                                             | StateBloom, a Tailwind key |
| `--text-2xs--line-height` | `1.4545`                                                                                             | Its line height.                                                                                                               | StateBloom, a Tailwind key |
| `--text-xs`               | `0.75rem`                                                                                            | Hints, errors and badges.                                                                                                      | Tailwind                   |
| `--text-sm`               | `0.875rem`                                                                                           | Labels, buttons, menus and body text in a component.                                                                           | Tailwind                   |
| `--text-base`             | `1rem`                                                                                               | Fields under 768px and controls of size `lg`.                                                                                  | Tailwind                   |
| `--text-lg`               | `1.125rem`                                                                                           | The title of a large empty state and the boxes of a one-time code.                                                             | Tailwind                   |
| `--text-xl`               | `1.25rem`                                                                                            | The title of a dialog or drawer.                                                                                               | Tailwind                   |
| `--font-weight-normal`    | `400`                                                                                                | Plain text.                                                                                                                    | Tailwind                   |
| `--font-weight-medium`    | `500`                                                                                                | Buttons and the current item.                                                                                                  | Tailwind                   |
| `--font-weight-semibold`  | `600`                                                                                                | Labels and titles.                                                                                                             | Tailwind                   |
| `--font-weight-bold`      | `700`                                                                                                | A warning in forced colors.                                                                                                    | Tailwind                   |

Each Tailwind size has a line height beside it (`--text-sm--line-height`). `styles.css` sets those of
`--text-lg` and `--text-xl` tighter than Tailwind does (see "Typography" below).

### Spacing and density

| Name        | Default   | What it changes                                                                    | Name from |
| ----------- | --------- | ---------------------------------------------------------------------------------- | --------- |
| `--spacing` | `0.25rem` | One step of every padding, gap, icon and control height. One value moves them all. | Tailwind  |

`data-density="compact"` sets `--spacing` to `0.2rem` on the element it is on, which can be `<html>`:

```html
<section data-density="compact">…</section>
```

Every control inside gets smaller, except the switch, whose size is fixed, and grid rows, whose height is
the `rowHeight` you give. What sits at 24px already, such as a breadcrumb link and a slider's thumb, stays
there. In an application with Tailwind your own spacing utilities inside that element tighten too. For
another value, or another density, write the rule yourself. The control heights follow it:

```css
[data-density='compact'] {
  --spacing: 0.22rem;
}
```

If your `@theme` has its own `--spacing`, do that for compact: CSS cannot compute the value from the one
it replaces.

### Control and target size

| Name              | Default                              | What it changes                                                                               | Name from  |
| ----------------- | ------------------------------------ | --------------------------------------------------------------------------------------------- | ---------- |
| `--sb-control-sm` | `calc(var(--spacing, 0.25rem) * 8)`  | Minimum height of a button, field or select trigger of size `sm`: 32px.                       | StateBloom |
| `--sb-control-md` | `calc(var(--spacing, 0.25rem) * 10)` | The same for `md`, the default: 40px.                                                         | StateBloom |
| `--sb-control-lg` | `calc(var(--spacing, 0.25rem) * 12)` | The same for `lg`: 48px.                                                                      | StateBloom |
| `--sb-target-min` | `24px`                               | Smallest height of what a pointer operates, and smallest width of a button with only an icon. | StateBloom |

`--sb-target-min` is `44px` where any pointer is coarse (`any-pointer: coarse`), so controls are larger on a
phone, a tablet and a laptop with a touch screen. These are the sizes in success criteria 2.5.8 (AA) and 2.5.5 (AAA).
Two things stay smaller than 44px: grid rows, whose height you set, and breadcrumb links, which are text
in a line. A checkbox and a switch keep their size and their row grows. A slider keeps its thumb and the
area around its track grows. A day in the date picker grows in height only. A control height you set below
`--sb-target-min` does not go under it.

### Dialog and drawer padding

| Name                   | Default                             | What it changes                                                       | Name from  |
| ---------------------- | ----------------------------------- | --------------------------------------------------------------------- | ---------- |
| `--sb-overlay-padding` | `calc(var(--spacing, 0.25rem) * 6)` | The padding of the panel of every dialog and drawer: 24px by default. | StateBloom |

### Radius

| Name               | Default               | What it changes                            | Name from                  |
| ------------------ | --------------------- | ------------------------------------------ | -------------------------- |
| `--sb-radius-sm`   | `6px`                 | Badges.                                    | StateBloom                 |
| `--sb-radius-md`   | `10px`                | Controls, menus and popups.                | StateBloom                 |
| `--sb-radius-lg`   | `16px`                | Cards, dialogs, drawers and panels.        | StateBloom                 |
| `--sb-radius-xl`   | `24px`                | No component; for your own large surfaces. | StateBloom                 |
| `--radius-control` | `var(--sb-radius-md)` | `rounded-control`.                         | StateBloom, a Tailwind key |
| `--radius-surface` | `var(--sb-radius-lg)` | `rounded-surface`.                         | StateBloom, a Tailwind key |

### Focus ring and icons

| Name                    | Default                      | What it changes                                | Name from                  |
| ----------------------- | ---------------------------- | ---------------------------------------------- | -------------------------- |
| `--sb-focus-ring-width` | `2px`                        | The width of every focus ring and outline.     | StateBloom                 |
| `--sb-icon-stroke`      | `2`                          | The stroke width of icons, on a 24 by 24 grid. | StateBloom                 |
| `--ring-width-focus`    | `var(--sb-focus-ring-width)` | `ring-focus`.                                  | StateBloom, a Tailwind key |
| `--outline-width-focus` | `var(--sb-focus-ring-width)` | `outline-focus`.                               | StateBloom, a Tailwind key |
| `--stroke-width-icon`   | `var(--sb-icon-stroke)`      | `stroke-icon`.                                 | StateBloom, a Tailwind key |

### Motion

| Name                         | Default                        | What it changes                     | Name from                  |
| ---------------------------- | ------------------------------ | ----------------------------------- | -------------------------- |
| `--transition-duration-fast` | `120ms`                        | Hover, press and a turning chevron. | StateBloom, a Tailwind key |
| `--transition-duration-base` | `200ms`                        | `duration-base`.                    | StateBloom, a Tailwind key |
| `--transition-duration-slow` | `300ms`                        | `duration-slow`.                    | StateBloom, a Tailwind key |
| `--ease-standard`            | `cubic-bezier(0.4, 0, 0.2, 1)` | The easing of those transitions.    | StateBloom, a Tailwind key |

### Container breakpoints

Container queries cannot read a custom property, so these are fixed when the CSS is built.

| Name                | Default | What it changes                                        | Name from                  |
| ------------------- | ------- | ------------------------------------------------------ | -------------------------- |
| `--container-sb-sm` | `26rem` | `@sb-sm:`: pagination shows page numbers.              | StateBloom, a Tailwind key |
| `--container-sb-md` | `40rem` | `@sb-md:`: the buttons of a form sit side by side.     | StateBloom, a Tailwind key |
| `--container-sb-lg` | `48rem` | `@sb-lg:`: the actions of an item sit beside its text. | StateBloom, a Tailwind key |

### Shadow

| Name               | Default                                                                | What it changes                           | Name from                  |
| ------------------ | ---------------------------------------------------------------------- | ----------------------------------------- | -------------------------- |
| `--shadow-raised`  | `0 1px 2px 0 rgb(0 0 0 / 0.06), 0 1px 3px 0 rgb(0 0 0 / 0.08)`         | Cards.                                    | StateBloom, a Tailwind key |
| `--shadow-sticky`  | `0 1px 2px 0 rgb(0 0 0 / 0.05), 0 4px 6px -4px rgb(0 0 0 / 0.08)`      | No component; for your own pinned header. | StateBloom, a Tailwind key |
| `--shadow-overlay` | `0 10px 15px -3px rgb(0 0 0 / 0.1), 0 4px 6px -4px rgb(0 0 0 / 0.1)`   | Menus and popups.                         | StateBloom, a Tailwind key |
| `--shadow-toast`   | `0 20px 25px -5px rgb(0 0 0 / 0.12), 0 8px 10px -6px rgb(0 0 0 / 0.1)` | Toasts.                                   | StateBloom, a Tailwind key |

### Layers

| Name                | Default      | What it changes                           | Name from                  |
| ------------------- | ------------ | ----------------------------------------- | -------------------------- |
| `--z-index-base`    | `0`          | Normal flow.                              | StateBloom, a Tailwind key |
| `--z-index-raised`  | `10`         | Above its neighbors.                      | StateBloom, a Tailwind key |
| `--z-index-sticky`  | `30`         | No component; for your own pinned header. | StateBloom, a Tailwind key |
| `--z-index-overlay` | `50`         | Popups.                                   | StateBloom, a Tailwind key |
| `--z-index-toast`   | `100`        | Toasts.                                   | StateBloom, a Tailwind key |
| `--z-index-dev`     | `2147483000` | Debugging overlays.                       | StateBloom, a Tailwind key |

## The token↔utility bridge (`@theme`)

`tokens.css` declares two `@theme` blocks:

- **`@theme inline { … }`** — the **color bridge**. Each runtime-swappable color property gets a `--color-<name>`
  entry pointing at it: `--color-accent-strong: var(--sb-accent-strong)`. `inline` is load-bearing — it compiles
  `bg-accent-strong` to `background-color: var(--sb-accent-strong)` **directly**, so a runtime theme switch (which
  rewrites `--sb-accent-strong` on `<html>`) is followed instantly. A non-inline block would freeze the value. This is
  the same pattern shadcn/ui uses for its light/dark variables.
- **`@theme { … }`** — the **static scale** (the `text-2xs` size, motion, container breakpoints, shadows
  and layer tiers), literal values, no indirection.

**Token name is the utility name** (north star §2.1): `--color-success-soft` → `bg-success-soft` /
`text-success-soft`; `--text-2xs` → `text-2xs`; `--shadow-raised` → `shadow-raised`. The sizes, spacing and
weights that `tokens.css` does not define (`text-lg`, `p-2`, `font-semibold`) come from Tailwind's own
default theme, and are part of the interface (see the tables above). Utilities are generated on demand (Tailwind v4 JIT).

**Only the names `tokens.css` bridges exist as utilities.** Each tone is bridged by its suffixed names
(`--color-success-soft`, `--color-success-strong`, …), and there is no bare `--color-success`,
`--color-warning`, `--color-info`, `--color-neutral` or `--color-accent`, so `bg-success` and `bg-accent`
compile to nothing. The bare names that do exist are `--color-destructive`, `--color-overlay` and the
structural ones (`bg-surface`, `text-app-fg`, `border-border`). `pnpm run check:doc-examples` compiles the
classes the docs show against `tokens.css` and fails on one that produces no rule.

Every color key is bridged **verbatim**, with no key renamed, so the arbitrary-value form
`bg-[color:var(--sb-accent-strong)]` and the bridged utility `bg-accent-strong` both resolve to the same property.
`@statebloom/ui`'s radius steps are `--sb-radius-sm/-md/-lg/-xl` (6, 10, 16 and 24px). They are **not** named
`--radius-md`/`--radius-lg`: those are Tailwind's own keys, and redeclaring them would resize every `rounded-md`
and `rounded-lg` in the adopter's app (`packages/ui/styles.node.test.ts` fails if the shipped stylesheet does). The
bridge adds two new Tailwind radius keys instead, `--radius-control: var(--sb-radius-md)` and
`--radius-surface: var(--sb-radius-lg)`, which give `rounded-control` (buttons, fields, menus, popups) and
`rounded-surface` (cards, dialogs, drawers, panels). The components use only those two spellings, plus
`rounded-[calc(var(--sb-radius-md)-4px)]` for an item nested inside a `p-1` control.

## Color tokens — OKLCH

All color tokens are authored in **OKLCH** (north star §2.2), in every theme. Translucent overlays stay `rgba()`
(alpha, intentionally black-based); radius stays `px`.

**Converting a hex value:** use the Björn Ottosson / CSS Color 4 reference transform (gamma-expand sRGB → linear
→ LMS → OKLab → OKLCH), rounded to L 4dp / C 4dp / H 2dp. The round-trip error is well under 1/255 per channel,
so the converted color is visually identical to the hex. Spot-check anchors: `#ffffff → oklch(1 0 0)`,
`#000000 → oklch(0 0 0)`, `#ff0000 → oklch(0.628 0.2577 29.23)`.

## Typography

`@statebloom/ui` defines one type token of its own, `--text-2xs` (0.6875rem, line-height 1.4545), which
`text-2xs` uses. Every other size, weight and leading comes from Tailwind's default theme, which
`styles.css` includes, except that `styles.css` sets the line-heights of `text-lg` and `text-xl` to
`calc(1.6 / 1.125)` and `calc(1.7 / 1.25)`, tighter than Tailwind's. An adopter's own `@theme` value for
any of them wins in every load order, because the island declares its theme block in
`@layer theme { :where(:root), :where(:host) { … } }`. A hand-written rule that sets
`font-size: var(--text-X)` must also set `line-height: var(--text-X--line-height)`, as the `text-X`
utilities do.

## Type roles

One named typography hierarchy for the shared form primitives (`input`/`combobox`/`slider`/`date-picker`/
`field`/`formClasses`) and the Card primitive's own docs/gallery. It is a **named convention over existing
classes** and adds no new type-scale tokens.

| Role    | Classes                                              | Use                         |
| ------- | ---------------------------------------------------- | --------------------------- |
| `label` | `text-sm font-semibold`                              | Form field labels           |
| `help`  | `text-xs` + `text-text-muted`                        | Field help/description text |
| `error` | `text-xs font-medium` + `text-destructive-soft-text` | Field validation error text |
| `title` | `text-base font-semibold`                            | Card title                  |
| `body`  | `text-sm` + `text-text-muted`                        | Card body text              |

`text-text-muted` is the muted-text utility (`--color-text-muted` → `--sb-text-muted`, `tokens.css`);
`text-destructive-soft-text` is the danger/destructive soft-text utility (`--color-destructive-soft-text`,
shared with `danger-soft-text` per the D4 tone-alias policy below). Both are used by
the `input` and `card` primitives and `packages/view/src/forms/field.ts`.

**No size tokens of its own.** The roles name the existing `text-sm`/`text-xs`/`text-base`,
`font-medium`/`font-semibold` and muted/danger text utilities as one convention.

Card is a generic container (no owned content typography); the `title`/`body` roles are a **documented
convention** for what consumers put inside it (see `card.ts`'s own doc-comment example and the gallery's
Card section). Card enforces none of it in its own rendering logic.

## Cascade layers in the island stylesheet

`styles.css` declares `@layer theme, statebloom.base, statebloom.components;`. Tailwind's theme (and
`tokens.css`, which is inlined into it) is in `theme`, the `box-sizing` reset is in `statebloom.base`, and every
utility class is in `statebloom.components`. These are layers of the shipped stylesheet only. An unlayered
rule of your own beats all of them, whatever the load order, and a statement you place before the stylesheet
(`@layer reset, theme, statebloom, overrides;`) can order your layers around them. `tokens.css` imported on its
own declares no layers: every selector in it has zero specificity, so a `:root` override of yours wins.
`packages/ui/README.md` § "No-build / island styling" has the details.

## Semantic tone roles (D4)

The **generic-layer tone vocabulary is the industry norm** (north star §1): `neutral` / `info` / `success` /
`warning` / `destructive`.

- **`destructive`** is an **alias** over the `danger-*` family
  (`--color-destructive: var(--sb-danger-strong)`, etc.): the market-normal spelling, with no color values of its
  own. `danger-*` stays for continuity with existing consumers. Per D4, `destructive`/`danger` are
  reserved for destructive **actions** (delete, revoke) and form validation — an affordance, **never** a
  status-of-work verdict.
- **`success`/`warning`** are bridged as-is.
- **`info` and `neutral`** are first-class OKLCH families (`--sb-info-*`/`--sb-neutral-*`) in every theme; neither
  is an alias. Their values are on the docs site's Token swatches page.
- **`attention` / `change`** are not tones of `@statebloom/ui`. An application that wants
  theme-level, non-verdict emphasis defines its own; they are not renames of `danger-*`/`warning-*`.

<!-- site:omit -->

## Enforcement policy (D3)

> **Contributors only.** This section describes how this repository checks and demonstrates its
> tokens. The public Tokens page leaves it out.

The policy is two-tier:

1. **Hard-ban raw palette-color utilities in changed files.** `bg-red-50`, `text-blue-600`, `border-green-500`, and
   any other literal Tailwind palette color are disallowed for files a change touches. Color must come through a
   semantic token utility (`bg-success-soft`, `text-destructive-soft-text`) or, transitionally, the arbitrary
   `bg-[color:var(--token)]` form. This keeps color themeable and on-taxonomy.
2. **Tailwind's default spacing/type utilities stay legal.** `p-2`, `gap-4`, `text-sm`, `font-medium` remain fine
   everywhere (they resolve through the `@theme` scale). No magic-number spacing/font-size may be
   introduced in touched files — reference the scale.

**The guard:** `pnpm run check:design-tokens`. It covers `packages/ui/src` and `packages/view/src`, the
published `@statebloom/ui` and `@statebloom/view` layer, which is held to the same standard as the app that
consumes it. The checks of token names at the end of the list cover more. The published layer is scanned whole on every run
(`node scripts/statebloom-guards/design-tokens.mjs`) and carries no grandfathered violation. Its checks:

- **Palette color** — raw Tailwind palette-color utilities, per rule 1 above, including `black` and
  `white` (`bg-black/40`; the modal scrim is `bg-overlay`).
- **Focus-ring width** — a numeric `ring-*` or `outline-*` width under a focus variant
  (`focus-visible:ring-2`); focus indicators use `ring-focus` / `outline-focus`
  (`--sb-focus-ring-width`). Test files are exempt.
- **Class constants** — `BTN_*`/`CARD_*`/`BADGE_*` class constants (ad-hoc substitutes for the shared
  primitives).
- **Inline `<svg>`** — inline `<svg>` markup; icons come from the
  shared registry via `icon('Name', opts)`. Exempt by role: the
  registry itself (`packages/view/src/icon.ts`), the data-driven
  polyline primitive `packages/ui/src/sparkline.ts`, the tone glyphs of `sb-callout`
  (`packages/ui/src/callout-icons.ts`, which must show without a host's catalog), and `*.test.ts` files
  (a11y/render tests assert against rendered `<svg>` output).
- **z-index** — raw `z-*` / `z-[...]` utilities outside the six named layer tiers below.
- **Theme key** — a named `z-<name>` or `shadow-<name>` class (with or without a variant) that
  compiles to nothing. The guard compiles every such class in shipped source with Tailwind, against
  Tailwind's default theme plus `packages/ui/tokens.css`, and fails when there is no rule, which
  happens when no `--z-index-<name>` or `--shadow-<name>` key exists. `packages/ui/styles.node.test.ts`
  checks the same classes against the compiled `styles.css`.
- **Logical properties** — physical `ml-*`/`mr-*`/`pl-*`/`pr-*` utilities in the primitive layer
  (`packages/ui/src`); use `ms-*`/`me-*`/`ps-*`/`pe-*`.
  `packages/view/src` is excluded: it is headless behaviour and holds no styled primitives.
- **Token names**: in the packages, the site, the examples and the guides, a token by its name from before
  the `--sb-` prefix, and a read of a `--sb-` property that no file declares.
- **Page names**: in the shipped source of every package, `@statebloom/devtools` included, a read of a
  property without the prefix that neither `tokens.css`, Tailwind's default theme nor a package declares.
  A page may use that name for its own purpose, and would restyle the component by accident.

Every check matches against comment-blanked source (the comment/string-aware scanner in
`scripts/lib/blank-js-comments.mjs`), so a comment that merely
_describes_ a banned pattern is not a violation. Every check has a negative control, a planted violation the
guard must fail on (`pnpm run test:guards`).

The guard does **not** flag an arbitrary `bg-[color:var(--…)]` where a bridged utility exists, and does not
enforce the `@layer` order.
<!-- /site:omit -->

## Layer (z-index) + elevation (shadow) scale

Static, non-per-theme axes — same reasoning as typography/spacing: stacking order and shadow depth don't vary by
theme, so both are declared once in the `@theme` block of `tokens.css`.

### Layer tiers (`--z-index-*` → `z-<name>`)

Six named tiers, ascending, with a single clear total order. `@statebloom/ui` defines all six in
`packages/ui/tokens.json` (the `layer` group), so `tokens.css` and `styles.css` carry the same values:

| Tier      | Value        | Role                                                                                        |
| --------- | ------------ | ------------------------------------------------------------------------------------------- |
| `base`    | `0`          | Default document flow / explicitly-backgrounded decoration with no stacking need of its own |
| `raised`  | `10`         | Small, **local** stacking above immediate sibling content only — never a page-level overlay |
| `sticky`  | `30`         | Content pinned in normal page flow via `position: sticky`                                   |
| `overlay` | `50`         | Page-level overlays: scrims, panels, dropdowns, floating toolbars/notices                   |
| `toast`   | `100`        | Transient notifications — must win over `overlay`                                           |
| `dev`     | `2147483000` | Devtools/debug-only overlays — far above every app tier so a debugging aid is never hidden  |

`base < raised < sticky < overlay < toast < dev`.

**Why these values.** `raised`, `overlay` and `toast` keep the values the primitives shipped with.
`sticky` at 30 sits 20 from each neighbour, so a host can add a tier between `raised` and
`sticky` or between `sticky` and `overlay` without renumbering. `dev` is 2147483000, 647 below the
largest 32-bit z-index, because a debugging aid has to stay above host code that sets its own
`z-[9999]` outside this scale; it is also the value `@statebloom/devtools` falls back to when
`--z-index-dev` is not defined, so its panels stack the same with or without `tokens.css`. The
devtools panels are plain CSS injected at runtime (they use no Tailwind classes), so they read
`var(--z-index-dev, 2147483000)` rather than the `z-dev` utility.

**Native `<dialog>` and the top layer.** `OverlayElement` (the modal element `dialog()` and `drawer()` build on) calls `.showModal()`, which renders the dialog in the browser's **top
layer**, a distinct stacking structure defined by the HTML/CSS spec, entirely separate from the normal z-index
stacking context tree. A top-layer element always paints above every element in ordinary stacking contexts,
**regardless of z-index value**, and this cannot be overridden by giving something a bigger number. There is
therefore **no token for it**: assigning one would misrepresent it as another rung on this ladder, when
structurally it sits **above `dev` and everything else, unconditionally**. Treat the top layer as an implicit
tier above `dev` that CSS does not name.

### Elevation (shadow) tokens (`--shadow-*` → `shadow-<name>`)

Four tokens, all defined in `packages/ui/tokens.json` (the `shadow` group), named after the **same tiers** they
conceptually pair with, and deliberately **not** `sm/md/lg/xl`, which would silently override Tailwind's own
built-in shadow scale (`shadow-sm`/`shadow-md`/`shadow-lg`) that existing components use:

| Token              | Pairs with tier | Reasoning                                                              |
| ------------------ | --------------- | ---------------------------------------------------------------------- |
| `--shadow-raised`  | `raised`        | Subtle local lift — smallest step, close to Tailwind's own `shadow-sm` |
| `--shadow-sticky`  | `sticky`        | A whisper of separation below a pinned header                          |
| `--shadow-overlay` | `overlay`       | Clear depth for a page-level panel/dropdown/toolbar                    |
| `--shadow-toast`   | `toast`         | Deepest, most diffuse — a toast floats highest and most separated      |

`base` and `dev` intentionally have **no** shadow token: `base` content is flush with the page (Tailwind's own
`shadow-none` covers an explicit reset), and the dev inspector keeps its own bespoke `box-shadow` in
`dev/inspector.css`, a debug-only affordance that is not part of the shared design language.

**Adoption.** Existing `shadow-sm`/`shadow-md`/`shadow-lg` usages are Tailwind's own tokenized shadow scale and
contain no magic numbers, so they are not a rule violation; move a component to the tier-named token when it is next
touched, per design_system_authoring.md's "smallest API that works" philosophy. The shared primitives use the tier
tokens: **card** (`shadow-raised`), the **date-picker** popover and **combobox** listbox (`z-overlay` +
`shadow-overlay`), and the **toast** card (`z-toast` + `shadow-toast`). See "Dark-mode elevation policy:
border-led" below for why each of them keeps its border.

### Dark-mode elevation policy: border-led

The four `--shadow-*` tokens above are a **single literal value per tier** and carry no per-theme data: unlike the color
tokens, they are declared once in `tokens.css`'s `@theme` block and do not vary across the light,
dark, high-contrast and Catppuccin themes. A `rgb(0 0 0 / X)` shadow has good contrast composited over a light canvas and very
little over an already near-black dark canvas, so the shadow all but disappears in dark themes.

What keeps an elevated surface legible in dark themes is a **border**. Each of the four shared
primitives that use a shadow tier pairs it with a real, always-on border in every theme:

- `card.ts`'s `cardBase` carries a bare `border` (tone-colored via `cardTones`, e.g. `border-border` for
  `neutral`).
- `date-picker.ts`'s `dialogBase` carries `border border-border`.
- `combobox.ts`'s `listboxBase` carries `border border-border`.
- `toaster-element.ts`'s toast card carries a bare `border` plus a tone-colored border from `TYPE_CLASS`
  (`border-destructive-soft-border` / `border-success-soft-border` / the neutral default).

In a dark theme, that border is what a user perceives as "this surface is separated from the canvas"; the shadow
adds a secondary depth cue that mostly reads in light themes. Any primitive that adopts one of the four
`shadow-<tier>` utilities should pair it with a real border for the same reason, rather than relying on the
shadow alone to read in dark themes.

### Verifying the utilities

`pnpm run check:design-tokens` compiles every named `z-<name>` and `shadow-<name>` class in shipped source
with Tailwind against `tokens.css` and fails on one that produces no rule. `pnpm run check:doc-examples`
does the same for the utility classes the docs show.

<!-- site:omit -->

## Component gallery

> **Contributors only.** This section describes how this repository checks and demonstrates its
> tokens. The public Tokens page leaves it out.

`examples/gallery` renders the owned primitives in isolation, in every gallery theme, and
`pnpm check:gallery` checks it in real browsers. This section is the "how do I add to it" reference.

### Testing (`pnpm check:gallery`)

`scripts/check-gallery.mjs` (`pnpm check:gallery`, run in CI by the `gallery` job, one runner per
engine, and in WebKit on macOS by the `macos-webkit-keyboard-on` and `macos-webkit-keyboard-off`
jobs) builds `examples/gallery`, serves its `dist/` and
loads it in headless Chromium, Firefox and WebKit. Every check below runs in each engine. Its header
comment is the full description. It checks:

- **Axe**, in each of the eight gallery themes, on the page and again with each overlay open that a
  `data-gallery-open` trigger opens: WCAG 2.0, 2.1 and 2.2 A and AA rules, `color-contrast` included.
  Accepted violations are in `scripts/gallery-axe-exceptions.json`.
- **Non-text contrast**, in each theme, on the page and in each open overlay: the highlight of the
  active row in a menu, list or command palette, the edge of a text field, and a separator's line, at
  rest and under the pointer, have 3:1 against the colour next to them (SC 1.4.11). axe has no rule
  for this. `scripts/lib/gallery-contrast.mjs` lists the marks.
- **Reflow**: the light theme again at 320 by 256 CSS px (a 1280 by 1024 screen at 400% zoom), axe
  included. The page does not scroll horizontally, no demo is wider than its frame, and each open
  overlay lies inside the viewport and holds nothing that scrolls sideways.
- **Forced-colors focus**: with forced colors emulated, every control that Tab reaches on the page
  and inside each open overlay draws a computed focus outline (see "Focus indicators" below).
- **Forced-colors state**: with forced colors emulated, in Chromium and Firefox, each state shown on
  the page and in each open overlay (checked, selected, highlighted, current, invalid, disabled,
  filled up to a value, a loading ring's gap) can still be seen: the element is screenshotted with and without the state's styling, and
  the two pictures must differ. `scripts/lib/gallery-states.mjs` lists the states; an element in a
  state the list does not cover fails too.
- **Forced-colors shape**: on the same pages, a control with a visible fill or border in the theme's
  own colours keeps one in forced colors, as do each field, popup, arrow, separator line and icon, at
  3:1. Chromium also measures a dark system palette. `FORCED_MARKS` in
  `scripts/lib/gallery-contrast.mjs` lists them.
- **Reduced motion**: with `prefers-reduced-motion: reduce`, every transition, CSS animation and Web
  Animation that starts while the page loads, while each overlay opens, changes and closes, and while
  each control is operated is recorded. Two things may run: a change of colour or opacity of at most
  300ms (the `slow` duration token), and an endless rotation in place of a ring up to 48px inside
  `role="status"` or `aria-busy="true"`, since a still loading ring looks hung. An indeterminate
  progress bar and a skeleton stand still. `scripts/lib/gallery-motion.mjs` has the rule.
- **Target size**: every visible, enabled interactive element on the page and in each open overlay
  measures at least 24 by 24 CSS px, or has a `<label>` that does (SC 2.5.8), at both densities.
- **Touch target**: with a coarse pointer each of them is 44 CSS px high, or has a `<label>` that is, or
  has 44px of room, and nothing is wider than a screen of 320px. This is the library's own rule.
- **Text spacing**: with SC 1.4.12's line, letter, word and paragraph spacing applied over the
  page's styles, no text is cut off by an `overflow: hidden` or `clip` box, or overlaps other text,
  where it was not before, at both densities. A virtual list or table cell may end its one line in an ellipsis.
- **Keyboard**: Tab from the top of the page to the end finds no stop without a visible focus
  indicator, outside the viewport or second inside one composite widget, no focus on `<body>` before
  the end and no trap. Each overlay is opened with its pattern's key; focus must land in it, Tab
  must cycle inside a modal one, Escape must return focus to the trigger, and a non-modal one must
  close when Tab leaves it. An overlay opened from inside another (a submenu, a select in a dialog)
  closes alone and returns focus the same way. A control with `aria-haspopup` and no
  `data-gallery-open` fails, since nothing would open its popup. The Tab walk and the containment check are `tabWalk` and
  `expectFocusContained` from `@statebloom/testing`.
- **Right to left**: at `?dir=rtl` in the light theme, measured geometry: the reflow
  measurements above at 320 CSS px, the focused skip link on screen, each switch thumb inside its track with "on" left of
  "off" (and the reverse inside a `dir="ltr"` island), the toast stack at the inline end and
  directional icons mirrored.

A failure that another open issue owns, and a target-size exception that SC 2.5.8 allows, is listed
in `scripts/gallery-check-exceptions.json` with the issue number or the exception and a reason. A
touch-target entry has only the reason. An
entry with `"when": "macos-default-tab"` applies only to WebKit on macOS with the system's keyboard
navigation off, where Safari's Tab skips buttons and links. The list currently has no such entry. In a full run an entry that matches
nothing fails, so the list shrinks as those issues are fixed.

This repository has no screenshot (visual-regression) test: no committed baselines, no
`toHaveScreenshot()`, and no gate that ties a token change to a baseline update. A change that moves
pixels without failing one of the checks above is caught only in review. jsdom and happy-dom have no
layout engine, so a unit test cannot stand in for any of these checks.

### Adding a new primitive to the gallery

Add one file, `examples/gallery/src/sections/<id>.ts`, as "Adding a section" in
`examples/gallery/README.md` describes. Every file in that directory is rendered and checked; there
is no list to update. Give each control that opens an overlay a `data-gallery-open` attribute (and
`data-gallery-close` when Escape does not close the overlay) so that `pnpm check:gallery` opens it,
a control inside another overlay included. A primitive with a new way to show a state needs an entry
in `scripts/lib/gallery-states.mjs`.
To check one section quickly: `pnpm check:gallery --browser chromium --section <id> --theme light`.
<!-- /site:omit -->

## Forced-colors policy

StateBloom is authored for `forced-colors: active` (Windows High Contrast and equivalents), not only tested for
it: each covered component carries an explicit forced-colors rule. `pnpm check:gallery` renders the
gallery with forced colors emulated and checks the focus outline of every control Tab reaches (see
"Focus indicators," below) and that each state the gallery shows can still be seen; unit tests check
the classes each component emits. This section is the policy; the implementation lives at the
call sites cited below and in no single central file (see "Where the rules live," below).

### What forced-colors actually does

`forced-colors: active` replaces the author's palette wholesale: `background-
color`, `color`, non-`SystemColor` `border-color`, and `box-shadow` all resolve to a small, fixed
system palette, regardless of the app's own `--*` theme tokens. Every ADR-0008 `data-*` state that
is styled as a pure background/border color swap — `data-selected`, `data-invalid`, `data-disabled`,
`data-dragging`, and every tone's `-soft`/`-soft-border`/`-soft-text` triplet — collapses to
indistinguishable system colors unless it also carries a channel the UA does not override.

### The channels that survive (the policy)

| Channel                                                                | Survives because                                                                                                                                                                                                                    | Used for                                                                                     |
| ---------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `outline-style` + an explicit `SystemColor` keyword on `outline-color` | `outline` is a distinct CSS property from `box-shadow` (which forced-colors suppresses to `none`), and an author-specified `SystemColor` value (`Highlight`, `GrayText`, …) is a REQUEST for a system color and so never overridden | Selection (`data-selected`), roving cursor, drag (`data-dragging`), focus (see below)        |
| `border-style` (`solid`/`dashed`/`dotted`/`double`)                    | Not color-adjusted                                                                                                                                                                                                                  | Validity (`data-invalid`), tone distinction (badge/card/toast)                               |
| `text-decoration-line`                                                 | Not color-adjusted                                                                                                                                                                                                                  | Selection reinforcement, tone distinction                                                    |
| `font-weight`                                                          | Not color-adjusted                                                                                                                                                                                                                  | Severity reinforcement (destructive tone)                                                    |
| `color: GrayText` (explicit)                                           | `GrayText` is the canonical forced-colors disabled `SystemColor` keyword                                                                                                                                                            | Disabled state that a themed text color alone would otherwise carry (e.g. `text-text-muted`) |

`SystemColor` keywords (CSS Color 4 §8.1) are the _one_ class of color value forced-colors leaves
alone: `Highlight`/`HighlightText` (the OS's "this is active/selected" pair — this policy's default
for "an interactive state is happening now"), `GrayText` (disabled), `Canvas`/`CanvasText`
(background/foreground defaults), `ButtonText`, `LinkText`, `Mark`.

**Not used as evidence:** `background-color`, `color` in general (only the explicit-
`GrayText` case above), and `box-shadow` (Tailwind's `ring-*` utilities). These are exactly the
properties forced-colors overrides, so a rule or a test asserting on them is a false-positive trap.

### Focus indicators (AC4): system-color-aware

Most focus styling in this codebase is `focus-visible:ring-focus focus-visible:ring-focus-ring`
(Tailwind's `ring-*`, a `box-shadow`), exactly the property forced-colors suppresses, so those rings
vanish under forced-colors rather than degrading to a system color. Every focusable control in
`@statebloom/ui` and `@statebloom/view` therefore pairs its ring with `focus:outline-hidden` or
`focus-visible:outline-hidden`, never `outline-none`. Tailwind v4's `outline-hidden` sets
`outline-style: none` in normal rendering and, inside `@media (forced-colors: active)`,
`outline: 2px solid transparent; outline-offset: 2px`. Forced colors repaint that transparent
outline in a system color, so the focused control keeps a visible outline with no stylesheet of
your own. `outline-none` sets `outline-style: none` in forced colors too, which leaves a
ring-only control with no focus indicator at all.

`pnpm check:gallery` checks this in Chromium, Firefox and WebKit with forced colors emulated: it
presses Tab through the gallery page and through every overlay a `data-gallery-open` trigger opens,
and fails on any focused control whose computed `outline-style` is `none` or whose `outline-width`
is 0.

### Where the rules live (and why)

StateBloom has two component shapes, and each carries its forced-colors rules differently:

- **`@statebloom/ui` primitives that bake in their own default look** (`input.ts`, `slider.ts`,
  `date-picker.ts`, `badge.ts`, `card.ts`, `errorState.ts`, and `@statebloom/view`'s
  `toaster-element.ts`) carry their `forced-colors:` Tailwind classes **inline, in the same class
  string as the state they extend** — co-located with the normal-mode styling, and shipped in the
  package's own `dist/*.js` output. An adopter therefore gets forced-colors support without writing a
  rule, the focus outline included (`outline-hidden`, above): it travels with the component and needs no
  stylesheet.
  (`badge.ts`/`card.ts` share one small map, `packages/ui/src/tone-forced-colors.ts`, since they key off
  the same 5-value `tone` union. The same map also carries the identical cues under Tailwind's built-in
  `print:` variant, written as full literal classes so Tailwind's scanner emits them; no
  `print-color-adjust`, no custom variant.)
- **Headless primitives that ship zero CSS by design** (virtual-list's `data-selected`/`data-cursor`
  rows, and the compound controls `radio-group.ts`/`toggle-group.ts`/`accordion.ts`, which have no
  baked class strings at all) get their forced-colors rules where their normal-mode reference styling
  lives. In this repository that is the gallery's own stylesheet; an adopter of the bare headless
  primitive writes the equivalent rule against their own tokens, as they do for the normal look.
- **Tabs is a hybrid**: `tabs.ts` itself bakes in no default class at all
  (`tabClass` of `<sb-tabs>` is fully consumer-supplied), so its forced-colors treatment is in the
  classes the adopter supplies.

### `forced-color-adjust` (AC5): two exceptions

`forced-color-adjust: none` opts an element out of the user's chosen palette. That is occasionally correct
(e.g. a color swatch whose entire purpose is the color) and almost always wrong, so a rule normally adds a
non-color channel instead. Two components use `forced-color-adjust-none`, and neither shows an author color:

- `input-otp.ts`, on the real input. Its text is transparent on purpose, and Chromium would repaint it over
  the boxes that show the characters. Its focus outline names a system color.
- `progress.ts`, on the indeterminate bar under reduced motion. Forced colors drop every gradient, which
  would leave the track empty and read as 0%, so the stripes opt out and are drawn in `Highlight`.

Another use needs its own inline comment justifying the specific exception.

### What's covered, and what isn't

Covered (policy + implementation + a unit assertion on the emitted classes, per component): tabs (selected,
disabled), input (invalid), virtual-list rows (selected, cursor), date-picker (selected day,
invalid trigger), slider (dragging), the compound controls radio-group/toggle-group/accordion
(disabled, and radio-group/toggle-group's checked/pressed equivalent of "selected"), and the
status surfaces: badge, card (both via the shared tone table), error-state (both variants), and
toast (error/success). `pnpm check:gallery` also renders the states the gallery shows in forced colors
(checked, pressed, selected, highlighted, current, invalid, disabled, and the extent of a slider or
progress bar) and fails when one cannot be seen, or when a control, field, popup or icon loses its
shape. It does not measure the tones of the status surfaces.

Not covered: accordion's own open/closed `data-state`, and any component not listed above.
