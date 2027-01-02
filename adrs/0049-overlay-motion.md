# ADR-0049: Overlays leave after they have closed, and reduced motion keeps a short fade

- Status: Accepted
- Date: 2027-01-01
- Amended: 2027-01-01 (#1160, #1164: §1 says what a drag keeps under reduced motion, and §6 how a dropped item
  settles; #1198: §7 marks a move that was not saved); 2027-01-01 (#1161: §8 says how a drawer is swiped away)
- Scope: how the components of `@statebloom/view` and `@statebloom/ui` animate what comes and goes, what
  stays of any animation under `prefers-reduced-motion: reduce`, when the rows of a list or table slide, and how
  a dragged item moves.
- Related: [ADR-0041](0041-component-contract.md) §6 (`open` and `beforeClose` of `sb-dialog`),
  [ADR-0011](0011-baseline-support-floor.md) (browser support) and
  [ADR-0046](0046-design-tokens.md) (the motion tokens).

> **One-line rule.** An overlay comes from its origin and leaves the same way, faster; it has closed before it
> leaves, so nobody waits for it. Under reduced motion the movement goes and the fade stays.

## Context

A dialog and a toast appeared and vanished in one frame, and a drawer slid. Under reduced motion the drawer did
the same as the dialog: nothing. Two facts set the limits:

- People who ask for reduced motion ask for less movement. WCAG 2.2 leaves changes of color and opacity out of
  its definition of motion animation, and Apple's guidelines ask for a fade in place of a slide. A surface that
  covers the page in one frame is the harder change to follow.
- An exit that holds the overlay open blocks the page for as long as it lasts. A modal dialog makes everything
  outside it inert, so a click or a key press in those 120 ms would be lost.

## Decision

### 1. Reduced motion drops movement and keeps a fade

Under `prefers-reduced-motion: reduce` a component animates no position, size or rotation. An `opacity` or color
change stays, for at most the `slow` token (300 ms). A component that has only movement, such as the re-rank of a
virtual list or the reflow of the toast stack, jumps. The ring of something that is loading still turns, since a
still ring says that the work has stopped. `pnpm check:gallery` records every animation of the gallery with the
preference set and fails on any other.

An item that the user drags still follows the pointer one to one, since that is the user's own movement and no
animation, and a list still scrolls when it is dragged to an edge, since its end could not be reached otherwise.
The other items jump out of the way, and a dropped item is at its place at once.

### 2. One enter and one exit

An overlay fades in from a transform that stands for its origin, and fades out to that same transform.

| Overlay        | Origin                                                      |
| -------------- | ----------------------------------------------------------- |
| Centred dialog | Its own centre: `scale(0.96)`. Its backdrop fades with it   |
| Toast          | The edge of the viewport its stack is at: 1rem closer to it |
| Drawer         | Its edge, for its whole length, without a fade, as before   |

The enter of the dialog and the toast takes the `base` token and the exit the `fast` one, both with
`--ease-standard`. An exit starts from what shows at that moment, so closing an overlay on its way in does not
make it jump. When a toast leaves, the others slide to their new places with the `base` token. No countdown bar
shows how long a toast stays: it would move for longer than five seconds beside other content (WCAG 2.2.2).

### 3. The exit is a picture of something that has closed

The state changes first and in full, in the call or the tick that asked for it: a dialog is closed, the page
behind it takes input, focus is restored and `dialog-close` has fired; a toast has left the queue and the next
one shows. What fades out is `inert` and has no say in anything.

- A dialog shows once more as a `popover="manual"`, since `[open]` would mean that it is open.
- `dispose()` of a dialog's handle closes it at once and takes the element out of the document when it has
  faded out. The next dialog, drawer or alert that opens takes it out earlier, so the page never has two
  elements with one id.
- An element that leaves the document is gone at once. So is a dialog that the browser closed
  (`<form method="dialog">`), which may have been off the screen before script hears of it.

### 4. A dialog with `beforeClose` animates itself

The element plays neither its enter nor its exit when it has `beforeClose`. That hook still holds the dialog open
until it settles, which is right for an exit that has to be seen, and costs the page its input for that time.
The drawer uses it: its fade under reduced motion takes the `fast` token for that reason.

### 5. Rows slide when the data moves them, and jump when the user sorts them

When data changes the order of the rows on the screen, each slides to its new place with the `base` token, so that
a reader can follow a row that moved by itself. A sort jumps: the user asked for the order, the arrow in the header
shows it, and a table is sorted often. Apple's guidelines ask for no added motion in
[interactions that occur frequently](https://developer.apple.com/design/human-interface-guidelines/motion).

The next rows that a grid receives after its `sort` changed count as the sorted ones, also when a server sends them
later. A data change that arrives in between is taken for them. There is no option for either.

### 6. A dropped item settles with one fixed curve

While an item is dragged it has a shadow and keeps its size. The others make room with the `base` token. A dropped
item goes to its place in 400 ms with one precomputed CSS `linear()` curve, a spring with a bounce of 0.15, which
overshoots by 0.6%. It starts at rest whatever the speed of the pointer was. The curve is defined once, as
`MOTION_EASE_SETTLE` in `packages/view/src/motion-tokens.ts`, with the formula it was sampled from. It is no public
token while #1164 may still replace it with a solver, after a test on a phone. An application cannot reach it with a
CSS property either way, since the element plays it from script.

### 7. A move that was not saved is marked once

When the save of a reorder fails, the item slides back as the page shows the old order, and is tinted for the `slow`
token: a background and a line around it, which hold and fade. Only color changes, so the tint is the same under
reduced motion, where the item jumps back. Forced colors drop the background and keep the line. The failure is
announced as well, so the tint is never the only signal. A move that the application refuses by cancelling the event
is not marked.

### 8. A swiped drawer follows the finger, and under reduced motion it does not

With `swipeable`, a drawer on a touch screen is scrolled out through its edge. The browser's own scrolling with
scroll snap is the gesture, so the drawer follows the finger, returns or goes on with the browser's own physics, and
closes once it has left the screen. It has shown its exit by then, so none is played and the page has its input back at
once. The dimmed page behind it gets lighter on the way.

Every other way to open or close it (the close button, Escape, a tap outside) plays the one slide of §2, with the
`base` token, and never a smooth scroll. The length of a smooth scroll is the browser's own, and differs between
engines.

Under reduced motion the drawer does not move by hand either. Its scroller stands still (`overflow: hidden`), and a
swipe of more than 60 px towards its edge, read from where the finger went down and where it went up, closes it with the
fade of §4. So do the close button and a tap outside. Not when the content of a drawer at the bottom is scrolled, when
the swipe starts on a field, on something that scrolls sideways or on something that handles its own gestures, or while
the page is zoomed.

This departs from §1, where a dragged item follows the pointer, and from Apple's advice to
[track the gesture](https://developer.apple.com/design/human-interface-guidelines/motion) under reduced motion. The
owner decided it on an iPhone, with both versions at hand (#1161, 2027-01-01): a surface as large as the screen that
moves is the movement the setting is meant to remove. A dragged item has to follow the pointer, since where it goes is
the whole point of the drag; a drawer only closes.

A `persistent` drawer cannot be swiped, with motion or without.

## Consequences

- Code that looks for a dialog or a toast in the document right after it closed still finds its element for
  120 ms. `open`, `dialog[open]` and `[data-toast-id]` say at once that it is closed.
- A dismissed toast keeps `data-toast-type` while it fades, so that the styles of an application hold, and loses
  `data-toast-id`, `data-testid` and its role.
- Without `Element.animate` (jsdom) or in a hidden tab nothing plays and nothing is kept.

## Rejected alternatives

- **Pointer Events for the swipe of a drawer.** Script would have to do again what the browser does off the main
  thread: momentum, the hand-over from the content to the drawer, and which of two scrollers a finger moves.
- **A smooth scroll to close a swipeable drawer.** What its prototype did. Two drawers would leave in two ways.
- **No animation at all under reduced motion.** What the drawer did. It removes the fade, which nobody asked to
  have removed.
- **`beforeClose` for every dialog.** Simple, since the drawer has it. Every close would then keep the page inert
  for the length of the exit, and no close would be synchronous any more.
- **A clone that fades out in place of the element.** The element could leave the document at once. A clone of a
  dialog's content runs the custom elements in it a second time, repeats its ids and loses what was typed.
- **`@starting-style` and `transition-behavior: allow-discrete`.** Firefox has no transition of `display`, and
  only Chromium can keep an element in the top layer for an exit, so the exit would differ by engine.
