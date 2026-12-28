// Dev-only diagnostic (SB214): a view that renders many times between two frames, so that all but one
// of the renders is never seen. It is how data that is written one value at a time shows up.
//
// Input is left alone: a drag or typing may write often, and each of those renders answers the user.
//
// Reached only from a `process.env.NODE_ENV !== 'production'` branch of `define-view-element.ts`, so a
// production bundle drops it.
import { RENDERS_BETWEEN_FRAMES } from './diagnostic-registry.js';
import { emitDiagnostic } from './diagnostics.js';

/** Renders of one element between two frames that are not reported. */
export const RENDERS_PER_FRAME_LIMIT = 20;

/** Events of the user that are no `UIEvent`. */
const PLAIN_INPUT_EVENTS = /^(?:change|input|scroll|submit|toggle)$/;

const reported = new Set<string>();
let renders = new WeakMap<Element, number>();
let frameAsked = false;

/** Whether an event of the user is being dispatched. A message or a timer is not one. */
function isAnswerToInput(): boolean {
  const event = window.event;
  if (event === undefined) return false;
  // Every `UIEvent` has `detail` and `view`.
  return ('detail' in event && 'view' in event) || PLAIN_INPUT_EVENTS.test(event.type);
}

/** Counts one render of `element`, a view, and reports its tag once when there are too many. */
export function noteViewRender(element: Element): void {
  const tag = element.localName;
  // A hidden page runs no frame, which would leave the count to grow without one.
  if (
    reported.has(tag) ||
    typeof requestAnimationFrame !== 'function' ||
    document.visibilityState === 'hidden' ||
    isAnswerToInput()
  ) {
    return;
  }
  if (!frameAsked) {
    frameAsked = true;
    requestAnimationFrame(() => {
      frameAsked = false;
      renders = new WeakMap();
    });
  }
  const count = (renders.get(element) ?? 0) + 1;
  renders.set(element, count);
  if (count <= RENDERS_PER_FRAME_LIMIT) return;
  reported.add(tag);
  emitDiagnostic({
    code: RENDERS_BETWEEN_FRAMES.code,
    message:
      `<${tag}> rendered more than ${RENDERS_PER_FRAME_LIMIT} times before the next frame, ` +
      `outside an input event. Write data that arrives on its own with createFrameWriter() from ` +
      `@statebloom/view/async, or put writes that are one change in batch(). ` +
      `See: ${RENDERS_BETWEEN_FRAMES.url}.`,
    nodeName: tag,
    severity: 'warn',
  });
}
