# Benchmarks

This directory measures StateBloom beside Lit, Solid, Preact, Vue and React with
[js-framework-benchmark](https://github.com/krausest/js-framework-benchmark) (keyed), and holds
StateBloom to committed baselines so that it does not get slower unnoticed. It also has five scenarios
that measure real components from an input to the painted result (see "Interactions"), and one that
measures what a list costs per element (see "Element cost"). The comparison with the other libraries and
the element cost have been measured (see "First measured run of the comparison" and "Measured runs");
the interactions have not.

How well a coding agent works with StateBloom, beside React, Lit and Solid, is measured by
[the agent eval](agents/README.md).

## What runs

| Library    | Implementation          | Version       |
| ---------- | ----------------------- | ------------- |
| StateBloom | `benchmarks/statebloom` | the workspace |
| Lit        | `keyed/lit`             | 3.2.0         |
| Solid      | `keyed/solid`           | 1.9.3         |
| Preact     | `keyed/preact-hooks`    | 11.0.0        |
| Vue        | `keyed/vue`             | 3.5.39        |
| React      | `keyed/react-hooks`     | 19.2.0        |

The other libraries run js-framework-benchmark's own implementations, unchanged, at one pinned
commit (its `chrome158` tag), with the versions its lockfiles pin and its production builds. Where
it has several implementations for a library, `harness/config.mjs` names the one used and why.
Everything runs in one pinned Chrome for Testing. The runner downloads all of it into
`benchmarks/.work/`, which git ignores; none of it is copied into this repository. It stays under
its own licences (js-framework-benchmark: Apache-2.0).

`benchmarks/statebloom` is written the way the docs tell an application author to write a list: two
signals, one `defineView` and `keyedRepeat`, from the public API. It is built with `vite build`, as a
scaffolded app is. Two differences from the Lit entry matter when reading a comparison with it: that entry
minifies its templates at build time and delegates row events by hand, and ours does neither.

## The measured run

On a Mac with nothing else running, on mains power, with every browser closed and the work
committed:

```
pnpm bench
```

It first downloads and builds what it needs, and checks every implementation with upstream's own
keyed, markup and Content-Security-Policy checks. It refuses to start when the load average is high,
another browser runs, the machine is on battery or in Low Power Mode, macOS reports a thermal limit,
Chrome turns accessibility on (an app with macOS's Accessibility permission can make it; check with
`node benchmarks/harness/accessibility.mjs`),
or the working tree has uncommitted changes. Browser, power and thermal state are checked again
before every round. After a refusal or an interruption, the same command continues where it stopped;
`--restart` discards the unfinished run. Chrome opens windows during the run: keep the pointer out of
them.

- `pnpm bench --estimate` runs one iteration of everything for StateBloom and prints how long the
  measured run takes at most.
- `pnpm bench --smoke` runs one iteration of everything for all six libraries, to prove that the
  harness works. It skips the refusals, and the gates and the baseline reject its output.
- `pnpm bench --libraries statebloom` measures StateBloom alone, which is enough for the timing gate.

A run has 10 rounds. Each round measures every library in every benchmark, in an order shuffled for
that round, and every unit starts its own browser. The raw samples and the environment (hardware
model, macOS, Chrome, library versions, commit, date, preflight readings) go to
`benchmarks/results/<time>-<sha>.json`. A CPU sample also keeps upstream's `script` and `paint` (style,
layout and paint) parts of each duration, to show where the time went. The `.summary.json` beside it is computed from that file:
per library and benchmark the median, quartiles, interquartile range, minimum, maximum and the
deviation between rounds, then the verdict.

### First measured run of the comparison

2027-01-01 07:21 UTC at `22d9d84`, Chrome 158.0.8127.107 (not headless), Apple M4 Max (Mac16,9), macOS
27.3.1: [the samples](results/2027-01-01T0721-22d9d84.json) and
[their summary](results/2027-01-01T0721-22d9d84.summary.json). It is the `timing` baseline.

| Metric      | StateBloom | Median of the other five | Ratio |
| ----------- | ---------- | ------------------------ | ----- |
| update      | 23.3 ms    | 19.9 ms                  | 1.17  |
| startup     | 94.4 ms    | 90.7 ms                  | 1.04  |
| memory      | 1.62 MiB   | 1.21 MiB                 | 1.34  |
| transferred | 15,013 B   | 7,527 B                  | 1.99  |

StateBloom **does not count as fast** by the rule below: none of the four is at or better than the
median. No operation takes more than 1.5 times the median; selecting a row is closest, at 1.47.

An earlier run at `c90b52f` ([samples](results/2026-12-31T2032-c90b52f.json),
[summary](results/2026-12-31T2032-c90b52f.summary.json)) is not adopted: Chrome had accessibility on,
which the run now refuses (issue #1111).

## What is compared

- **update**: the geometric mean of the medians of the nine CPU operations, each weighing the same.
  Upstream's result table weighs them differently, so its overall figure is another number.
- **startup**: upstream's first paint, with the page's files compressed.
- **memory**: the geometric mean of the medians of upstream's three memory benchmarks (after load,
  after creating 1,000 rows, after creating and clearing them five times).
- **transferred**: the page's HTML and scripts compressed with brotli, without the stylesheet all
  implementations share.

StateBloom counts as fast when it is at or better than the median of the other five on each of the
four, and none of the nine operations takes more than 1.5 times the median. The rule was fixed
before any result existed (`FAST_RULE` in `harness/config.mjs`). The summary has `fast` for each
metric and names each operation past the limit.

## Interactions

`pnpm bench:interactions` measures five interactions with published components, StateBloom alone, in
Playwright's Chromium. A page in `interactions/src/` shows one scenario at a time, and
`interactions/driver.mjs` makes the input with the browser's own keyboard, mouse and wheel events.

| Scenario            | What is done                                                                                                                                                                         | What the page has to show at the end                                   |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------- |
| `filter-grid`       | One more character is typed in a field that filters a grid of 10,000 rows in memory, with `applyTableQuery`.                                                                         | The new text, the number of rows it matches and the first of them.     |
| `open-dialog`       | A button is clicked that opens an `openDialog()` with three fields and two actions.                                                                                                  | The open dialog with its heading and fields, and the focus inside.     |
| `scroll-rows`       | 30 wheel events scroll a grid of 100,000 rows and 20 columns by 600 rows.                                                                                                            | Row 600 is the first in view.                                          |
| `write-during-sync` | A button is clicked that renames a note, while a `createSyncedStore` store with 1,000 notes takes in 20,000 others.                                                                  | The new title, while the sync is still running.                        |
| `cold-store`        | A button is clicked that opens the default store of `createSyncedStore` in a browser profile without any data: engine, schema, a first snapshot of 100 notes and the query for them. | A store that was created now, 100 notes, and the first of them on top. |

Every play checks its end state twice. Before the input the page must not show it, so that the check
cannot hold for a scenario that did nothing. After the input it must.

Each sample has three values:

- **The time of the scenario.** For four of them it is `paint`: from the time stamp of the input event to
  the first painted frame that shows the end state. For `scroll-rows` it is `frame`: the 95th percentile
  of the time between two animation frames until the scrolling ends.
- **`long-tasks`**: the total of the main thread's tasks over 50 ms in that time. It is recorded and not
  compared, because it is often 0.
- **`memory`**: the JavaScript heap of the page at the end, after a garbage collection.

What they do not measure:

- Chromium is the only engine with CPU throttling and with reports of long tasks, so nothing here is
  known of Firefox or Safari.
- The page's main thread runs at a quarter of its speed (`cpuRate` 4). A worker is not slowed, and the
  store's database runs in one. The two store scenarios therefore mix a slowed page with a store at
  full speed. The heap of the worker is not in `memory` either.
- `paint` ends at the first frame with the end state. A transition that goes on after it, such as the
  dialog's, is not included, and neither is the time the screen needs to show the frame.
- `frame` is about the main thread, which renders the rows. The browser can go on scrolling without it.
- The sync has no server and no network. The page makes the rows before the click, and the store worker
  accepts every write at once. `write-during-sync` uses `createSyncedStore`, which shows a write when the
  worker has stored it, and not `createOptimisticStore`, which shows it before.
- `cold-store` starts at the click. The page is already loaded, and the worker and the engine's files come
  from this machine.
- The data and the window size are fixed (`interactions/config.mjs`). Your application's rows, templates
  and devices are different.

A run has 10 rounds. Each round measures every scenario in a new browser with an empty profile, in an
order shuffled for that round: two warm-ups, then three samples. For `cold-store` each warm-up and each
sample has a new browser and profile. The run is refused in CI and on a machine that is not quiet, by the
same preflight as `pnpm bench` and before a browser starts. It continues after an interruption and takes
`--restart` and `--headless` in the same way. It writes
`benchmarks/results/interactions-<time>-<sha>.json`, with the samples, the settings and the environment,
and for each value the CPU rate, the median and the spread.

`pnpm bench:interactions --smoke` plays every scenario once, after one warm-up. It prints whether each
end state held, and neither prints nor writes a time. Then it proves that it can fail: it plays each scenario
again on a page with a planted mistake (`interactions/planted.mjs`), such as a filter that filters nothing, and
requires each to fail with the wrong end state. CI runs it.

**Budgets come before results.** There is no budget yet. Issue #663 has the owner agree on one for each
scenario before the first measured run is read, so that no budget is fitted to its result. Until then
nothing here says how fast StateBloom is.

## Element cost

`pnpm bench:element-cost` measures what a list costs per element in Playwright's Chromium, at 100,
1,000 and 10,000 items. The same texts, one `<span>` per item, are rendered in five ways:

| Variant        | An item is                                               |
| -------------- | -------------------------------------------------------- |
| `define-view`  | a `defineView` element, in light DOM                     |
| `html-element` | a hand-written `HTMLElement`, in light DOM               |
| `keyed-repeat` | a template function in one `defineView`, `keyedRepeat`   |
| `lit`          | a `LitElement`, with its default shadow root (Lit 3.2.0) |
| `react`        | a `memo` component with a `key` (React 19.2.0)           |

Lit and React have the versions of the table above. Lit's `lit-element` and `lit-html` are the ones
the workspace installs, which `@statebloom/view` renders with too. The three element variants are
created, given their text and changed through the DOM, one element at a time. The template function and
React own their list, so a change of one item goes through the list.

```
pnpm bench:element-cost --smoke     # a list of 100; checks, no number
pnpm bench:element-cost --measure   # the measured run; ask the owner first
```

`--smoke` checks the text of every item after mount, update and removal for each variant, and prints
and writes no number. Then it plays each variant again on a page with a planted mistake
(`element-cost/planted.mjs`) and requires each to fail. CI runs it.

A measured run has 10 rounds, with the preflight, the order, `--headless`, `--restart` and the
continuation of the interactions. Each round measures every variant at every count in a browser of its
own, and writes `benchmarks/results/element-cost-<time>-<sha>.json` with the samples, the settings, the
environment, per variant, metric and count the median and the spread, and the verdict, which the run
also prints.

| Metric   | What it is                                                                                |
| -------- | ----------------------------------------------------------------------------------------- |
| `mount`  | µs per element to create and connect the list, until it is rendered and laid out          |
| `update` | µs to change the text of one item, until the page is laid out                             |
| `remove` | µs per element to remove every item                                                       |
| `memory` | bytes per element of heap that the mounted list keeps, above what the page held before it |

`memory` is the difference of two readings of Chrome's `Runtime.getHeapUsage` after a garbage
collection: the JavaScript heap, the heap of the DOM objects and the backing stores. Before the first
reading the page has mounted and removed a list of the same size twice, and it holds the items' texts
already. It is idle for 100 ms before each collection and reading. The first pair of readings is thrown
away, and the second is the value.

What it does not measure:

- Painting, compositing and the style and layout memory of the renderer are in no value.
- `memory` is not the memory of the process. It is one value per browser, and at 100 elements a
  difference of a few kilobytes of heap moves it by tens of bytes per element.
- `update` includes the layout of the whole list, which is the same work in every variant and grows
  with the number of items.
- One engine, at the full speed of the machine. Nothing here is known of Firefox or Safari.
- One `<span>` of text and no attributes, listeners, slots or styles of an element's own. A larger
  element spreads the fixed cost of an element over more work.

A run passes when at 1,000 and at 10,000 elements the median of `define-view` is at most 1.5 times the
median of `lit`, for each of `mount`, `remove` and `memory`. `update` and the count of 100 are reported
and not judged. The rule was fixed before the first measured run (`PASS_RULE` in
`element-cost/config.mjs`).

### Measured runs

2027-01-02 at `6e74458`, after #1165 and #1169:
[`results/element-cost-2027-01-02T0828-6e74458.json`](results/element-cost-2027-01-02T0828-6e74458.json).

| Variant        | `mount` µs   | `update` µs | `remove` µs | `memory` bytes |
| -------------- | ------------ | ----------- | ----------- | -------------- |
| `define-view`  | 4.61 / 4.63  | 92 / 883    | 0.59 / 0.60 | 2,922 / 2,903  |
| `html-element` | 3.56 / 3.73  | 100 / 885   | 0.21 / 0.19 | 1,741 / 1,759  |
| `keyed-repeat` | 2.33 / 2.99  | 135 / 1,333 | 0.32 / 0.33 | 1,759 / 1,803  |
| `lit`          | 4.03 / 4.86  | 91 / 976    | 0.43 / 0.53 | 2,743 / 2,724  |
| `react`        | 2.70 / 11.18 | 164 / 2,185 | 0.31 / 0.40 | 1,624 / 1,604  |

It **passes** the rule: `remove` is 1.37 and 1.13 times `lit`, `memory` 1.07 and 1.07, `mount` 1.14 and 0.95. The
owner accepted (2027-01-01) that `remove` and `memory` stay above Lit: ADR-0017's teardown promise stays (#1091,
#1092).

2027-01-01 at `22d9d84`, with the same Chromium and machine as the 2026-12-31 run below:
[`results/element-cost-2027-01-01T0802-22d9d84.json`](results/element-cost-2027-01-01T0802-22d9d84.json).

| Variant        | `mount` µs   | `update` µs | `remove` µs | `memory` bytes |
| -------------- | ------------ | ----------- | ----------- | -------------- |
| `define-view`  | 4.04 / 4.75  | 94 / 930    | 0.97 / 1.07 | 3,705 / 3,699  |
| `html-element` | 3.59 / 3.70  | 99 / 878    | 0.21 / 0.19 | 1,742 / 1,758  |
| `keyed-repeat` | 2.32 / 2.92  | 137 / 1,319 | 0.32 / 0.34 | 1,847 / 1,863  |
| `lit`          | 4.04 / 4.86  | 89 / 964    | 0.42 / 0.53 | 2,745 / 2,724  |
| `react`        | 2.68 / 11.32 | 163 / 1,895 | 0.31 / 0.40 | 1,621 / 1,605  |

It **fails** the rule on `remove` (2.30 and 2.03 times `lit`, #1091). `mount` (1.00 and 0.98) and
`memory` (1.35 and 1.36) pass.

The earlier run, made before the accessibility check and probably with accessibility on:

2026-12-31, StateBloom 0.1.0 at `c90b52f`, Chromium 159.0.8154.6 (not headless), Apple M4 Max
(Mac16,9, 16 cores, 64 GiB), macOS 27.3.1. Samples, settings, environment and verdict:
[`results/element-cost-2026-12-31T1818-c90b52f.json`](results/element-cost-2026-12-31T1818-c90b52f.json).

Medians per element (`update`: per changed item), at 1,000 / 10,000 items:

| Variant        | `mount` µs   | `update` µs | `remove` µs | `memory` bytes |
| -------------- | ------------ | ----------- | ----------- | -------------- |
| `define-view`  | 5.17 / 5.99  | 98 / 988    | 1.04 / 1.17 | 3,705 / 5,139  |
| `html-element` | 3.60 / 5.50  | 105 / 1,200 | 0.23 / 0.27 | 1,722 / 3,756  |
| `keyed-repeat` | 3.06 / 4.45  | 144 / 1,850 | 0.39 / 0.51 | 1,807 / 3,256  |
| `lit`          | 5.36 / 7.18  | 96 / 936    | 0.51 / 0.50 | 2,743 / 4,158  |
| `react`        | 3.25 / 11.96 | 171 / 1,833 | 0.34 / 0.35 | 1,624 / 2,795  |

That run **failed** the rule on `remove`: `define-view` takes 2.04 and 2.34 times as long as `lit`
(#1091). `mount` (0.97 and 0.83 times) and `memory` (1.35 and 1.24 times) pass. The target beyond the
rule is to be at or below Lit: memory is #1092, and `update` at 10,000 items is #1093.

### Where the cost is

`pnpm bench:element-attribution` says what the removal and the memory of an element consist of, for `define-view`
and `lit` side by side. Use it to find what to change, and `pnpm bench:ab --element-cost` to measure the change.

```
pnpm bench:element-attribution                       # both, about 40 seconds
pnpm bench:element-attribution --metrics memory --all
```

It builds the working tree with the names of its functions kept, and adds no code to a package. It writes no
file, gates nothing and refuses to run in CI. Every table has one column for each variant and the difference,
the largest first. `--all` also prints the small entries, `--count` sets the number of elements (10,000) and
`--rounds` how often the removal loads both pages anew (6).

**Removal** comes from Chrome's CPU profile, in ns per element:

- by kind: `script` is JavaScript of the page, `browser` what its calls make the browser do, such as taking the
  nodes out, `layout` the layout after it, and `collection` the collection of garbage;
- by function, without what it calls. A name in brackets is a function of the browser;
- as a tree of calls, each with what it calls. Below `disconnectedCallback` these are the stages of the teardown,
  and a function at the top is one that a microtask ran.

**Memory** comes from two heap snapshots, before and after the list is mounted, in bytes per element. An object
counts for the element that leads to it in the fewest steps:

- by what holds it: the field of the element, or the browser for nodes, styles and layout;
- by type, such as a closure or the table of a `Set`;
- by the way from the element to the object.

What it does not say:

- The profiler makes code slower, calls of short functions most. The first table has the time without it. Read
  the others for their order and their shares.
- The snapshots add up to about 3% less than `memory` in the table above, which includes what the heap cannot use.
- An entry is not what removing it would save, since the code in its place costs something too.

## A/B comparison

`pnpm bench:ab` answers one question during development: does this change make `benchmarks/statebloom` faster,
slower, larger or smaller? It compares a base commit (A) with the working tree (B) on the four metrics above.
It writes no file, gates nothing and is no source for a published number: those come from `pnpm bench`.

```
pnpm bench:ab                                        # against where the branch left origin/main
pnpm bench:ab --base HEAD~1 --metrics memory,transferred
pnpm bench:ab --metrics update --operations select,update10th --rounds 24
pnpm bench:ab --element-cost                         # one `defineView` element, see below
pnpm bench:ab --self-test --metrics update           # proves the tool, see below
```

Both builds run in turn in one Chromium without a window, in a random order within each pair, so that what
slows the machine down for a while meets both. Another program may run beside it: the interval gets
wider, and the run prints what it noticed. It refuses to run in CI. Run one at a time. The base commit is
checked out, installed and built once under `benchmarks/.work/build/`.

| Metric        | What is compared                                                                                                                             |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `update`      | Each of the nine operations from the click until style and layout are done, and their geometric mean. Script is also shown alone.            |
| `memory`      | Upstream's reading (`measureUserAgentSpecificMemory()`) in its three states, each after three garbage collections, and their geometric mean. |
| `transferred` | The page and its scripts compressed with brotli, as upstream's server sends them. Exact, without an interval.                                |
| `startup`     | From the navigation to the first paint, each time with an empty cache.                                                                       |

**How to read it.** Each line has the two medians, the difference of B in percent of A, and the interval that
holds the true difference. `more` and `less` mean that the interval leaves out zero. `no difference shown`
does not mean that there is none: it means none larger than the interval. The chance that any line of a run shows a
difference that is not there is 5% in all, so a run of fewer metrics or operations has narrower intervals.
The lines for script alone are extra, and not counted in that.

Samples from one page load are alike, since they share its compiled code. So a run loads both builds anew
in each round, takes the median difference of the round's pairs, and draws the interval (Student's t) from the
rounds. More clicks in one page would not narrow it; `--rounds` does, and four times the rounds halve it.

**What it can tell.** The widest half of the interval in an A/A run, the working tree against itself, with
the default rounds on an Apple M4 Max in use (2027-01-01, Chromium 159.0.8154.6):

| Lines                                          | Resolution            |
| ---------------------------------------------- | --------------------- |
| `update`, the mean of the nine                 | ±1.3%                 |
| creating, replacing and appending rows, update | ±1.7%                 |
| swap, remove                                   | ±2.5%                 |
| select, clear                                  | ±6%                   |
| `memory`, the mean of the three                | ±0.8%                 |
| after load / with 1,000 rows / after clearing  | ±2.3% / ±0.6% / ±0.7% |
| `startup`                                      | ±2.2%                 |

`--self-test` makes that A/A run, which has to show nothing, and then plants a regression in each metric
(`ab/planted.mjs`): 0.1 ms in the template, 5,000 objects that stay, a short string, and 30 ms before the
element is defined. Each has to show. An A/A run shows a difference by chance in one of twenty, so
repeat a self-test that fails on it alone.

What it does not measure:

- **Painting and compositing** are not in `update`, and neither is the time until the next frame. Upstream's
  durations have both.
- The stylesheet all implementations of upstream share is empty here. Style and layout are therefore
  cheaper than in `pnpm bench`, and the row that `select` highlights changes its class and not its look.
- There is no CPU throttling. Upstream slows five of the operations down by a factor of 2 or 4.
- The click comes from the page's script and not from the browser's input. Every operation is checked once per run to
  change nothing after the click has returned, so no work is missed.
- A garbage collection precedes every sample. One that the operation itself brings about counts.
- `startup` is the time of a frame, so the difference comes in steps of a frame and only many loads
  average it. The server is on the same machine.
- One engine. Nothing here is known of Firefox or Safari.

### One element

`pnpm bench:ab --element-cost` compares the `define-view` variant of "Element cost" at the base commit with the
one in the working tree, at 1,000 and 10,000 elements. It takes the page and the readings of that scenario, so
`mount`, `remove` and `memory` mean what they mean there, but it has no other variant: it says nothing about Lit.
`--base`, `--metrics`, `--rounds` and `--self-test` work as above. A round loads both builds anew and takes
seven pairs of samples of 10,000 elements at each count for the times, and for memory one pair of page loads at
each count. All three metrics take about two minutes.

The widest half of the interval in an A/A run on an Apple M4 Max in use (2027-01-01, Chromium 159.0.8154.6):

| Metric   | 1,000 elements | 10,000 elements |
| -------- | -------------- | --------------- |
| `mount`  | ±0.9%          | ±2.0%           |
| `remove` | ±0.9%          | ±3.0%           |
| `memory` | ±0.3%          | ±0.1%           |

The self-test plants 0.4 µs per mounted and 0.1 µs per removed element, about a tenth of each, and an array of
32 numbers that each element keeps, 4% of its memory. That run showed every one of them at both counts.

Unlike for the nine operations, no garbage collection precedes a sample, as in the measured run. The removal
can therefore pay for collecting what the mount before it left.

## Gates

**Counts, on every pull request.** `pnpm check:bench-counts` runs the nine operations in
Playwright's Chromium and counts, for each, the DOM calls and document changes, the signal
recomputations, effect runs and flushes, and the template evaluations. They must equal
`baselines/counts.json` exactly, fewer as well as more. The gzipped bundle may differ by 1%, because
Node versions bundle different zlib builds and every byte of a runtime change would otherwise need a
new baseline. Each run repeats the counts three times and proves that it can fail, by planting four
regressions and requiring the counts to show each: a list that is matched by position in place of
`keyedRepeat`, a row pool that is rebuilt on every scroll, a field that renders twice and a dialog that
renders its page.

The same command counts a second page (`gate/components-page.ts`) with published components: a table
of 100,000 rows and 20 columns is scrolled by one row and by one page and its cursor moved, the same
table with 200 columns is scrolled by one row and sideways by one column, one
character is typed in a validated form field, and a dialog is opened and closed. For these it also
counts the calls of cell functions and how often the page and each component rendered. Its bundle
size is not held.

**Timing, before a release.** `pnpm bench:gate <results file>` compares a measured run with the
baseline of its kind: `timing` for `pnpm bench`, `interactions` for `pnpm bench:interactions`. It runs only on the machine the baseline came from and refuses in CI, where
the machine is different and shared. Each benchmark's tolerance is three times the deviation between
the baseline's own rounds, and at least 2%. A run whose rounds deviate by more than 10% gets no
verdict, and neither does one from other hardware or another Chrome.

**Baselines.** A baseline changes only through a command that takes a reason:

```
pnpm bench:baseline counts --reason "keyedRepeat now moves one row on a swap"
pnpm bench:baseline timing --from benchmarks/results/<file>.json --reason "first measured run"
pnpm bench:baseline interactions --from benchmarks/results/interactions-<file>.json --reason "first measured run"
```

It writes the baseline and a record in `baselines/updates/`. Commit both: `pnpm
check:bench-baselines` fails when a baseline does not match its last record, or when a record that
`main` already has was edited or removed.

The counts can be recorded on a GitHub runner instead, with the workflow "Counts baseline". Push the
branch first, with a version of `main` in it that has the workflow:

```
gh workflow run counts-baseline.yml --ref <branch> -f reason="<why>"
gh run download <run id> --name counts-baseline --dir /tmp/counts-baseline
cp -R /tmp/counts-baseline/benchmarks .
```

`cp`, in the root of a checkout of that branch, puts both files in place to commit. The run
fails at its upload when the baseline already holds these counts.

**Published numbers.** A page states a benchmark number only inside a generated region, which
`scripts/statebloom-guards/bench-published.mjs --write` fills from the timing baseline; its header
lists the region names. Each such page also carries the `benchmark.stamp` region with the date,
the StateBloom version, the Chrome version and the machine. `pnpm check:bench-published` fails when a
region differs from the baseline, so a new baseline cannot leave an old number behind.
