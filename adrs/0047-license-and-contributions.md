# ADR-0047: Apache-2.0, a sign-off for contributions, and a name that is not licensed

- Status: Accepted
- Date: 2026-12-28
- Scope: the license of every package, the terms of a contribution, and the use of the name.
- Related: [CONTRIBUTING.md](../CONTRIBUTING.md) (the steps for a contributor), [LICENSE](../LICENSE) and
  [NOTICE](../NOTICE).

> **One-line rule.** Everything StateBloom publishes is under Apache-2.0. A contributor keeps the copyright and
> signs off each commit. The license gives no right to the name.

## Context

These choices are easy to make once and hard to undo. After somebody outside the project has contributed,
changing the license needs that person's consent. A record of the reasons has to exist before then.

The dependencies left the choice open. `lit-html` is BSD-3-Clause, PGlite is Apache-2.0, and `motion`,
`@floating-ui/dom`, `tailwind-merge`, `kysely` and `zod` are MIT.

## Decision

### 1. Apache-2.0 for every package

It lets anyone use, change and sell software that contains StateBloom. Beyond that it says two things that MIT
leaves out: a contributor grants the use of patents that cover the contribution, and the license does not cover
the name. A company that reviews licenses before it adopts one looks for both.

No package has a license of its own. Every package carries its own `LICENSE` and `NOTICE`, because npm packs only
the directory of the package. `NOTICE` stays short, since everyone who passes StateBloom on has to pass it on too.

### 2. The copyright holder is Creative Stack, LLC

It holds the copyright of the project's own work. Contributors hold theirs.

### 3. A sign-off, and no contributor agreement

Each commit has a `Signed-off-by` line, by which its author certifies the Developer Certificate of Origin 1.1.
Apache-2.0 already licenses a contribution under the same terms (§5), so the sign-off adds the statement that the
author may give it. CI refuses a pull request with a commit that lacks one.

**The cost is deliberate.** The project cannot move to another license without the consent of everyone whose
work it contains. If a commercial edition under other terms is ever wanted, that has to be decided before the
first outside contribution is merged.

### 4. The name is kept apart

The license gives no right to the StateBloom name or mark (§6). Anyone may say that a product uses or works with
StateBloom. A changed version needs another name. The project holds the npm scope, the GitHub organization and
its domains. It has not registered a trademark.

### 5. Two checks belong to the first release

Neither has been done, and neither can be done by an agent:

- [ ] The owner has had the name checked against existing marks. That a name is free on npm says nothing about
      this, and changing it after the release would break every install.
- [ ] The owner has decided whether a lawyer reads this record and CONTRIBUTING.md.

## Consequences

- A company can use StateBloom in a closed product, and needs no agreement with us.
- A project under GPL version 2 alone cannot include it. One under version 3 can.
- A contributor signs nothing and gives up no copyright.
- A new dependency needs a license that Apache-2.0 allows inside it. Copyleft licenses do not qualify.

This is a record of decisions and no legal advice.

## Rejected alternatives

- **MIT.** Shorter and more usual among frontend libraries. It is silent on patents and on the name.
- **BSD-3-Clause.** The license of `lit-html`. It protects the name a little and is silent on patents.
- **A copyleft license.** It would keep changes open, and keep many companies away.
- **A license that restricts commercial use.** It is not open source, and it would exclude the audience of
  [ADR-0043](0043-what-statebloom-is-for.md).
- **A contributor license agreement.** Its one benefit is the right to change the license later, which is not
  planned. Its cost falls on every contributor.
