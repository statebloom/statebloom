# ADR-0011: StateBloom's Baseline support floor, and the expiry ledger for `newly` fallbacks

- Status: Accepted
- Date: 2026-08-03
- Amended: 2026-08-04: §2 gained one exception, for a fallback that would reinstate the defect its
  feature fixes (first case: `:state()`).
- Amended: 2026-12-22: §6 gained one named exception, `hidden="until-found"` on the accordion panel.
- Amended: 2026-12-27: §5 gained a check of the source and a weekly comparison of the data, §6 gained a
  class for CSS a browser ignores and a named exception for wheel and touch listeners, and §7 dates
  the replacement of `@floating-ui/dom`.
- Scope: which browsers StateBloom supports, how it adopts newer web platform features, and when each
  fallback for one is deleted.
- Related: ADR-0008 (the state-exposure styling contract, whose `data-*` attributes `:state()`
  replaces on owned elements).

> **One-line rule.** StateBloom targets Baseline **`widely`**. A Baseline **`newly`** feature may be
> adopted only behind an `@supports` or capability check **and** a row in
> `scripts/statebloom-guards/baseline-fallback-expiries.tsv` recording the date the fallback is
> deleted: the feature's `baseline.low_date + 30 months`, when it becomes `widely`. The one exception
> to the fallback is in §2. Baseline `limited` features are not adopted, except for CSS a browser
> ignores with no loss of function and the named exceptions (§6).

## Context

StateBloom was extracted from an application, and its pre-release conformance work adopted a set of
newer platform features. Requiring an `@supports` or capability-check fallback for every feature that
is Baseline `newly` rather than `widely` is right, because a `newly` feature is by definition missing
from browsers users still have. On its own, though, that requirement is open-ended in two ways that
get worse with every adoption:

1. **Nothing schedules the fallback for removal.** Each `newly` adoption adds a fallback path that is
   correct on the day it lands and dead weight some months later, with no record of when "later" is.
   Fallbacks accumulate and nothing removes them. An unreviewed dependency exception fails the same
   way, and the remedy is the same: a ledger with expiry dates.
2. **There is no statement of which browsers StateBloom supports.** An adopter has nothing to read
   before depending on the library, and a contributor has nothing to check a proposed adoption
   against. "Is this feature OK to use?" is otherwise answered case by case, from memory, in issue
   threads.

Before the first public release is the cheap moment to fix this. When this was decided StateBloom had
no published consumers, so declaring a floor broke nobody's expectations, and the pre-release stance
already deletes replaced mechanisms instead of deprecating them.

Being pre-release removes **our** migration burden. It does not change **end users'** browsers, so a
`newly` feature still needs its fallback on the day it ships. What this ADR adds is an **expiry**: the
fallback is deleted on a known date.

## Decision

### 1. The support floor is Baseline `widely`

StateBloom targets **Baseline `widely`**: the WebDX interoperability tier a feature reaches 30 months
after it became available in all of Chrome/Edge, Firefox and Safari. A `widely` feature is adopted
directly, with no fallback and no ledger row. This is the floor an adopter can rely on and the
default answer to "may I use this?".

### 2. `newly` is permitted, with a fallback and a recorded expiry

A Baseline `newly` feature may be adopted when both of the following hold:

- it ships behind an `@supports` rule or an equivalent runtime capability check, with the
  pre-existing behavior as the fallback path; **and**
- it has a row in `scripts/statebloom-guards/baseline-fallback-expiries.tsv` naming the feature, its
  verified `baseline.low_date`, its computed expiry, the source file holding the fallback (every
  file, separated by `|`, when it spans several), and exactly what gets deleted when the expiry
  arrives.

Neither half is permitted without the other, except as below. A fallback with no row is the
accumulation this ADR exists to stop, and a row with no fallback claims code that does not exist.

#### Exception: a fallback that would reinstate the defect

**A Baseline `newly` feature may ship with no fallback, and therefore no ledger row, when the
fallback would itself reinstate the specific defect the adoption exists to fix.** The `:state()`
adoption is the first and only case so far (see "The worked example").

A precedent is **not** enough to use this exception. An adoption qualifies only if it shows, from
scratch and for its own feature, that keeping the pre-existing behavior as a fallback would reinstate
that defect. "The fallback is inconvenient", "the feature is nearly `widely`" and "the affected
population is small" are not this exception. On their own they are §2 applying normally.

The adoption must also state what an unsupported engine actually loses. If the answer is "the
component stops working" or "assistive technology loses the semantics" rather than "a visual
affordance is not painted", the exception does not apply, however good the defect argument is.

### 3. The expiry is `baseline.low_date + 30 months`, and it is a deletion date

Baseline defines `widely` as 30 months after `baseline.low_date`, so a fallback's expiry involves no
judgment:

```
expiry = baseline.low_date + 30 months
```

On that date the feature is `widely` by this ADR's own floor, so **the fallback is deleted** outright.
It is never deprecated, kept behind a flag or left in place "just in case". The check in §5 recomputes the
date from the recorded `low_date` and fails if the two disagree, so a mis-copied date cannot buy a
longer deferral.

Deleting the fallback is normally a small piece of work, described in the row. If the feature's
real-world availability turns out on the expiry date to be worse than Baseline claims, that is a new
decision with fresh evidence: verify again per §4 and record the new dates. It is not a reason to
leave the row in place silently.

### 4. Baseline status is verified, never recalled

Every Baseline claim in StateBloom is taken from a source at the time it is written:

- **Spec tier:** [The Website Specification](https://specification.website)
  (`required` / `recommended` / `optional` / `avoid`).
- **Interop tier:** the W3C WebDX Baseline dataset:

  ```bash
  curl -s https://api.webstatus.dev/v1/features/<id> | jq .baseline
  ```

  It returns the tier and, for `newly`, the `low_date` the expiry is computed from.

**Never assert a feature's Baseline status from memory.** Verification reversed several early
recommendations made before this decision. As verified in August 2026, `@scope`, which looked like a
2024 feature, had been `newly` only since 2025-12-12 and had weak stable WPT scores in every engine,
and several candidates that had read as safe were `limited`. Two claims about the code itself
("StateBloom has no CSP" and "target size is unhandled") also proved false when checked. Repeat the
check for every new claim, including when revisiting a feature this ADR already classifies.

### 5. Where expiries are recorded, and what enforces them

The ledger is **`scripts/statebloom-guards/baseline-fallback-expiries.tsv`**, tab-separated, with its
format and rules documented in a comment header in the file. Each entry pairs a deferral with its
evidence and a date, so a finding always has an action and the date forces the deferral to be
revisited.

`node scripts/statebloom-guards/baseline-expiries.mjs` (`pnpm run check:baseline-expiries`) enforces
it, offline and with no dependencies. CI and `pnpm check` run it.

- A row past its expiry **fails**: delete the fallback and the row. The check passes on the expiry
  date itself and fails from the next day (UTC).
- A recorded expiry that is not exactly `low_date + 30 months` **fails**.
- A row whose fallback file does not exist **fails**, so the ledger cannot name code that is gone.
- A malformed row or a second row for one feature **fails**. No line is skipped, so a typo cannot
  read as "no deferral recorded".
- Active rows **print on every passing run**, so a green check still states which fallbacks are
  outstanding.
- A missing ledger file **fails**. One with zero rows passes and says so.

An empty ledger is the goal state. It does not show that the check is unused.

#### The source is checked against the data

The ledger check reads only the ledger, so a use without a row went unnoticed: the Navigation API and
the week information of `Intl.Locale` shipped that way, and CSS anchor positioning became `newly`
without a report. `node scripts/statebloom-guards/baseline-usage.mjs` (`pnpm run check:baseline-usage`)
therefore judges each use in shipping code by the status of its feature in the pinned `web-features`
package: TypeScript by type, CSS in the stylesheets, elements and attributes in templates. What none of
these shows is found by text, from `scripts/statebloom-guards/baseline-watch.tsv`. It runs offline in
CI and `pnpm check`.

- A feature that is not `widely` **fails** unless it is `newly` and has a ledger row, or
  `scripts/statebloom-guards/baseline-exceptions.tsv` lists it for that file under §6.
- A ledger row, watch entry or exception that matches no use **fails**, so none outlives its code.
- The status is the feature's. One case goes by the key in the compatibility data: a `limited` feature
  whose key is `widely` passes, because what keeps the feature `limited` is a part the code does not use.

A new version of the data is adopted like any dependency, so the pinned one ages.
`.github/workflows/baseline-data.yml` compares the newest data with it each week, for the features in
the ledger, the watch list, the exceptions and this ADR, and fails with the list of changes. It only
reads: what a change asks for is decided by a person.

### 6. `limited` is not adopted

Baseline `limited` features are not used in shipping code under any fallback arrangement. They stay
on a watch-list, each with an explicit re-check trigger. There is one class of CSS and there are named
exceptions. (The file `baseline-watch.tsv` of §5 is something else: it tells the check where to look.)

#### Class: CSS that a browser ignores with no loss of function

**A CSS declaration or selector that a browser without it ignores, with no loss of function, may be
used.** Each use is a row of class `ignored-css` in
`scripts/statebloom-guards/baseline-exceptions.tsv`, by feature and file, with what is lost. No
`@supports` rule and no ledger row are needed. The class covers no API, element or attribute, and no
declaration whose absence hides content, moves a control or takes information from assistive
technology. (Issue #609.)

The reason: CSS drops what it does not know and keeps the rest of the rule, so the browser's default is
the fallback and there is nothing to delete later. Removing the accent colour of a range input,
`overscroll-behavior`, `resize` or `::selection` would cost every user a working detail to protect
none, and an exception for each would need an amendment for every later case. The price is a judgement
in review: whether a use loses function.

#### Exception: listeners for wheel and touch events

**`packages/view/src/virtual-list-scroll.ts` listens for `wheel` and touch events although Baseline lists
`wheel-events` and `touch-events` as `limited`.** A browser lacks them where it lacks the hardware:
there is no wheel on iOS and no touch screen under desktop Safari. The listeners only tell the list
that the user is scrolling, so where the events do not exist, neither does the input they report.
Re-check when the list takes anything else from them.

**`packages/view/src/overlays/dialog-swipe.ts` listens for them too**, for a drawer that a finger can swipe away
(#1161). They tell it whether a finger or something else scrolls, and under reduced motion `touchstart` and `touchend`
are the swipe itself. A browser without the events has no finger to swipe with, and the close button, Escape and a
click outside close the drawer everywhere. Re-check when a swipe does anything that has no such other way.

#### Exception: `hidden="until-found"` on the accordion panel

**The accordion panel (`packages/view/src/accordion.ts`) keeps `hidden="until-found"` although
Baseline lists the feature as `limited`.** No other `limited` feature is covered, and neither is any
other use of this one. (Issue #389.)

Verified 2026-12-22 with
`curl -s https://api.webstatus.dev/v1/features/hidden-until-found | jq .baseline`, which returns
`{"status": "limited"}` and no `low_date`. The same dataset lists Chrome and Edge from 102 and Firefox
from 148. Safari has had the attribute since 26.2, but the compatibility data marks that support as
partial, because find-in-page reveals a match without scrolling to it
([WebKit bug 304174](https://bugs.webkit.org/show_bug.cgi?id=304174)).

The exception rests on two facts, both needed:

1. **It is a progressive enhancement.** The accordion works the same without it: a capability check
   (`onbeforematch`) selects a plain `hidden` with `display: none`, which takes a collapsed panel out
   of paint, the accessibility tree and the Tab order. Its trigger opens and closes it as before.
2. **An unsupported engine loses only the enhancement.** Find-in-page does not reach the text of a
   collapsed panel, which is how any `display: none` content behaves. In Safari 26.2 and later the
   match is revealed and may need scrolling to.

A ledger row needs a `low_date`, and a `limited` feature has none, so this fallback has no computable
deletion date. A watch-list entry takes the row's place until there is one:

| Watch-list entry | Feature id           | Tier      | Used in                          | Re-check when                                                        |
| ---------------- | -------------------- | --------- | -------------------------------- | -------------------------------------------------------------------- |
| `until-found`    | `hidden-until-found` | `limited` | `packages/view/src/accordion.ts` | WebKit bug 304174 is resolved, or the feature is no longer `limited` |

When the feature becomes `newly`, §2 applies normally: add the ledger row with the expiry §3
computes, and delete this entry.

This exception is not a precedent. Another one needs its own owner decision and its own amendment
here, with the verified status, what an unsupported engine loses, and a re-check trigger.

### 7. Anchor positioning replaces `@floating-ui/dom` on 2029-06-08

CSS anchor positioning (`anchor-positioning`) has been `newly` since 2026-12-08 and is `widely` on
**2029-06-08** (verified 2026-12-27). On that date it replaces `@floating-ui/dom` inside
`packages/view/src/anchor-controller.ts`, its only importer, and the dependency goes in one step.

Not before: a `newly` adoption needs the old path as its fallback, so two positioning engines with
different edge cases would ship for 30 months and save no byte. CSS also lacks three things the
controller does, which the replacement has to solve:

- the context menu anchors to a point, and a point has no element to be an anchor;
- the height limit keeps the active item of a list in view;
- a popup may cover its trigger when neither side has room for it.

## The worked example: `:state()`

`:state()` (custom element states) was the first `newly` adoption and the case that motivated the
rule. Verified 2026-08-03 with
`curl -s https://api.webstatus.dev/v1/features/state | jq .baseline`:

| Field            | Value                                   |
| ---------------- | --------------------------------------- |
| Baseline tier    | `newly`                                 |
| `low_date`       | 2024-05-17                              |
| Reaches `widely` | **2026-11-17** (`low_date` + 30 months) |

It reached `widely` on that date (the same query returned `widely` on 2026-12-25), so under §1 it now
needs no fallback at all. While it was `newly`, it shipped without one under the §2 exception.

Applied literally, §2 would have made the ADR-0008 `data-*` state attribute the fallback, and that
**reopens the defect the adoption closes**. State moved to `ElementInternals.states` because an
attribute is forgeable: with compiled CSS of `:is(:state(selected), [data-selected])`, a consumer
setting `data-selected` on an unselected option still triggers the selected styling. Such a "fallback" is only the bug
wrapped in an `@supports` rule. So the compiled selector is a bare `&:state(x)`
(`packages/ui/variants.css`), with no `:is()`, no `[data-*]` companion, no `@supports` branch and no
ledger row, since nothing shipped that would need deleting later.

This was acceptable, not merely convenient, for three reasons:

1. **The exposed population was negligible.** `:state()` had been in all of Chrome/Edge, Firefox and
   Safari for over two years, and StateBloom had no published consumers, so the users lacking support
   rounded to zero.
2. **Degradation is partial.** Nothing breaks. An engine without `:state()` loses only the painted
   custom-state affordance. Native pseudo-classes (`:hover`, `:focus-visible`, `:disabled`),
   keyboard interaction, form participation and ARIA semantics are untouched, including
   `aria-disabled`, `aria-checked` and `aria-selected`, so assistive technology loses nothing. The
   control works; it does not show the state styling.
3. **It does not weaken §2's purpose.** §2 stops a `newly` adoption from silently breaking users and
   stops fallbacks accumulating unscheduled. Here there was nothing to schedule, and the alternative
   to "no fallback" was not a safer fallback but not adopting, which would have left the forgery hole
   open indefinitely.

One testing constraint came with the adoption: jsdom 29 has no `ElementInternals.states`, and
matching `:state(x)` there returns false instead of throwing, so a migrated assertion can pass
falsely.

## Deferred candidates measured against the floor

Two `newly` candidates had been deferred as "too new" before there was a floor to measure them
against. Both were re-evaluated against §1, and both deferrals stand with a date.

| Candidate          | Feature id       | Tier    | `low_date` | Reaches `widely` | Verdict against §1 |
| ------------------ | ---------------- | ------- | ---------- | ---------------- | ------------------ |
| `field-sizing`     | `field-sizing`   | `newly` | 2026-06-16 | **2028-12-16**   | **Deferred**       |
| `contrast-color()` | `contrast-color` | `newly` | 2026-04-10 | **2028-10-10**   | **Deferred**       |

(Verified 2026-08-03 against `api.webstatus.dev/v1/features/<id>`, per §4.)

- **`field-sizing`: deferred.** §2 permits it only behind a fallback with a ledger row expiring
  2028-12-16. On 2026-08-03 that was about 28 months of fallback to carry for an auto-sizing
  convenience that has a working status quo (explicit sizing) and no correctness, accessibility or
  standards-conformance argument behind it. The benefit is polish. **Re-evaluate on 2028-12-16**,
  when it can be adopted with no fallback and no row.
- **`contrast-color()`: deferred.** The same arithmetic gives 2028-10-10. There is also a reason
  independent of Baseline: StateBloom already checks contrast statically. `scripts/gen-ui-tokens.mjs`
  computes per-theme contrast tables from the tokens for the pairs `button()` and `badge()` paint,
  `pnpm run check:generated` keeps them current, and
  `scripts/statebloom-guards/token-matrix.test.ts` requires at least 4.5:1. `contrast-color()` would
  move a decision that can be checked at build time into the browser at paint time, where those
  checks cannot see it, so the fallback would buy weaker verification. **Re-evaluate on 2028-10-10**,
  and then only together with the question of what proves contrast once the computation is in CSS.

## Consequences

Positive:

- There is one statement of which browsers StateBloom supports, in a stable place, for adopters and
  for every future "may I use this?" question.
- A `newly` fallback has a deletion date, and a check that produces the work on that date instead of
  relying on somebody remembering.
- The expiry is arithmetic, so it cannot be quietly extended, and the check verifies it against the
  recorded `low_date`.
- The verification method is written down, which matters because it has reversed recommendations.

Tradeoffs:

- Adopting a `newly` feature costs a ledger row and a scheduled deletion, not only an `@supports`
  block. That friction is the point: it makes the multi-year cost of the fallback visible when the
  decision is made, which is what deferred `field-sizing` above.
- An expiry can arrive at an inconvenient moment and turn CI red. The remedy is small and always
  available (delete the fallback and the row, or decide again with fresh evidence). The dated
  dependency audit exceptions (`scripts/statebloom-guards/dependency-audit-exceptions.tsv`) make the
  same trade.
- Baseline is a proxy for real-world availability and does not measure it. A team with unusual
  browser-share obligations would need a different floor. This ADR states StateBloom's, so that the proxy
  is at least explicit and dated.

## Rejected alternatives

- **No declared floor; keep deciding per feature.** This leaves the requirement open-ended. It gives
  adopters nothing to read and contributors nothing to check against, and lets every fallback live
  forever because no date was attached to it.
- **A floor of `newly`** (adopt as soon as a feature is `newly`, with no fallback). It reads as
  modern but breaks users. `newly` means all engines only just got the feature, so every user on a
  browser older than the newest releases loses it. The pre-release stance removes our migration
  burden. It does nothing for users' browsers.
- **Per-feature expiry dates chosen case by case** ("revisit in a year"). A negotiable date gets
  renegotiated. `low_date + 30 months` is the definition of `widely`, so the removal date is the same
  fact as the adoption criterion, and a script can check it.
- **Recording expiries in this ADR's prose, or in a new ledger format.** Prose is not enforceable,
  and this ADR would need editing for every adoption. A `.tsv` file with a check is already how the
  repository records dated exceptions, and it brings expiry, hard failure, printing on green and
  malformed-is-an-error.
- **Deprecate and keep instead of deleting at expiry.** This recreates the accumulation under another
  name, and contradicts the pre-release stance of deleting replaced mechanisms rather than keeping
  deprecated mirrors.
