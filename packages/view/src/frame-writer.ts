// `createFrameWriter()`: for data that arrives on its own (a socket, a timer, a stream) and faster
// than the screen draws. A write outside `batch()` runs its effects at once, which suits input; a
// hundred of them between two frames render a view a hundred times for one picture.
//
// It holds one value per signal, not a queue of writes, so what it holds is bounded by the number of
// signals however long no frame comes. A signal has one queued value across all writers: a second
// writer takes it over, so the latest write wins whichever writer's frame runs first.
import { batch, untrack, type Signal } from './signals.js';

/** Applies the writes it is given in one `batch()` per animation frame; see {@link createFrameWriter}. */
export interface FrameWriter {
  /**
   * Applies what is pending now, and writes every later `set` and `update` at once. Call it where
   * the source of the data stops, so that its last values are not lost with a frame that never comes.
   */
  dispose(): void;
  /** Applies what is pending now, in one `batch()`. */
  flush(): void;
  /**
   * Queues `value` for `target`, in place of the value already queued, by this writer or another. A
   * direct `target.set()` made afterwards is newer and drops the queued value.
   */
  set<T>(target: Signal<T>, value: T): void;
  /**
   * Queues what `change` makes of the value `target` will have: the queued one, else its own. Until
   * the frame `target()` still reads the old value, so `set(target, target() + 1)` loses writes.
   */
  update<T>(target: Signal<T>, change: (current: T) => T): void;
}

interface Pending {
  /** Forgets the queued value and puts the signal's own `set` back; a second call does nothing. */
  drop(): void;
  value: unknown;
  /** Writes `value` to the signal. */
  write(value: unknown): void;
}

/** The queued entry of a signal, of whichever writer holds it. */
const queued = new WeakMap<object, Pending>();

/**
 * Creates a {@link FrameWriter}. Its writes are applied before the next paint, or after a timer where
 * no frame will come: on a hidden page, on one hidden before its frame, and without
 * `requestAnimationFrame`.
 */
export function createFrameWriter(): FrameWriter {
  const pending = new Map<object, Pending>();
  let frame: number | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;

  const isHidden = (): boolean =>
    typeof document !== 'undefined' && document.visibilityState === 'hidden';

  // A hidden page runs no animation frame, so a frame asked for while it showed may never come.
  function onVisibilityChange(): void {
    if (!isHidden()) return;
    unschedule();
    schedule();
  }

  function schedule(): void {
    if (frame !== undefined || timer !== undefined) return;
    if (typeof requestAnimationFrame !== 'function' || isHidden()) {
      timer = setTimeout(flush, 0);
      return;
    }
    frame = requestAnimationFrame(flush);
    // A worker has frames and no document.
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibilityChange);
    }
  }

  function unschedule(): void {
    clearTimeout(timer);
    if (frame !== undefined) {
      cancelAnimationFrame(frame);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibilityChange);
      }
    }
    frame = timer = undefined;
  }

  function flush(): void {
    unschedule();
    if (pending.size === 0) return;
    const taken = [...pending.values()];
    pending.clear();
    // `batch` sets every value before the effects run, so an effect that throws loses none.
    // Untracked, so that an effect may call this for a signal it reads.
    untrack(() =>
      batch(() => {
        for (const entry of taken) {
          entry.drop();
          entry.write(entry.value);
        }
      })
    );
  }

  function queue<T>(target: Signal<T>, value: T): void {
    if (disposed) {
      target.set(value);
      return;
    }
    const held = pending.get(target);
    if (held !== undefined) {
      held.value = value;
      return;
    }
    // Another writer's value is older than this one.
    queued.get(target)?.drop();
    const own = target.set;
    const write = (next: unknown): void => {
      Reflect.apply(own, target, [next]);
    };
    // A direct write from now on is newer than the queued one. Comparing values would miss a write
    // of the value the signal already has, which changes nothing and still has to win.
    const direct = (next: T): void => {
      entry.drop();
      write(next);
    };
    const entry: Pending = {
      value,
      write,
      drop(): void {
        if (queued.get(target) !== entry) return;
        queued.delete(target);
        pending.delete(target);
        // Something else may have wrapped `direct` in turn: it then stays, and drops nothing.
        if (target.set === direct) target.set = own;
      },
    };
    target.set = direct;
    queued.set(target, entry);
    pending.set(target, entry);
    schedule();
  }

  return {
    set: queue,
    update<T>(target: Signal<T>, change: (current: T) => T): void {
      const held = queued.get(target);
      // Only `queue` fills an entry, with the type of its signal.
      const current = held === undefined ? target.peek() : (held.value as T);
      queue(
        target,
        untrack(() => change(current))
      );
    },
    flush,
    dispose() {
      disposed = true;
      flush();
    },
  };
}
