// Dev-only diagnostic: an `effect()` that `state()` created and that still runs after the element was removed.
//
// `state()` runs once for an element and owns nothing, so an effect created there runs until somebody stops it.
// Over a signal that outlives the element, such as a shared store, every element that was created and removed
// leaves one more effect behind that runs on each write.
//
// Mechanism. `state()` runs with a list as the owner of its effects (`collectEffects`), which an effect inside
// another effect, inside `unowned()` or in a controller's `hostConnected` never joins. A disposer added after
// `state()` looks at the list once the element's other disposers have run: at the terminal teardown, so a move
// in the page reports nothing, and at a hot swap.
//
// `define-view-element.ts` reaches this module only inside a bare `process.env.NODE_ENV !== 'production'` branch,
// so a production bundle drops it (`top-level-signal-read-check.prod-bundle.node.test.ts`).
import { EFFECT_OUTLIVES_ELEMENT } from './diagnostic-registry.js';
import { emitDiagnostic } from './diagnostics.js';
import { collectEffects, getNodeName, isStopped, type Dispose } from './signals.js';
import { openTopLevelReadWindow } from './top-level-signal-read-check.js';

/** Once per component: each of its elements makes the same mistake. */
const reported = new Set<string>();

/** Run `state`, the call of an element's `state()`, under the development checks for it. */
export function runStateChecked<T>(
  el: { addDisposer(dispose: Dispose): void; readonly localName: string },
  state: () => T
): T {
  const [result, effects] = collectEffects(() => openTopLevelReadWindow(el.localName, state));
  if (effects.length > 0) {
    // In a microtask: a disposer registered after this one stops its effect in the same pass.
    el.addDisposer(() => queueMicrotask(() => report(el.localName, effects)));
  }
  return result;
}

function report(tag: string, effects: readonly Dispose[]): void {
  const running = effects.filter((stop) => !isStopped(stop));
  if (running.length === 0 || reported.has(tag)) return;
  reported.add(tag);
  const names = running.map(getNodeName).filter((name) => name !== undefined);
  const which = names.length === 0 ? '' : ` (${names.join(', ')})`;
  emitDiagnostic({
    code: EFFECT_OUTLIVES_ELEMENT.code,
    message:
      `<${tag}>: state() created ${running.length === 1 ? 'an effect' : `${running.length} effects`}${which} ` +
      'that still runs after the element was removed. Register it with host.addDisposer(effect(...)), or start ' +
      `it in a controller's hostConnected() when it has to run again after a reconnect. See: ${EFFECT_OUTLIVES_ELEMENT.url}.`,
    nodeName: tag,
    severity: 'warn',
  });
}
