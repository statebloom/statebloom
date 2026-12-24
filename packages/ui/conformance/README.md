# Conformance records

One file per section of the component gallery (`examples/gallery/src/sections/`). Each says what was
checked for accessibility, how, when, on which code, and what failed. The records cover the shipped
components as the gallery shows them. They say nothing about an application built with them. They are
not part of the npm package.

## An entry

`scripts/conformance/records.mjs` defines the format. The fields that need care:

- `check` is a WCAG 2.2 success criterion (`1.4.11`), a screen reader check (`sr-reading`,
  `sr-operation`, `sr-overlay`, `sr-announcements`) or `check-gallery`.
  `scripts/conformance/criteria.mjs` lists the criteria each section must answer and those left to the
  application.
- `method` says who judged. `automated`: a script drove the page and compared the outcome, and `run`
  links to it. `agent-review`: a coding agent read the source, measured the page in headless Chromium
  and wrote the verdict. `human`: a person did it.
- `result` is `pass`, `fail`, `not-applicable` or `not-tested`. A pass was observed. A `fail` names
  its open issue.
- `sourceHash` is taken over the files `scripts/conformance/source-files.mjs` names for the section,
  after `scripts/conformance/normalise-source.mjs` has removed comments and layout. When the code
  changes, the entry is stale: it describes the older code.

## Commands

```bash
pnpm run check:conformance                          # every section has a valid record; lists stale ones
pnpm run conformance:evidence --section menu,select # repeat the screen reader checks and update the records
pnpm run conformance:probe --section menu           # print the measurements a review starts from
```

The evidence command starts `.github/workflows/screen-reader-evidence.yml` on the current branch, which
must be pushed, and waits for it. The runners drive NVDA with Firefox and Chrome on Windows and
VoiceOver with Safari on macOS. The steps and what must be heard are in
`scripts/screen-reader/scenarios.mjs`. The raw transcripts are artifacts of the run.

To repeat a review, build the gallery (`pnpm --filter gallery... run build`), run the probe, read the
component's source, and write each verdict with the new `sourceHash`.

## What the screen reader runs cannot tell

- The harness places the focus with a script before some steps. From there on, every key is a real key
  sent through the screen reader.
- VoiceOver only exposes its latest phrase. The harness reads it without pause, but a phrase replaced
  at once can be missed, and one phrase said twice in a row counts as one.
- Matching looks for the name, role, state and value a user needs. Whether the whole sounds clear is for
  a person to judge.
