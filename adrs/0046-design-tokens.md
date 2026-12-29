# ADR-0046: Design tokens are named by role, prefixed `--sb-`, and stable in name only

- Status: Proposed
- Date: 2026-12-28
- Scope: the custom properties and Tailwind keys that `@statebloom/ui` publishes. What each one does is in
  the [token guide](../guides/design_system_tokens.md).
- Related: [ADR-0008](0008-headless-state-exposure-styling-contract.md) (how a component exposes its state to
  styles), [ADR-0011](0011-baseline-support-floor.md) (browser support) and
  [ADR-0040](0040-statebloom-changelog-and-pre-1-0-breaking-changes.md) (breaking changes).

> **One-line rule.** A token's name says what it is for, and that name is a promise. Its value is a starting
> point that an application may replace and a release may change.

## Context

Every application changes the look of its components, and tokens are how. Once a theme names a token, renaming
it breaks that theme without an error: the property is not found and the default shows. So the names have to be
right before the first release, and it has to be clear which part may still move.

## Decision

### 1. Names state a role

Each of the six tones (`accent`, `success`, `warning`, `danger`, `info`, `neutral`) has the same six tokens:

| Token                      | Role                        |
| -------------------------- | --------------------------- |
| `--sb-{tone}-soft`         | A tinted background         |
| `--sb-{tone}-soft-border`  | The edge of that background |
| `--sb-{tone}-soft-text`    | Text on it                  |
| `--sb-{tone}-strong`       | A filled control or a mark  |
| `--sb-{tone}-strong-hover` | That fill under the pointer |
| `--sb-{tone}-contrast`     | Text on the fill            |

Page colors, borders, type, spacing, radii, motion and layers have role names too: `--sb-surface`,
`--sb-border-control`, `--sb-text-muted`.

A tone gets all six or is not added, so that a component can take any tone.

### 2. Every property on `:root` starts with `--sb-`

The selectors of `tokens.css` have no specificity, so that an application's own rule always wins. Without a
prefix that also lets an unrelated `--border` of the page restyle every component, with no message. The
prefix makes an override deliberate.

The Tailwind keys and classes leave the prefix out, `--color-surface` and `bg-surface`, because an application
chooses to import them. A key that would redefine one of Tailwind's own gets another name: `rounded-control`
is ours, and `rounded-md` stays Tailwind's.

`pnpm check:design-tokens` fails on a read of an unprefixed or undeclared property.

### 3. `tokens.json` is the source

It is a file in the format of the Design Tokens Community Group. `tokens.css` is generated from it, and CI fails
when the two differ. Colors are in OKLCH. Components read tokens and never a palette color.

### 4. What is promised

| Part                                        | Promise                                                               |
| ------------------------------------------- | --------------------------------------------------------------------- |
| The name of a token and of its Tailwind key | Public API. Renaming or removing one is a breaking change (ADR-0040). |
| The role of a token                         | The same. Giving a token another job is a breaking change too.        |
| The value of a token                        | None below 1.0. The theme is a starting point.                        |
| Contrast between roles that meet            | Kept in all shipped themes. The gallery check measures it.            |
| Contrast after an application's override    | The application's to check.                                           |

### 5. Themes set the same names

Light, dark, high contrast and dark high contrast are values of the same tokens, chosen with `data-theme` or by
the settings of the system. The attribute works on any element, so a part of the page can have its own theme. A
brand theme is a stylesheet that sets tokens. No component knows which theme is active.

### 6. A new token passes the test of ADR-0044

A component that needs a value first looks for the role among the tokens. A new token is added when the role is
new, and when an application would want to change it apart from the others.

## Consequences

- An application changes one property to change a role everywhere.
- A theme that uses many shades keeps them in its own file and points the roles at them.
- Changing a shipped value can still surprise an application that did not override it. The changelog says so.
- A design tool that reads the standard format can read `tokens.json`.

## Rejected alternatives

- **A numbered scale for each tone, such as `--sb-accent-1` to `--sb-accent-12`.** It is a good way to build a
  palette, and familiar from Radix Colors. The components use six colors of a tone, so most steps would have no
  use here, and a number does not tell an author or an agent which one belongs on a border. A theme can use such
  a scale behind the roles.
- **No prefix.** Shorter names, and a page that uses the same word restyles the components by accident.
- **Stable values.** It would make every correction of a color, for contrast too, a breaking change.
- **CSS `light-dark()`.** It has two values. There are four shipped themes, and an application may add more.
- **Tokens for each component.** Hundreds of names to keep, for changes that a class or a part can make.
