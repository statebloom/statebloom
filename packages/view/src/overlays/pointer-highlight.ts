// When the pointer may move the highlight of a list: the select, the menus and the command palette.
//
// A list that opens or scrolls under a resting pointer puts another row there, and the browser says so
// with `pointerover` and `pointerenter` (WebKit adds a `pointermove`). Nobody moved the pointer, so
// taking the highlight would undo the arrow key that scrolled the list (#450). Chromium, Firefox and
// WebKit all give those events a movement of 0, 0, and a real move another one. (The first move a page
// ever sees has 0, 0 too; the next one, moments later, does not.)
//
// So a list listens to `pointermove` and `pointerdown`, never to the boundary events, and asks this
// function. A press counts without movement: a finger or a pen lands on a row without moving there.

/** Whether a `pointermove` or `pointerdown` is something the user did with the pointer. */
export const isPointerAction = (event: PointerEvent): boolean =>
  event.type === 'pointerdown' || event.movementX !== 0 || event.movementY !== 0;
