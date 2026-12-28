// The open popovers, tooltips and menu levels, in the order they opened, and the one rule for Escape:
// the layer that opened last answers first, and each keydown closes one layer. Without a shared order, each
// layer's own `document` listener would run in the order the layers opened, the outermost first (#868).
//
// A layer that is not concerned (the focus is in an unrelated field) passes the key on to the one below,
// and a key that something else has used (`defaultPrevented`) reaches none. The list of `sb-select` and
// `sb-combobox` is not here: their field has the focus, so they use the key before it gets to `document`.
// A modal `<dialog>` closes on a key that nothing prevented, after all of these.
//
// Internal: not re-exported from `overlays/index.ts` or the package barrel. No `document` access on
// import.
import type { Dispose } from '../signals.js';

/** Closes the layer for an Escape. Returns false when the key is not for it. */
type AnswerEscape = (event: KeyboardEvent) => boolean;

const layers: AnswerEscape[] = [];

/** Gives an Escape to the open layers. For an element that handles keys before they reach `document`,
 * where this runs for every other press. */
export function answerEscape(event: KeyboardEvent): void {
  if (event.key !== 'Escape' || event.defaultPrevented) return;
  for (let i = layers.length - 1; i >= 0; i -= 1) {
    if (layers[i]!(event)) {
      event.preventDefault();
      return;
    }
  }
}

/** Records a layer that has just opened. Call the returned {@link Dispose} once, when it closes. */
export function openLayer(answer: AnswerEscape): Dispose {
  if (layers.push(answer) === 1) document.addEventListener('keydown', answerEscape);
  return () => {
    layers.splice(layers.lastIndexOf(answer), 1);
    if (layers.length === 0) document.removeEventListener('keydown', answerEscape);
  };
}

/** Whether the focus is in one of `parts` of `host`, or on nothing: `<body>`, or an element around `host`
 * that got it from a click on something that takes none. */
export function hasFocusIn(host: HTMLElement, ...parts: readonly HTMLElement[]): boolean {
  const active =
    (host.getRootNode() as Document | ShadowRoot).activeElement ?? document.activeElement;
  return (
    active === null ||
    active === document.body ||
    active.contains(host) ||
    parts.some((part) => part.contains(active))
  );
}
