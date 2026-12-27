# @statebloom/testing design notes

This document records why the package's source files are built the way they are: the trade-offs
and rejected alternatives that the file headers leave out. The consumer-facing API is in
[README.md](./README.md); each section here names the source file it explains.

## render-snapshot.ts

The README's [The API](./README.md#the-api) section lists what `renderSnapshot` normalizes. This
section covers why.

A DOM-query assertion proves that the label updated. A render diff proves that the label updated
and nothing else did, so an unrelated change (a stray class, a dropped `data-*`, a mis-wired
`aria-controls`) fails the test even though nobody wrote an assertion for it. `data-*` and ARIA
attributes are therefore included like any other attribute.

Attributes are sorted because the order is not portable: happy-dom and jsdom enumerate
`Element.attributes` differently, and the serializer runs under both (this package's own tests use
happy-dom; the runtime primitives it captures run under jsdom). `class` stays in, because a stray
class is the kind of change the helper exists to catch; sorting its tokens only removes ordering
churn from `cx()`-style concatenation. `style` is left out because inline style is a visual diff,
and `ui-check`, the rendered conformance gate, owns visuals; a snapshot that broke on style
would fight that gate. Live form state is read from properties so that a user interaction that only
flips a property still shows up.

Comment nodes are dropped because lit-html leaves part markers (`<!--?lit$…-->`) in the live DOM.
Serializing them puts a per-render hash into every snapshot of a `defineView` subtree, which is
noise that cannot be told apart from a real change. This was checked against a real lit-rendered
subtree in `render-snapshot-lit.test.ts` in `packages/view`.

An open shadow root is serialized in place of its host's children, with each slot replaced by what it
shows, and the keyboard helpers name an element by that same text. StateBloom is light-DOM
(ADR-0006) except for the trigger of a select, whose `textContent` is its placeholder whatever is
chosen, and a host application may use shadow roots anywhere. A snapshot that read the light DOM
there would report text nobody sees and miss the change the user made. Custom states are
out of reach: the `ElementInternals` custom state set is not readable from outside the element that
owns it, and jsdom's `matches(':state(...)')` returns `false` regardless of the actual state, so
there is no portable way to observe it. A test about a custom state uses `hasCustomState()` (see
`compound-host-element.ts`) alongside `renderSnapshot`.

Ids are tokenized rather than stripped. Several primitives (for example `AccordionItemElement`)
mint ids from a module-level counter, so literal values change with test order. Stripping `id` and
IDREF attributes would hide the bug this helper is best placed to catch: a trigger's
`aria-controls` that does not match its panel's `id`. Tokens by first appearance make two captures
of structurally identical subtrees produce identical text whatever the counter's value, while a
reference that points at the wrong element still resolves to a different token. An IDREF that names
an id outside the subtree gets a token from the same counter instead of staying literal, so a panel
and trigger captured separately still lose their counter churn. `stableIds: false` exists for tests
about the id scheme itself.

The token map is shared across all captures of one view. A fresh count per call would renumber
every surviving id whenever the id set changes between captures (an insert or a removal), which is
exactly the case the diff has to handle well. The cost is sparse numbering after a removal: if
`«id2»` is removed, a later snapshot can go from `«id1»` to `«id3»`. Separate `renderSnapshot()`
calls do not share a map, because nothing links two separately captured subtrees.

There are no closing-tag lines because indentation already encodes nesting, and closing lines would
double the diff's length for no information. Text nodes get their own line, JSON-quoted so `"a"`
cannot be confused with `<a>`, instead of being folded into the parent's line; that keeps a
text-only change and an attribute-only change on the same element distinguishable in the diff.

The diff is a longest-common-subsequence dynamic program over the two line arrays. A positional
compare reports one inserted line as every later line changed, which is useless for the common
insert-or-remove-a-child case. At the size of a rendered subtree the LCS is about forty lines of
code, well within a dependency-free budget.
