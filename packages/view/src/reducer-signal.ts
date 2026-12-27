// `reducerSignal`: the typed-action state-machine primitive. State moves only by dispatching an
// action into a pure `(model, action) => model` fold. Built entirely on `signal()`/`untrack()`/
// `readonly()`, so it lives in its own sibling module (like `from-object.ts`) and cannot change
// `signal` semantics.
//
// `signal.set` takes a direct value only, so read-modify-write is spelled `s.set(f(s.peek()))`, and
// an update committed between that read and write is clobbered. An action has no such window: the
// fold always runs against the model as committed when the action is applied.
//
// Rules:
//   - QUEUEING: FIFO drain, three states. Idle: enqueue, then drain synchronously. Draining: enqueue
//     and return; the loop re-reads the committed model on every iteration, so an effect woken by
//     the drain's own commit can dispatch without losing order. Applying (dispatch from inside
//     `apply`): throw `ReactiveCycleError`.
//   - Commit granularity: each action commits through `.set` before the next is folded, so every
//     intermediate model is observable and `options.equals` applies per step.
//   - `batch()` needs no special handling: the model updates per action; notification waits for the
//     outermost batch.
//   - `apply` runs inside `untrack()`; a fold reads an upstream signal by reading it directly. There
//     is no injected-dependencies parameter.
//   - The read-and-dispatch cycle (an effect that reads the state and dispatches with no drain in
//     flight) is not suppressed: it raises `signal.set`'s `ReactiveCycleError`.
//   - A throwing `apply` resets the drain flags in a `finally` and clears the queue before
//     rethrowing. An error from notifying effects of a committed action leaves the queue alone: the
//     drain finishes, then rethrows (several errors as an `AggregateError`, as `flush()` does).
//   - The drain is not capped, unlike `flush()`'s `MAX_FLUSH_WAVES`: downstream effects that
//     dispatch unconditionally loop forever, and that is the caller's bug.
//   - Do not convert `packages/local-first/src/intent/machine.ts` to this; it is pure by design.
//   - Known limitation: `getNodeName(state)` is `undefined` even with `options.name`, because
//     `state` is a `readonly()` view. Pinned by a test.
//
// No product call site, by intent (the README's "Core by design: `reducerSignal` and `keyedMap`");
// the gallery's `mountReducerSignal()` drives it from a real caller.
//
// Design decisions and the reasoning behind each rule: packages/view/DESIGN.md, `reducer-signal.ts`.

import {
  ReactiveCycleError,
  readonly,
  signal,
  untrack,
  type ReadonlySignal,
  type SignalOptions,
} from './signals.js';

/** Where the drain is, as seen by a re-entrant `dispatch`. See the module header's QUEUEING section. */
type DrainPhase = 'applying' | 'draining' | 'idle';

/**
 * Create a state machine: a read-only {@link ReadonlySignal} holding the current model, plus a
 * `dispatch` that folds an action into it via the pure `apply`.
 *
 * Returns a tuple `[state, dispatch]`. `state` is produced by `readonly()`, so it is genuinely
 * `.set`-less at runtime, not merely typed that way; the only way the model changes is `dispatch`.
 *
 * `apply` must be pure: `(model, action) => nextModel`, with no side effects and no dispatching (see
 * the module header). It runs inside `untrack()`, so it may read upstream signals directly to get
 * always-fresh values without subscribing the dispatching reaction to them.
 *
 * `options` is forwarded verbatim to the underlying `signal()`: `equals` is applied per folded
 * action, and `name` labels the reducer in cycle-error messages.
 */
export function reducerSignal<M, A>(
  initial: M,
  apply: (model: M, action: A) => M,
  options?: SignalOptions<M>
): [ReadonlySignal<M>, (action: A) => void] {
  const model = signal(initial, options);
  // not-ui-text: names the reducer in the message of a cycle error
  const label = options?.name === undefined ? 'reducer' : `reducer "${options.name}"`;

  // Envelopes, not bare actions: `Array#shift()` is typed `A | undefined`, and `A` itself may
  // legitimately include `undefined`, so a bare queue could not distinguish "empty" from "an
  // undefined action" without a cast. A wrapper object never is `undefined`, which makes the
  // loop-termination check below both exact and cast-free.
  const queue: Array<{ readonly action: A }> = [];
  let phase: DrainPhase = 'idle';

  /** One fold, bracketed by the `applying` phase. Returns to `draining` in a `finally` (including
   * when `apply` throws) before the caller commits, because `.set` notifies effects and an effect
   * that dispatches must enqueue into the in-flight drain rather than trip the `applying` guard. */
  const fold = (current: M, action: A): M => {
    phase = 'applying';
    try {
      return untrack(() => apply(current, action));
    } finally {
      phase = 'draining';
    }
  };

  const dispatch = (action: A): void => {
    if (phase === 'applying') {
      throw new ReactiveCycleError(`${label} dispatched an action from inside its own apply()`);
    }
    queue.push({ action });
    // A drain is already running: it will reach this action. Returning here (rather than starting a
    // second drain) is what keeps the fold order FIFO and single-threaded.
    if (phase === 'draining') return;

    phase = 'draining';
    // Errors from `model.set` (an effect throwing during notification, or the self-write cycle
    // guard). They arrive after the action committed and say nothing about the queued actions, which
    // other dispatchers were already told were accepted, so the drain keeps going and
    // reports them once the queue is empty, as `flush()` does for effects.
    const errors: unknown[] = [];
    try {
      for (let entry = queue.shift(); entry !== undefined; entry = queue.shift()) {
        // `model.peek()` is re-read here, per iteration (not captured before the loop), so an
        // action enqueued re-entrantly during iteration N folds against the model as committed by
        // iteration N, which is the ordering guarantee.
        const next = fold(model.peek(), entry.action);
        try {
          model.set(next);
        } catch (err) {
          errors.push(err);
        }
      }
    } catch (err) {
      // A throwing `apply`: the failed fold is the one thing that does invalidate the backlog, so
      // it is discarded (in the `finally` below) rather than applied silently by a later dispatch.
      // Notification errors already collected still go out with it.
      errors.push(err);
    } finally {
      // One bad fold must not wedge the reducer, and must not leave a backlog to be applied
      // silently by some unrelated later dispatch. A no-op on the normal path: the loop drained it.
      queue.length = 0;
      phase = 'idle';
    }
    if (errors.length === 1) throw errors[0];
    if (errors.length > 1) {
      // The message lists each cause so the first reader of it still sees what failed.
      const causes = errors.map((e) => (e instanceof Error ? e.message : String(e))).join('; ');
      throw new AggregateError(
        errors,
        `${label}: ${errors.length} errors during dispatch: ${causes}`
      );
    }
  };

  return [readonly(model), dispatch];
}
