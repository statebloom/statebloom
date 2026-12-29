// `@statebloom/view` keeps its copy internal; this one is a copy so neither package exports it.

/** The bit in `buttons` for each value of `button`. */
const BUTTON_BITS: readonly number[] = [1, 4, 2];

/**
 * Whether a `pointerdown` or `pointermove` starts a press of a mouse button, a finger or a pen.
 *
 * WebKit on macOS keeps the button down for the press that started a drag of selected text. It then
 * takes the next press for a second button and announces it with a `pointermove` in place of a
 * `pointerdown` (#1041). That move names a button which is the only one pressed; no other move does.
 */
export function startsPress(event: PointerEvent): boolean {
  return (
    event.type === 'pointerdown' ||
    (event.button >= 0 && event.buttons === BUTTON_BITS[event.button])
  );
}

/** Calls `onPress` for every press on `target` ({@link startsPress}) until the returned function runs. */
export function listenPress(
  target: EventTarget,
  onPress: (event: PointerEvent) => void,
  capture = false
): () => void {
  const listener = (event: Event): void => {
    if (startsPress(event as PointerEvent)) onPress(event as PointerEvent);
  };
  target.addEventListener('pointerdown', listener, capture);
  target.addEventListener('pointermove', listener, capture);
  return () => {
    target.removeEventListener('pointerdown', listener, capture);
    target.removeEventListener('pointermove', listener, capture);
  };
}
