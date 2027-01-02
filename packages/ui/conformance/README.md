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
- `platform` is `Windows`, `macOS`, `iOS` or `Android`, and `device` the phone or tablet on the last
  two. A screen reader check needs a platform, as does any entry whose tool is an assistive
  technology of `criteria.mjs`. Both are part of the question an entry answers: VoiceOver on an iPhone
  does not replace VoiceOver on a Mac.
- `method` says who judged. A success criterion takes `agent-review` or `human`. `automated`: a script drove the page and compared the outcome, and `run`
  links to it. `agent-review`: a coding agent read the source, measured the page in headless Chromium
  and wrote the verdict. `human`: a person did it.
- `result` is `pass`, `fail`, `not-applicable` or `not-tested`. A pass was observed. A `fail` names
  its open issue.
- `approval` is `{ link, reason }`: the owner's decision to release although this entry is a `fail`,
  or is `not-tested` and leaves its question open. A `fail` keeps its `issue`. Only the owner adds
  one. A new result for the entry replaces it, approval included.
- `sourceHash` is taken over the files `scripts/conformance/source-files.mjs` names for the section,
  after `scripts/conformance/normalise-source.mjs` has removed comments and layout. When the code
  changes, the entry is stale: it describes the older code.

## Required and other technologies

`TECHNOLOGIES` in `scripts/conformance/criteria.mjs` lists the assistive technologies with their
platforms. NVDA with Firefox and Chrome and VoiceOver on macOS are required: every record answers the
screen reader checks for them. VoiceOver on iOS, TalkBack, JAWS, Narrator, Voice Control, Voice
Access, Switch Control, Switch Access and screen magnifiers are not. They show as "not tested" until a
record exists, and neither a missing, a `not-tested` nor a stale entry of theirs blocks a release. A
failure does. VoiceOver on iOS and TalkBack become required after a first session with touch readers
(#607).

Sessions with people are files in [`sessions/`](sessions/README.md).

## The accessibility conformance report

`pnpm run conformance:report` computes one report from all records, as [OpenACR](https://github.com/GSA/openacr)
YAML in the VPAT 2.5 edition for WCAG 2.2, and renders it to HTML. Both files go to `report/`, and the docs site
shows the report at `/conformance/report/`. No level is written by hand.
`scripts/conformance/report.mjs` has the rules:

- A `fail` is a gap, also when it is stale or approved. A gap in some of the components a criterion applies
  to gives "Partially Supports", and one in more than half of them "Does Not Support".
- "Supports" needs a current result for every component. Without one for each, of any level A or AA criterion, the
  command writes nothing and names the criterion. That includes a `not-tested` entry the owner approved for
  a release, and a stale `check-gallery` entry.
- A criterion that `criteria.mjs` leaves to the application is "Not Applicable", with the reason.
- What a screen reader check found belongs to no single criterion. Its failures are listed in the notes.
- Until a session with a person who uses a screen reader is recorded, the notes say that there was none.

`check:conformance` fails when the files are not what the records give. While the records are stale, no new
report can be made; then it says so and passes, and `pnpm release` refuses.

## When an entry is stale

What counts as a change is any difference in the normalised text of the section's files:

- the gallery section itself and the gallery helpers it imports;
- the modules of `@statebloom/ui` and `@statebloom/view` that define what it imports and what its docs
  page documents, followed through their own imports. This includes class strings, so a restyled
  component is a changed one;
- of the runtime those modules stand on (`defineView`, `render`, the signals), the modules whose code
  handles roles, ARIA states or focus, when the section's imports reach them. `aria-defaults.ts` counts
  for the select and not for the badge.

Comments, formatting and test files do not count. Neither do the stylesheets and tokens, whose effects
`check:gallery` measures again on every pull request, nor the rest of the runtime, which has its own
tests in three engines. Every section stands on the signals and `render`, and their source does not say
whether a component can notice a change: counting them would make every record stale each time. When such
a change alters what the page renders, or when, repeat the affected sections by hand.

A stale entry does not fail a pull request, since nobody can be asked for a screen reader pass on every
change. What it does:

- `check:conformance` lists it, in CI too.
- The docs site shows its result as "older code".
- `pnpm release` refuses a real publish, as the next section says. A stale `check-gallery` entry does
  not block, because CI runs that check again.

## What blocks a release

`pnpm release` refuses a real publish while

- a section has no complete record;
- a review or screen reader entry of a required question is stale;
- such an entry says `not-tested` without an `approval`. Such an entry no longer
  counts once another method has answered the same question;
- any entry says `fail` without an `approval`, whatever its method, `check-gallery` included. A pass
  by another method does not lift it;
- the accessibility conformance report is missing, or is not what the records and the package versions give.

A `--dry-run` lists them, and so do `node scripts/statebloom-guards/conformance-records.mjs --release true`
and, for the report, `node scripts/statebloom-guards/conformance-report.mjs --release true`. A stale, untested
or failed entry does not block a pull request, and neither does a missing report.

None of this blocks a prerelease of 0.1.0 (ADR-0040, Decision 4). `pnpm release` lists it, and the packed
READMEs of `@statebloom/ui` and `@statebloom/view` say for how many components the evidence is incomplete.

`check:conformance` fails when a section has no record, a record leaves a question open, or a `fail`
names no issue.

## Commands

```bash
pnpm run check:conformance                          # records, sessions and report are valid; lists stale and untested entries
pnpm run conformance:evidence --section menu,select # repeat the screen reader checks and update the records
pnpm run conformance:probe --section menu           # print the measurements a review starts from
pnpm run conformance:record --section menu ...      # write down what a person found
pnpm run conformance:report                         # write the accessibility conformance report
pnpm run check:accessibility-claims                 # no published text claims more than the records
```

The evidence command starts `.github/workflows/screen-reader-evidence.yml` on the current branch, which
must be pushed, and waits for it. The runners drive NVDA with Firefox and Chrome on Windows and
VoiceOver with Safari on macOS. The steps and what must be heard are in
`scripts/screen-reader/scenarios.mjs`. The raw transcripts are artifacts of the run, with the reader's own
log beside them.

The command exits 1 and names each section and reader the run has no transcript for. Run the failed jobs
again, then read the run with `--run <run id>`, and with the same `--section` as before. Without
`--section` it expects every section.

To tell a steady failure from chance, drive a section several times. The records do not take such a run:

```bash
gh workflow run screen-reader-evidence.yml --ref <branch> -f sections=menu -f repeat=5
```

[HUMAN-CHECKLIST.md](HUMAN-CHECKLIST.md) lists what only a person can check, the steps, and the one
command that records each result.

To repeat a review, build the gallery (`pnpm --filter gallery... run build`), run the probe, read the
component's source, and write each verdict with the new `sourceHash`.

## What the records allow us to say

`scripts/conformance/claims.mjs` maps the wording to the evidence, and `check:accessibility-claims`
holds the README files, the docs site, the guides, `llms.txt`, the agent guides and skills, the package
descriptions, the definition of StateBloom and the published doc comments to it:

- "accessible": every section has a current result by a person for each screen reader check, and no
  failure is open except the known gaps the owner approved (`APPROVED_GAPS` in that file).
- "tested with a screen reader": every section has a current result by a person for each of those checks.
- a claim that names a technology: every section has a current result by a person with that technology,
  on each platform the sentence names, or on each platform of the technology when it names none. For a
  screen reader that is a result for each screen reader check.
- "WCAG conformant": as "accessible", with no failure at all and nothing stale or untested.

A sentence that uses such a word and claims nothing about StateBloom, such as a page title, is listed
with the reason in `scripts/conformance/reviewed-wording.json`. The list holds whole sentences, so an
edited one is reviewed again.

The docs site publishes the records at `/conformance/`.

## The table of accessibility features

`scripts/conformance/features.mjs` lists the features, each with the checks it rests on, and computes
the status of each from the records. `pnpm gen:generated` writes the table into the root README, and the
docs site shows a longer form of it at `/conformance/`. The table shows the last recorded result, so
a component change alone leaves it as it is. A result that becomes failing, missing or `not-tested`
changes it, and `check:generated` fails until the table is generated again.

## When a phrase counts as heard

A reader often drops a phrase again: the focus moves on, or something urgent comes. What it had said by
then may be nothing. So every phrase in a transcript has a `cut`: how many milliseconds it had been
spoken when it was dropped, 0 when it never began, or `null` when it was not dropped. A phrase that only
waits behind another one is not cut off.

Of a cut-off phrase, the words count that can have been spoken in that time: nothing in the first 30 ms,
then one character per 50 ms. What a step requires must be among those words. A cut-off phrase never
counts in favour of a step: a second start of a message that must be heard once is a repetition, and
words that must not be said fail the step however short they were. A transcript without these times is
`not-tested`, never a pass.

**VoiceOver.** "Last phrase", which the harness reads, changes when VoiceOver queues a phrase. The system
log says when the speech synthesizer began each utterance, ended it or was stopped, but hides the text.
`scripts/screen-reader/speech.mjs` matches the two by order and length. When an action gives several
phrases, the harness lets VoiceOver finish, because an utterance the harness itself stops could be either.
Measured with 72 pairs of messages
and focus moves 0 to 1000 ms apart, in
[run 51654930438](https://github.com/statebloom/statebloom/actions/runs/51654930438) (macOS 26.7.3):

- A polite message waits until the current phrase has ended. A focus move stops the current phrase within
  about 10 ms and empties the queue. An assertive message also removes what waits.
- Audio starts 30 ms or more after an utterance begins (433 utterances, median 42 ms).
- The fastest of 168 complete utterances took 56 ms per character, the median text 77 ms. The rule uses
  50 ms, so it only takes away words that cannot have been heard.
- The openings of #461 were stopped after 3 to 13 ms.

VoiceOver empties "last phrase" within some ms when a menu opens. Safari's password suggestions open one
on focus, so a phrase can be spoken in full and never be seen by the harness (#478). When the log says that
the synthesizer began an utterance and the action has given no phrase 400 ms later, the harness reads the text from
VoiceOver's caption panel, by text recognition on a picture of that panel alone. Such a phrase carries
`caption` in the transcript, and the notes of the entry quote it.

**NVDA.** It cannot be known when NVDA spoke a phrase. The hosted Windows runners have no audio device, so
NVDA is never told that a phrase has ended. The harness knows when NVDA queued a phrase and when it dropped
it, both from NVDA's log. It takes each phrase to begin as early as it can have: when it was queued, or
after the phrases before it at VoiceOver's fastest pace. NVDA's own pace was not measured. Every NVDA entry
says so in its notes.

## What the screen reader runs cannot tell

- The harness places the focus with a script before some steps. From there on, every key is a real key
  sent through the screen reader.
- VoiceOver only exposes its latest phrase. The harness reads it without pause, but a phrase replaced
  at once can be missed when the same action gave another one, and one phrase said twice in a row counts
  as one.
- Matching looks for the name, role, state and value a user needs. Whether the whole sounds clear is for
  a person to judge.
- A section with a miss is driven once more from the start, since the shared runners are slow and a
  phrase can be lost. A step passes when one of the two tries passes, and the notes say so
  ("Heard only on the second attempt"). They also say when the reader was cut off on the other try ("Cut
  off on another attempt").
- Some things a reader leaves out of every page, including a plain ARIA control without any of our code.
  The runs include such controls for comparison. What a plain control shares is left out of the verdict, and the
  notes name it.
- The readers run with a few settings of their own, listed in `scripts/screen-reader/readers.mjs`. The
  VoiceOver cursor does not drag the mouse pointer along, which is an option some people turn on.
