# Architecture decision records

An ADR records a decision, the reasons for it and the alternatives that were rejected.

| ADR                                                               | Decision                                                     |
| ----------------------------------------------------------------- | ------------------------------------------------------------ |
| [0006](0006-reactive-controller-protocol-scoped-registry.md)      | Reactive Controller protocol and custom-element registration |
| [0008](0008-headless-state-exposure-styling-contract.md)          | How headless primitives expose state to styles               |
| [0010](0010-compound-parts.md)                                    | Compound primitives as families of custom elements           |
| [0011](0011-baseline-support-floor.md)                            | Browser support floor and fallback expiry                    |
| [0017](0017-progressive-custom-element-ownership.md)              | Which party owns which DOM                                   |
| [0040](0040-statebloom-changelog-and-pre-1-0-breaking-changes.md) | Changelogs and breaking changes before 1.0                   |
| [0041](0041-component-contract.md)                                | The interface every published element shares                 |
| [0042](0042-online-first-store.md)                                | The synced store is online-first and keeps nothing on disk   |
| [0043](0043-what-statebloom-is-for.md)                            | What StateBloom is for, and what it leaves to others         |
| [0044](0044-what-enters-the-public-api.md)                        | What enters the public API                                   |
| [0045](0045-rendering-and-reactivity.md)                          | Signals, templates and when the DOM changes                  |
| [0046](0046-design-tokens.md)                                     | How design tokens are named and what they promise            |
| [0047](0047-license-and-contributions.md)                         | License, contribution terms and the name                     |
| [0048](0048-naming.md)                                            | How exports, elements, files, packages and scripts are named |
| [0049](0049-overlay-motion.md)                                    | How overlays come and go, and what reduced motion keeps      |

The numbers are identifiers and are not consecutive: only the records that apply to this repository
are published here.

## When to write or change one

- **Write one** when a decision binds later work and its reason cannot be read from the code: a promise to
  users, a boundary, a direction that was rejected.
- **Change one** in the pull request that departs from it. Add an `Amended` line with the date and the reason,
  and edit the text so that it states what holds now. When the decision itself is reversed, write a new record
  and set the status of the old one to `Superseded by`.
- **Keep it standing alone.** A reader needs this repository and nothing else. An issue may be cited as the
  source; the reason belongs in the record.
- **Status.** `Proposed` until the owner accepts it. An agent may draft a record and does not accept one.
