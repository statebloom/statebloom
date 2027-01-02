# Contributing to StateBloom

StateBloom is pre-release and its packages are not published yet, so external contributions are not
being solicited at this stage. This document exists so that the terms are settled before the first
one arrives rather than after.

## Licensing of contributions

StateBloom is licensed under the [Apache License 2.0](LICENSE). Contributions are accepted under the
same license — Apache-2.0 §5 already provides that anything you intentionally submit for inclusion
is licensed under those terms unless you explicitly state otherwise.

**You keep the copyright in your contribution.** There is no contributor licence agreement to sign
and no copyright assignment. What we ask instead is a sign-off, below.

A consequence worth stating plainly, since it is the practical difference between this approach and
a CLA: because the project only ever receives an Apache-2.0 licence from you, the project **cannot
relicense your contribution** without your agreement. That is deliberate.

## Developer Certificate of Origin

Every commit must carry a `Signed-off-by` line certifying the DCO below. Git adds it for you:

```
git commit -s -m "your message"
```

which appends:

```
Signed-off-by: Your Name <your.email@example.com>
```

Use your real name and an address you can be reached at. The sign-off is a statement you are making,
so it must match a real identity.

To sign off a commit you already made: `git commit --amend -s --no-edit`.

### Developer Certificate of Origin 1.1

```
Developer Certificate of Origin
Version 1.1

Copyright (C) 2004, 2006 The Linux Foundation and its contributors.

Everyone is permitted to copy and distribute verbatim copies of this
license document, but changing it is not allowed.


Developer's Certificate of Origin 1.1

By making a contribution to this project, I certify that:

(a) The contribution was created in whole or in part by me and I
    have the right to submit it under the open source license
    indicated in the file; or

(b) The contribution is based upon previous work that, to the best
    of my knowledge, is covered under an appropriate open source
    license and I have the right under that license to submit that
    work with modifications, whether created in whole or in part
    by me, under the same open source license (unless I am
    permitted to submit under a different license), as indicated
    in the file; or

(c) The contribution was provided directly to me by some other
    person who certified (a), (b) or (c) and I have not modified
    it.

(d) I understand and agree that this project and the contribution
    are public and that a record of the contribution (including all
    personal information I submit with it, including my sign-off) is
    maintained indefinitely and may be redistributed consistent with
    this project or the open source license(s) involved.
```

## Reporting a vulnerability

Do not open a public issue or pull request for a security problem. Follow [SECURITY.md](SECURITY.md)
and report it privately through GitHub.

## Trademarks

Apache-2.0 §6 does not grant rights in the StateBloom name or marks. You are free to use, modify,
and redistribute the code, including in commercial and proprietary products; naming your derivative
"StateBloom" or implying endorsement is a separate matter and is not granted here.

## Before you open a pull request

```
pnpm install
pnpm check
```

`pnpm check` runs every CI gate that needs no browser or docs-site build: formatting (`fmt:check`),
lint, the types of the scripts (`check:types:scripts`), the prose, generated-files, guard and disclosure checks, the guards' own tests, `pnpm test`
(which builds every package and example, then runs their tests), the pack check and the size budgets.
Please make sure it passes. A `check:*` step that you add to a workflow goes into `pnpm check` too, or into the
list of `scripts/statebloom-guards/check-chain.test.ts` with what it needs.
CI also builds the docs site and runs the browser conformance checks and the scaffold smoke (see the
`check:*` scripts in `package.json`); run those when you change what they cover.
See [README.md](README.md) for the prerequisites (Playwright Chromium, Firefox and WebKit, and the
`ast-grep` CLI).

The maintainers' pre-push hook runs `just check`: lint and formatting, and no tests. `just
test-changed` builds and tests what your changes since `origin/main` can affect, in all three
browser engines. Run it before you push when you change a component: the required checks of `main`
run the component tests in Chromium and Firefox, and their WebKit run is in the macOS job "Gallery,
docs search and component tests in macOS WebKit, keyboard navigation off", which is not required. Do
not merge while that job is red.

A change counts as documentation only when every file it touches is under `site/`, `adrs/` or
`guides/`, or is `LICENSE`, `NOTICE` or a Markdown file at the root
(`scripts/lib/change-scope.mjs`). For such a pull request CI skips the gallery jobs, the scaffold
smokes, the tests of `view` and `ui` and, except for the usage samples, the runtime checks in real
browsers. Two kinds of documentation still start some of these: a file under `site/brand-guide/`, which
the smokes load, starts all but the tests of `view` and `ui`, and a file that those tests read starts
them. `just test-changed` tests only `create-statebloom`.

A pull request starts the macOS jobs only when it changes component, gallery or browser-test code,
or the CI setup; a push to `main` always runs them. `scripts/lib/change-scope.mjs` lists what they
never load, such as the screen reader harness, the conformance records, the text of the docs pages
and the packages the components do not depend on. A path it does not list starts them. The rest of
`site/` starts only the job that checks the docs search.

The tests of `packages/store` have a CI job of their own. A pull request skips that job unless it
changes `store`, a workspace package it depends on, directly or through others, or setup that every
package shares: the lockfile, a root config or `ci.yml`. `scripts/ci-scope.mjs` reads the dependencies from the manifests, dev and peer
dependencies included. A path that `scripts/lib/change-scope.mjs` does not know starts the job, and so
does a change set that cannot be read. A push to `main` and a manual run always start it. The job
`unit-tests-components` runs the tests of `view` and the two halves of `ui` at once, except when a pull
request changes only documentation that they do not read. The job `unit-tests-packages` runs on every pull
request and tests every other package and example but `store`, so a new package needs no change there. The
required check "Unit tests" passes when all of them passed, or when only the `store` job or the component
tests were skipped for these reasons. Locally, `pnpm test` runs everything, and `pnpm --filter
@statebloom/store test` runs the `store` part once `pnpm build` has built the packages.

A Linux job that drives a browser installs it with `.github/actions/playwright`, which keeps the
Ubuntu packages the browsers need in the Actions cache, since Ubuntu's mirror is at times too slow for
a job to finish. The first run on a new runner image or Playwright version downloads them.

### One pull request per epic

An epic gets one pull request, opened when all its issues are done. Its branch has one commit per issue.
Run the tests a commit affects on your machine before you commit it. CI then runs once, on the pull
request: a push to a branch without one starts no CI.

### Changesets

Until 0.1.0 is published, a change needs no changeset: no version exists yet that a changelog entry could
describe a change from (ADR-0040, Decision 3). Write what an adopter has to know into the package's docs
instead. The changesets still pending are deleted as the last step before the first publish (see
"Before the first publish" below), and `pnpm release` refuses to publish while any is pending.

After that, a change to a published package also carries a changeset: run `pnpm changeset`, pick the packages
and bump level, write the changelog entry, and commit the file it creates with the change.
[.changeset/README.md](.changeset/README.md) says how to choose the bump level and write the entry;
ADR-0040 records why.

## macOS jobs that never get a runner

The macOS jobs in `ci.yml` run on GitHub-hosted `macos-latest` runners. Their capacity is shared, so
a job can wait for a runner that never comes. After about 15 minutes in the queue GitHub can end such
a job as `cancelled`, with no runner name and no steps, and the annotation "The job was not acquired
by Runner of type hosted even after multiple attempts". The job never started, so the cancellation
says nothing about the code.

`.github/workflows/rerun-unacquired.yml` reruns the CI run when this happens. It runs once a CI run
completes, and reruns that run with `--failed` only when all of these hold:

- at least one job ended `cancelled`, has no runner name, and carries that annotation;
- no job that did run ended other than `success` or `skipped`. The jobs named "Browser conformance in
  real browsers" and "Unit tests" are left out of this test, since each only gathers the results of
  other jobs, which are tested themselves;
- the run is its first or second attempt, so it reruns at most twice;
- for a pull request, the branch still points at the commit the run tested. A rerun of an outdated
  run would cancel the run of the newer commit.

When none of this applies, or the automatic reruns are used up, rerun by hand. First check the run's
jobs with `gh run view <run-id>`. `--failed` reruns every job that did not succeed, including a job
that failed for a real reason, so decide what to do with any such job before you rerun it:

```
gh run rerun <run-id> --failed
```

The macOS jobs are not among the required checks of `main` (#247). A pull request can therefore merge
while they have not run, so a red CI run whose only problem is an unacquired macOS job reflects
capacity, and says nothing about the change.

## Dependency advisories

CI audits the dependencies and fails on a known advisory at `high` severity or above. Two steps do
it, because the repository holds two projects with their own lockfiles:

- `pnpm run check:dependency-audit`, in the `guards` job, runs `pnpm audit` for the workspace (`pnpm-lock.yaml`);
- `pnpm run check:dependency-audit:site`, in the `docs-site` job, runs `npm audit` for `site/`
  (`site/package-lock.json`).

Both read the advisory database from the registry, so they need network access, and a registry
outage fails them. The step fails when an advisory is reported that no row in
`scripts/statebloom-guards/dependency-audit-exceptions.tsv` covers. Dependabot version updates are
off, so only this check and Dependabot security updates tell you about an advisory.

The fix is to move the dependency to a patched version. For a transitive dependency, raise its floor
in `overrides` in `pnpm-workspace.yaml` (workspace) or in `site/package.json` (site), with a comment
naming the advisory; the version must still be past the release-age cooldown (`minimumReleaseAge`
in `pnpm-workspace.yaml`, which `scripts/check-site-lockfile-age.mjs` applies to `site/`).

When no patched version can be installed yet, add a row to the exceptions file: the advisory's
GHSA id, `workspace` or `site`, an expiry date (`YYYY-MM-DD`), and the reason it does not apply to
StateBloom or what blocks the fix, separated by tabs. The row covers only that advisory in that
project. Once its expiry passes the check fails whether or not the advisory is still reported, so
update the dependency and delete the row, or renew it with a current reason. The file's header
comment has the format. `pnpm run test:guards` covers the script.

## Code scanning alerts

CodeQL (GitHub's default setup, for Actions and JavaScript/TypeScript) lists its alerts under the
repository's Security tab, Code scanning. The `main` ruleset requires its results, so a pull request
that adds a security alert of severity high or higher cannot be merged. Give every new alert a
decision:

- If it may be exploitable, do not discuss it in an issue or a pull request. Handle it as a private
  advisory ([SECURITY.md](SECURITY.md)).
- If the fix is trivial, fix the code. The alert closes once the fix is on `main`.
- Otherwise dismiss it with its reason (false positive, won't fix or used in tests) and a comment
  that says why the code is safe.

The rule does not block a merge in two cases, so look at the Security tab after these merge:

- a Dependabot pull request, which the rule does not apply to with default setup;
- an alert whose lines are not all part of the pull request's diff.

Alerts below high severity do not block a merge either.

## Disclosure checks

The repository is public, so CI checks what it would publish. Three checks run in
`.github/workflows/disclosure.yml` and one in `disclosure-pr.yml`:

- gitleaks scans every commit and the checked-out files for credentials. A leaked credential is
  public once pushed: revoke it first, then remove it.
- `pnpm run check:imports` (`scripts/disclosure/check-imports.mjs`) fails on a bare import that no
  package.json declares, on a relative import or a `workspace:`, `file:` or `link:` range that
  leaves the repository, and on a file a package publishes that imports something outside that
  package's `dependencies`, `peerDependencies` or `optionalDependencies`.
- `pnpm run check:disclosure` (`scripts/disclosure/scan-forbidden.mjs --public-only`) fails on a
  local home or volume path (write `/home/me` in examples), an email address outside
  `example.com`, `example.org` and `example.test`, and a link to an issue or pull request in
  another repository. CI also applies the maintainers' private rules, kept in the
  `FORBIDDEN_PATTERNS` repository secret, on a pull request from a branch of this repository and on
  every push to `main`. The logs are public, so for a private rule they say only that one matched. A
  maintainer finds the place on their own machine, with the rules in the environment:
  `node scripts/disclosure/scan-forbidden.mjs --show-private .`. A pull request from a fork gets the
  built-in rules alone, so read it for private names before you merge it.

Text or an import that is right as it is gets a row with its reason in
`scripts/disclosure/disclosure-exceptions.tsv` or `scripts/disclosure/imports-exceptions.tsv`; the header of each file
has the format, and a row that no longer matches anything fails the check. The pull request scan
reads both files from `main`, so a pull request cannot accept its own finding: a maintainer adds
the row on `main` first. `pnpm run test:guards` covers both scripts.

`disclosure-pr.yml` runs on `pull_request_target`, so a pull request cannot change the scan that
judges it. That event can read the repository's secrets for a fork's pull request too, so the one
step that takes the secret is skipped for a fork. GitHub blocks that event in public repositories
unless an Actions event policy allows it, and a blocked run ends in "Startup failure" with no jobs.
The repository's policy "Allow
pull_request_target for the data-only disclosure scan" (Settings, Actions, Policies) allows it for
that one file only. It is safe because the workflow runs `main`'s scripts and reads the pull
request's files as data: it never checks out, installs or runs anything from the pull request.
Keep it that way when you change the file. A workflow that needs to build or test pull request
code runs on `pull_request`.

## Adding an element

An element published by `@statebloom/view` or `@statebloom/ui` follows
[ADR-0041](adrs/0041-component-contract.md). Three checks hold it there.

Name it before you write it. A component name is an English noun phrase with the head noun last
(`sb-otp-input`, `sb-number-input`); a part is its parent's tag, then the part
(`sb-select-trigger`); a one-word name follows the spelling of HTML or ARIA (`sb-textarea`). Its
factory is the tag in camel case (`otpInput()`). `pnpm check:component-names` holds the tags and
factories of both manifests to this (ADR-0041 §7). A head noun or a part word that is new goes into
`scripts/statebloom-guards/component-name-words.mjs` with its reason, in the same change.

[ADR-0048](adrs/0048-naming.md) has the rule for every other name the element brings: its exports, events
and their detail types, hooks, custom properties, ids and files. `pnpm check:naming` holds what a script can
read of it, for all packages. Rename what it reports, or add the name with a reason to
`scripts/naming-exceptions.json`. An entry there with an `issue` goes when that issue renames the thing.

A new module of `@statebloom/ui` that an application imports by subpath gets its own entry in
`exports` of `packages/ui/package.json` and a row in the module table of its README. The map has no
`./*` pattern, so every other module stays internal.

`pnpm check:component-contract` reads the generated manifests and needs no browser. A new element:

- has an attribute of its own, so that HTML can set it up;
- declares every event it fires, and fires every event it declares;
- has no `on…` property and no name of an `HTMLElement` member with another meaning;
- has a property for every attribute, and booleans that are false by default;
- for a catalog element, gets a row in the ADR's tables first, then the same row in
  `scripts/component-contract.json`. The ADR is the source, and the check fails when the two differ.
  A compound primitive needs no row; it spells its names as the ADR does;
- has a row in `scripts/element-conformance/rows.mjs` and markup in
  `scripts/element-conformance/page.html`, in both forms where the ADR gives an authored control.
  Options that are properties only go in `properties.mjs` beside them.

An exception to a rule is an entry in `component-contract.json` with its reason. The check fails when
an entry no longer matches anything.

`pnpm check:element-conformance` loads that page in Chromium, Firefox and WebKit and checks each
element's role, accessible name and form value, and that no development check reports anything.

## Writing tests

Unit tests are `*.test.ts` files beside the source. Do not change which environment a package's
Vitest config gives a file.

In `@statebloom/view` and `@statebloom/ui` the file name decides where a test runs
(`vitest.browser-mode.ts`):

- `*.test.ts` runs in Vitest Browser Mode, in Chromium, Firefox and WebKit. CI runs Chromium and
  Firefox in the `unit-tests-components` job and WebKit on macOS. `STATEBLOOM_ENGINES` picks engines locally,
  for example `STATEBLOOM_ENGINES=chromium pnpm --filter @statebloom/view test`. These files take
  no `@vitest-environment` line.
- `*.node.test.ts` runs in Node, for a test that needs `process`, `node:*` or a production bundle.
  Its first lines say which. Add `// @vitest-environment happy-dom` when it also needs a DOM.
- `*.jsdom.test.ts` also runs in Node and tests a DOM simulation itself.
- `*.browser.test.ts` runs in Node and drives its own Playwright pages, for what Browser Mode cannot
  do: a served page, a Content-Security-Policy, browser launch options. It serves its page with
  `servePolicyPage` (`packages/view/src/policy-page.test.support.ts`), under the policy an application
  gets, and fails when a browser reports a violation. So the page has no inline script or style: a
  test that varies them passes its style sheets to `add()`, which serves them as files. A fixture
  that needs another policy says why beside it.

In a browser test, drive interactions through `userEvent` from `vitest/browser`, which sends real
input; `el.click()` and `dispatchEvent` skip the engine's own handling. An exception from
`connectedCallback`, `disconnectedCallback` or `attributeChangedCallback` is reported to `window`;
assert it with `surfaceReactionErrors` (`packages/view/src/reaction-errors.test.support.ts`).

A test waits for a settled state. A sleep, or a count of frames or round trips that happens to
be enough on your machine, fails on a busy CI runner, where one `userEvent` call can take over 300 ms.

- Wait for the state the next step needs, with `expect.poll`, `expect.element` or `vi.waitFor`.
- Before you measure where something is or what is painted (`getBoundingClientRect`,
  `elementFromPoint`, a screenshot), wait for what moves it: `await updateComplete`, the frames an
  observer needs, then `finished` of each of `getAnimations()`. An element that fades or slides in is not
  yet in its place.
- Do not read a short animation or timer that may already be over. Note that it started, as
  `watchTints` (`packages/view/src/reorder-tint.test.support.ts`) does, or hold it still
  (`pause()` with `currentTime`). An assertion that nothing plays passes for the wrong reason once the
  time is up.
- On a Mac with keyboard navigation off, Tab in WebKit passes over buttons and links: press
  `Alt+Tab` or `Alt+Shift+Tab` there.

In every other package a file runs under Vitest's `node` environment unless its first line says
otherwise, so a test that needs a DOM opts in per file: `// @vitest-environment happy-dom` or
`/** @vitest-environment jsdom */`. A test that needs a real engine (layout, focus, the real upgrade
timing of parsed markup) is a `*.browser.test.ts` that drives Chromium through Playwright, as
`packages/router/src/navigator.browser.test.ts` does. A browser test shares its browser
launch, but each test sets up its own page, so it passes alone and under `--sequence.shuffle`.

### Choosing a test environment

happy-dom 21 departs from the DOM specification in three ways that change the order or count of
custom-element callbacks. A test that observes any of them can pass or fail for the wrong reason.

1. It calls `connectedCallback` twice when it upgrades an element on connect: an element created
   before its tag is defined and not yet in the document, defined, then appended.

   ```ts
   const el = document.createElement(tag); // undefined, disconnected
   customElements.define(tag, Recorder);
   document.body.append(el);
   expect(connects).toBe(1); // happy-dom: 2
   ```

   An element already in the document when its tag is defined gets one call, as does one created
   after the definition.

2. It upgrades nested instances of one tag inner-first.

   ```ts
   document.body.innerHTML = `<${tag} id="outer"><${tag} id="inner"></${tag}></${tag}>`;
   customElements.define(tag, Recorder); // expect(order).toEqual(['outer', 'inner']);
   ```

   happy-dom records `['inner', 'outer']`.

3. It runs `connectedCallback` on an appended subtree's children before its root.

   ```ts
   root.append(child);
   document.body.append(root);
   expect(order).toEqual(['root', 'child']); // happy-dom: ['child', 'root']
   ```

`packages/view/src/happy-dom-departures.jsdom.test.ts` pins all three and fails when happy-dom fixes one,
which is the cue to revise this section.

Rules for choosing, where a package simulates the DOM (`@statebloom/view`'s `*.test.ts` files run in
real engines, as do `@statebloom/ui`'s, so only their `*.node.test.ts` files choose one):

- A test whose assertions depend on connect order, upgrade order, or the number of
  `connectedCallback` calls goes in a jsdom file (`/** @vitest-environment jsdom */`), which follows
  the specification for all three.
- A test of one element created after its tag is defined, connected once, or one that asserts only
  the final rendered state, is fine under happy-dom. It does not see any of the three.
- Neither simulation has a layout engine. A test that needs layout, or the timing of a real
  parser, belongs in a real browser.
- When a happy-dom test would need a workaround for one of the three (a guard against the second
  `connectedCallback`, a simulated order), write the test in jsdom or a browser test instead.

## The release-size run of the store's invariants

The unit tests play the randomized test of the store's invariants at its CI size. Before a release,
and before a review that closes work on the store, play the release size, 100 times as many
sequences, on that commit. The workflow "Store invariants" does it on hosted runners, split over 10
parallel jobs:

```
gh workflow run store-invariants.yml --ref main
```

Each job plays its part at a seed of its own, 691 plus its index from 0; shard 0 also plays the corpus
and the seeded defects. The run passes when its job "Store invariants (release size)" does.
`-f size=ci` plays the CI size instead, in one job, and prints what each test takes.

A failure prints the seed, the `path`, the shrunk sequence and the name of the invariant. To replay it,
give that `seed` and `path` to the options of the `fc.assert` of the random sequences in
`store-invariants.property.test.ts`, and run the file; do not commit that change. The sequence goes into
`packages/store/src/test/store-invariants.corpus.ts` with its fix.

## Benchmarks

`benchmarks/` compares StateBloom with five other libraries and gates its performance;
[benchmarks/README.md](benchmarks/README.md) has the method and every command. For a change to
`@statebloom/view` two things matter:

- CI runs `pnpm check:bench-counts` in the `browser-checks` job. It counts the DOM operations,
  signal recomputations and template evaluations of each benchmark operation and compares them with
  `benchmarks/baselines/counts.json`. When it fails, undo the extra work. When the change is
  intended, or saves work, run `pnpm bench:baseline counts --reason "<why>"` and commit both files
  it writes; a baseline changed any other way fails `pnpm check`. The workflow "Counts baseline" can run
  that command on a GitHub runner instead ([benchmarks/README.md](benchmarks/README.md), "Gates").
- CI also runs `pnpm bench:interactions --smoke`, which plays five interactions with real components
  and checks what the page shows at the end of each. A change of the text or markup it reads updates
  `benchmarks/interactions/`.
- CI runs `pnpm bench:element-cost --smoke` too: it renders one list in five ways and checks the text
  of every item.
- `pnpm bench:ab` compares your working tree with the commit your branch started from, in update time, memory,
  size and first paint, and says how small a difference it can see. With `--element-cost` it compares what one
  `defineView` element costs to mount, remove and keep. It takes a few minutes, tolerates a machine in
  use and gates nothing. Say what it showed when a change is meant to be faster.
- `pnpm bench:element-attribution` shows what the removal and the memory of one element consist of, beside a
  `LitElement`: by function, by object type and by what holds it.
- CI never measures time. `pnpm bench`, `pnpm bench:interactions` and
  `pnpm bench:element-cost --measure` do, on a quiet Mac. Do not run them on a machine in use.

A benchmark number in a README or on the docs site belongs in a generated region
(`pnpm check:bench-published`).

## Releasing

Packages are published by the Publish workflow (`.github/workflows/publish.yml`), dispatched by
hand from the Actions tab of `statebloom/statebloom` on `main`. It runs `pnpm release` on
GitHub-hosted runners with npm trusted publishing: no npm token is stored anywhere, and every
published tarball carries a provenance attestation that names the commit and workflow it was built
from. Its `dry-run` input is ticked by default.

A release publishes the versions `pnpm run version-packages` wrote. The first one does not run it: see
"Before the first publish". Commit and push that result to
`main`, run the timing gate and the screen reader pass below, then dispatch the workflow from `main`
with `dry-run` ticked, then again with it unticked.
The workflow cannot push git tags, so tag the release afterwards from an up-to-date checkout:
`pnpm changeset git-tag`, then `git push origin --tags`.

### Before the first publish

The first publish is `0.1.0`, the version every manifest and changelog already has, with no pending
changeset (ADR-0040). Do not run `pnpm run version-packages` for it: that would raise the packages to
0.2.0, with changelogs of changes nobody saw. As the last step before the release:

1. Read the pending changesets, and move anything that only a changeset records to the README, the
   DESIGN.md or the doc comments of its package.
2. Delete every file of `.changeset/` except `README.md` and `config.json`, and merge that to `main`.

`pnpm release` stops at its step "changesets" until that is done.

### Prereleases of 0.1.0

A prerelease is `0.1.0-next.<n>` under the npm tag `next`. ADR-0040, Decision 4, says what it promises: any
prerelease may break the one before it. It needs no version commit, uses up no changeset, and is not held back
by stale accessibility evidence. To cut one:

1. Pick `<n>`, one more than the last: `npm view @statebloom/view versions`. The first is 0.
2. Check that CI passed on the commit of `main` you publish, and that the setup under "Before the first publish
   through the workflow" below is done.
3. Dispatch the Publish workflow from `main` with `prerelease` set to `<n>` and `dry-run` ticked:
   `gh workflow run publish.yml --ref main -f dry-run=true -f prerelease=<n>`. Its log lists what would
   block 0.1.0.
4. Dispatch it with `dry-run` unticked: `gh workflow run publish.yml --ref main -f dry-run=false -f prerelease=<n>`.
   The disclosure scans run first, and the run then stops for the approval of its `publish` job.
5. Before you approve it, read the packed files, because a published version cannot be taken back:
   `gh run download <run id> --name release-pack --dir <dir>`, then unpack each `<dir>/packages/*.tgz`.
   The publish plan beside them has to give every package the tag `next`. The artifact is kept for one day; after
   that, dispatch again.
6. Approve the run. Then check, for each package, `npm view <package> dist-tags` (`next` is the new version and
   `latest` is not) and `npm view <package>@next dist.attestations` (there is one).
7. Outside this repository, create a project by exact version and run its checks:
   `npm create statebloom@0.1.0-next.<n> my-app`, then `npm install`, `npm run build` and `npm test` in it.
8. Tag the commit: `git tag v0.1.0-next.<n> <commit>`, then `git push origin v0.1.0-next.<n>`. `pnpm changeset
   git-tag` would tag 0.1.0, the version of the manifests.

When a publish stops part-way, dispatch the same `<n>` again from the same commit: the plan leaves out what
is on the registry. Once `main` has moved on, use the next number instead, so that one prerelease never holds
packages of two commits.

`pnpm release --dry-run --prerelease <n>` does the same as step 3 on your machine. It writes the version into the
checkout while it runs and puts the files back. If it is killed, `git diff` shows what is left to undo.
`--pack-only <dir>` takes `--prerelease <n>` too. A publish from a machine does not, because it would have no
provenance.

### Later releases

Versions are independent, so `create-statebloom` is released only by a changeset of its own, and
needs one in every release of a package a new project gets: `@statebloom/view`, which the scaffold
carries a built copy of, every package its two template `package.json` files name, and what those
depend on. `pnpm run check:starter-release`, run by CI, `pnpm check` and `pnpm release`, fails
while such a changeset is pending and none is for `create-statebloom`, or while a template range
does not accept the version of its package or a template file pins another one (the CDN address in
the template README). `pnpm run version-packages` runs that check, then
`changeset version`, moves the template ranges and pins to the new versions, updates `pnpm-lock.yaml` and builds the bundle; commit
the template files and the lockfile with the version bumps.

The timing gate runs on the Mac the timing baseline was measured on, in a quiet window, from the
commit being released: `pnpm bench`, then `pnpm bench:gate <the results file it wrote>`. A benchmark
past its tolerance blocks the release until it is fixed, or accepted with
`pnpm bench:baseline timing --from <results file> --reason "<why>"`.

### Screen reader pass before a release

`pnpm release` refuses to publish while a conformance record
([packages/ui/conformance](packages/ui/conformance/README.md)) has a review or screen reader entry of a
required question that is missing or was made on older code, or while an entry of any kind says `fail`, or a review or screen
reader entry says `not-tested`, without the owner's approval. Before you dispatch the workflow:

1. List what blocks the release:
   `node scripts/statebloom-guards/conformance-records.mjs --release true`.
2. On a pushed branch with the sources of the release, repeat the screen reader runs for those
   sections: `pnpm run conformance:evidence --section menu,select`. It drives NVDA and VoiceOver on
   hosted runners and updates the records. For each new `fail`, file a bug and add its number.
3. Repeat the agent review of those sections, as the README of the records describes.
4. Where a stale entry has the method `human`, a person repeats it with
   [HUMAN-CHECKLIST.md](packages/ui/conformance/HUMAN-CHECKLIST.md) and records the result in one
   command, for example
   `pnpm run conformance:record --section menu --check sr-operation --result pass --tool "VoiceOver 26.2" --browser "Safari 26.2" --os "macOS 26.2" --platform macOS --notes "Each item is read once."`.
5. Where an entry still says `not-tested`, a person answers it in the same way, and where it says
   `fail`, fix the bug and repeat the check. Otherwise the owner accepts the entry:
   add `"approval": { "link": "<the decision>", "reason": "<why>" }` to the entry.
6. Record the gallery jobs of a CI run of these sources:
   `pnpm run conformance:evidence --gallery-run <run id>`.
7. Write the accessibility conformance report: `pnpm run conformance:report`. The first one needs
   `--contact <address>`, the address the report names, and a row for each of the two files it writes in
   `scripts/disclosure/disclosure-exceptions.tsv`, which accepts that address. The command writes nothing while a level A
   or AA criterion has no current evidence, and names it.
8. Commit the records and the report and merge them to `main`. Commits that change only these leave them
   current. The merge deploys the docs site, which publishes the report at `/conformance/report/` with a
   link from `/conformance/`. Do this right before you dispatch the workflow, which refuses to publish
   while the report is not the one of the versions being released.

`pnpm run check:accessibility-claims` fails when a published text says more than these records support,
for example that the components are "accessible" before a person has listened to all of them.

A real publish runs as two jobs, so that the job able to publish runs none of the workspace's
dependencies:

- `pack` has no OIDC permission and runs outside the `npm-publish` environment. It fails at its
  first step when the run is on a ref other than `main`. Otherwise it installs the workspace and
  runs `pnpm release --pack-only release-pack`: the steps below up to the closure check, then
  `pnpm changeset pack`, which packs the built output of every package whose version is not on the
  registry yet and writes the publish plan. It uploads the tarballs and the plan as an artifact.
- `publish` runs only on `main` and only after `pack` succeeded, in the `npm-publish` environment
  with `id-token: write`. It installs nothing and builds nothing: it sets up Node, downloads the
  artifact and runs `node scripts/release.mjs --publish-packed release-pack`, which
  repeats the repository and ref check, then runs `npm publish` with lifecycle scripts off on each
  tarball, in the order of the plan (each package after the packages it depends on), and stops at
  the first failure. `NPM_CONFIG_PROVENANCE=true` makes a package that cannot get a provenance
  attestation fail to publish instead of publishing without one.

`pnpm release` (`scripts/release.mjs`) runs these steps and stops at the first failure,
before anything is published:

1. Inside GitHub Actions it refuses to start unless the workflow runs in `statebloom/statebloom`,
   the repository `PUBLIC_REPO` (`site/scripts/lib/public-repo.mjs`) names, and on `main`
   (`refs/heads/main`). npm attaches provenance only from a public repository that matches every
   manifest's `repository.url`
   ([npm: generating provenance statements](https://docs.npmjs.com/generating-provenance-statements)).
   Outside GitHub Actions there is nothing to check. In any place it refuses while a conformance record
   is incomplete, stale or not tested (see "Screen reader pass before a release" above), while a
   changeset is pending, and while a manifest holds a prerelease version, which would be published as `latest`.
   With `--prerelease <n>` it lists the conformance and changeset findings and goes on.
2. `pnpm check:pack` packs every package in `PUBLIC_PACKAGES`
   (`scripts/lib/publish.mjs`), checks the tarballs, installs them into a clean project
   and scaffolds an app with the packed `create-statebloom`.
3. It checks the publish closure: no package in `PUBLIC_PACKAGES` is still `"private": true`, every
   workspace package a public package needs at run time is in `PUBLIC_PACKAGES` too, and no package
   outside the list would publish. Each failure names the package and the field to change. Until the
   first release every package is still private, so this step fails and lists them. It also fails on
   what `check:starter-release` finds.
4. `pnpm changeset publish`, with lifecycle scripts off, so it publishes the output step 2 built
   and checked. Arguments given to `pnpm release` are passed on, for example
   `pnpm release --otp 123456`. The workflow does not run this step: `--pack-only` packs instead,
   and the `publish` job publishes the tarballs.

`pnpm release --dry-run`, the workflow's default, publishes nothing. It runs the pack check
unchanged, fails on the closure and unlisted-package findings of step 3, and lists without failing
what blocks a real publish: each package still `"private": true`, and a repository, ref, conformance
record or pending changeset step 1 would refuse. Then it runs `pnpm publish --dry-run` for each package in
`PUBLIC_PACKAGES`, in that order, with lifecycle scripts off: this packs the output the pack check built exactly as the
publish would and prints each `<name>@<version>` with the registry it would go to. The dry run
is a separate job outside the `npm-publish` environment, so it waits for no approval and makes no
trusted-publishing token exchange. A dry run does not show which versions are already on the
registry, whether the registry would accept an upload, whether a trusted publisher matches the
repository, workflow file and environment, or whether a provenance attestation would be accepted;
only a real publish tests those. The `publish` job of a real publish runs in the `npm-publish`
environment: it waits until its required reviewer approves the run.

Before the first publish through the workflow, an owner of the npm organization sets up:

- the npm names: the `@statebloom` organization, which owns the scope of the thirteen
  `@statebloom/*` packages, and the unscoped name `create-statebloom`. Each of the fourteen needs a placeholder
  version below 0.1.0 before its first prerelease. A trusted publisher needs the name to exist, and npm gives the
  first version of a name the tag `latest` whatever tag it is published with. On 2027-01-01 `@statebloom/vite-plugin`,
  `@statebloom/template-check`, `@statebloom/mcp` and `@statebloom/lint-preset` had none.
  The command names `statebloom-help` and `statebloom-verify` are reserved too, by placeholder
  packages that are never released: they are `bin` entries of `@statebloom/view` and
  `@statebloom/testing`, and a bare `npx <command>` outside a project would otherwise install
  whatever package held that name. Every instruction in this repository says `npx --no <command>`,
  and a package that adds a `bin` reserves its name the same way. `statebloom-theme`, a `bin` of
  `@statebloom/ui`, `statebloom-template-check`, the `bin` of `@statebloom/template-check`, `statebloom-mcp`, the `bin` of
  `@statebloom/mcp`, and `statebloom-contract`, a `bin` of `@statebloom/testing`, have no placeholder yet and need one before the first release;
- the repository `statebloom/statebloom`, public, since npm generates no provenance from a private
  repository;
- the `private` flags: no package in `PUBLIC_PACKAGES` is still `"private": true`;
- the GitHub environment `npm-publish` (repository Settings, Environments, New environment) with a
  required reviewer, who approves each real publish before its job starts, and a deployment branch
  rule that allows `main` only (Deployment branches and tags, Selected branches and tags, add
  `main`). The workflow and `pnpm release` both refuse another ref, but a dispatch from another
  branch runs that branch's copy of them; the branch rule is the check such a dispatch cannot
  change. Required reviewers and deployment branch rules are available on a public repository on
  the Free plan, which a provenance publish needs anyway;
- a trusted publisher on each of the fourteen packages: GitHub Actions, organization `statebloom`,
  repository `statebloom`, workflow file `publish.yml`, environment `npm-publish`, with
  `npm publish` allowed (a new configuration allows only `npm stage publish` unless `npm publish`
  is ticked). npm refuses the token exchange from a job outside the named environment. From the
  command line, with npm 11.15.0 or later:
  `npm trust github <package> --repository statebloom/statebloom --file publish.yml --environment npm-publish --allow-publish`.
  A new trusted publisher expires unless a publish through it succeeds within two days
  ([npm: trusted publishing](https://docs.npmjs.com/trusted-publishers)).

npm accepts a trusted publisher only for a package that already exists on the registry
([npm trust](https://docs.npmjs.com/cli/v11/commands/npm-trust)), so the workflow cannot make the
first publish of a name. If a name was reserved by publishing a placeholder version below the first
release, the first real version goes through the workflow like every later one. Otherwise the first
version of that name is published from a maintainer's machine: log in with `npm login` as an owner
of the organization, check out the pushed release commit and run `pnpm release` (with `--otp` when
npm asks for it). That version has no provenance attestation. Then add the trusted publisher and
publish every later version through the workflow.

Publish only through `pnpm release`. A bare `pnpm changeset publish` runs each package's
`prepack` in parallel within a dependency level, and `@statebloom/store` builds against
`@statebloom/view`'s output while view's `prepack` deletes and rebuilds it.

Each package's `prepack` runs its `clean-dist` and `build` scripts, so every tarball carries freshly
built output, however it is packed. The `prepack` of `@statebloom/view` and `@statebloom/ui` also
sets the `version` in their `web-types.json` from `package.json`; commit that change after a version
bump.
A package that bundles generated docs (`API.md`, `help-exports.json`) refuses to publish
(`prepublishOnly`) while they are missing; `pnpm gen:generated` writes them.

Every package under `packages/` is in `PUBLIC_PACKAGES`, after each workspace package it depends on.
`pnpm test:guards` fails until a new package is added there in that order.

## The API reference

`site/scripts/gen-api-reference.mjs` (`npm run gen:api` in `site/`, and part of `pnpm gen:generated`)
writes the API pages under `site/src/pages/api/`, a copy of the export reference at
`packages/<pkg>/API.md` for the packages whose tarball ships one, and
`packages/view/help-exports.json`, the index `statebloom-help` reads. None of them is committed or
edited by hand. The site's API Reference index (`site/src/pages/api-reference.astro`) has one line
per package.

- A package's page is its exports first, under a link to its README. The README text is not copied
  into the page. Signatures, generics, option fields and return types are read off the compiled
  declarations by the TypeScript compiler API, so a page cannot drift from the package.
- An entry point whose exports fit about 4,300 words is one page, at `/api/<package>/` (a package's
  root) or `/api/<package>/<subpath>/`. A longer one becomes an index at that route, listing every
  export with a link to its entry, and one page per export kind below it (`functions`, `classes`,
  `types`, `constants`). A kind that is still too long is split by the source file that defines each
  export, at `/api/<package>/<kind>/<file>/`, so an export keeps its URL unless it moves to another
  file; `statebloom-help` prints these URLs from an installed version. No API page may be longer
  than 5,000 words: `gen:api` fails and names the page (split that source file), and
  `pnpm run check:docs-site-build-output` checks the built pages again.
- `PACKAGES` lists the packages with a page and `SUBPATHS` the entry points beyond a package's root.
  `@statebloom/view/bundle` has none on purpose. `create-statebloom`, `@statebloom/lint-preset` and
  `@statebloom/template-check` have no page; the index says why.
- The root entry of `@statebloom/view` is its core and every subpath an advanced subject, so each of its
  exports is marked core or advanced, on its page and in `help-exports.json` (`CORE_PACKAGES`). A new
  export goes to the subpath of its subject. The core is what the author of a component calls (ADR-0044
  §4), a list the project's owner approved, held by `packages/view/src/entry-surface.node.test.ts`.
- Every export of a covered entry point needs a doc comment: JSDoc on its declaration, the
  barrel's one-line comment on the re-export, or, for the interactive-primitive files listed in
  `AC4_PRIMARY_EXPORTS`, the module-header comment. A relative link in a copied document that
  resolves to no file in the repository also fails the run. The only exemption is an entry in
  `KNOWN_UNDOCUMENTED_EXPORTS`, which should stay empty.
- `statebloom-help` prints each export's link from `help-exports.json`, so a link follows an export
  to the page it moves to when the pages are regenerated.

## Deploying the docs

The docs site (`site/`) is served by the Cloudflare Pages project `statebloom-docs` at
`https://docs.statebloom.dev`, a custom domain attached to the project (its default name,
`statebloom-docs.pages.dev`, serves the same site). It is deployed by the Deploy docs workflow
(`.github/workflows/deploy-docs.yml`) on every push to `main`, so a merged pull request is live a
few minutes later. It can also be dispatched by hand from the Actions tab of
`statebloom/statebloom` on `main`; a dispatch from another branch fails before it builds.

The workflow has two jobs. The `build` job holds no secret: it runs `pnpm run build:site` and
`pnpm run check:docs-site-build-output`, the CI `docs-site` job's two steps, and uploads `site/dist`
as an artifact. The `deploy` job holds the Cloudflare token and builds nothing: it checks out the
root manifests and `docs-deploy/`, installs that package's dependencies from the lockfile with
lifecycle scripts off, downloads the artifact and uploads it as a production deployment.

`docs-deploy/` is a private workspace package whose one dependency is `wrangler`, at an exact
version. It is not published and no build or test uses it. A plain `pnpm install` installs it, as it
does every workspace package. To raise Wrangler, change the version in `docs-deploy/package.json`,
run `pnpm install`, check `pnpm --filter statebloom-docs-deploy exec wrangler pages deploy --help`
and commit the manifest with the lockfile.

Before the first deploy, a repository admin adds two Actions secrets (repository Settings, Secrets
and variables, Actions):

- `CLOUDFLARE_API_TOKEN`: a Cloudflare API token with the Cloudflare Pages Edit permission on the
  account that owns the project;
- `CLOUDFLARE_ACCOUNT_ID`: that account's id.

To deploy from a maintainer's machine instead, run `pnpm install` and `pnpm run build:site`, log in
with `docs-deploy/node_modules/.bin/wrangler login`, then run
`docs-deploy/node_modules/.bin/wrangler pages deploy site/dist --project-name statebloom-docs --branch main`.
