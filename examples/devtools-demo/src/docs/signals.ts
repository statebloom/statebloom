// The code samples of the docs site's "Signals, computed values and effects" page
// (site/src/pages/signals.astro). Each sample is a `docgen-example` region (site/scripts/lib/
// doc-examples.mjs) that the page prints as is; a sample that is a few statements sits inside a
// function so signals.test.ts can run it and check what the page says it does.
import {
  batch,
  computed,
  defineView,
  effect,
  fromObject,
  html,
  signal,
  untrack,
} from '@statebloom/view';
import { createFrameWriter } from '@statebloom/view/async';

/** The read and write calls of a signal; returns the signal after the write. */
export function readAndWrite() {
  // docgen-example:start signal
  const count = signal(0);
  count(); // 0: a read, tracked inside an effect, a computed or a template
  count.peek(); // 0: a read that is never tracked, for event handlers
  count.set(count.peek() + 1); // a write computed from the current value
  // docgen-example:end signal
  return count;
}

/** Two writes outside `batch`: the effect runs once for each. `log` receives every value it reads. */
export function writesRunEffectsInOrder(log: (value: number) => void): () => void {
  // docgen-example:start sync-timing
  const count = signal(0);
  const stop = effect(() => log(count())); // runs now: logs 0

  count.set(1); // the effect runs again before set() returns: logs 1
  count.set(2); // and again: logs 2
  // docgen-example:end sync-timing
  return stop;
}

/** Two writes inside `batch`: the effect runs once for both. */
export function batchedWrites(log: (value: number) => void): () => void {
  // docgen-example:start batch
  const first = signal(1);
  const second = signal(2);
  const stop = effect(() => log(first() + second())); // logs 3

  batch(() => {
    first.set(10);
    second.set(20);
  }); // one run for both writes: logs 30
  // docgen-example:end batch
  return stop;
}

/**
 * Messages that arrive on their own, written once per frame. `log` receives every value the effect
 * reads; `stop` ends the source and the effect.
 */
export function pricesOncePerFrame(log: (value: number) => void, source: EventTarget) {
  // docgen-example:start frame-writer
  const price = signal(0);
  const trades = signal(0);
  const frames = createFrameWriter();
  const stop = effect(() => log(price())); // runs now: logs 0

  const onMessage = (event: Event) => {
    if (!('data' in event)) return;
    frames.set(price, Number(event.data)); // the newest price wins
    frames.update(trades, (n) => n + 1); // counts from the queued value
  };
  source.addEventListener('message', onMessage);
  // docgen-example:end frame-writer
  return {
    trades,
    stop() {
      source.removeEventListener('message', onMessage);
      frames.dispose(); // applies what is pending, so the last message is not lost
      stop();
    },
  };
}

/** A computed over a signal; `onCompute` is called each time the derivation runs. */
export function derived(onCompute: () => void) {
  // docgen-example:start computed
  const price = signal(20);
  const quantity = signal(3);
  const total = computed(() => {
    onCompute();
    return price() * quantity();
  });

  total(); // 60
  quantity.set(4); // total is not computed here...
  total(); // ...but on this read: 80
  // docgen-example:end computed
  return { price, quantity, total };
}

/** An effect with a cleanup: a one-second ticker that `stop()` ends. */
export function ticker() {
  // docgen-example:start effect
  const seconds = signal(0);
  const stop = effect(() => {
    const id = setInterval(() => seconds.set(seconds.peek() + 1), 1000);
    return () => clearInterval(id); // runs before the next run, and on stop()
  });

  stop(); // ends the effect and runs its cleanup
  // docgen-example:end effect
  return seconds;
}

/** An effect that follows `query` alone. `search` receives both values of every run. */
export function followsOneSignal(search: (text: string, limit: number) => void) {
  // docgen-example:start one-dependency
  const query = signal('');
  const limit = signal(20);
  const stop = effect(() => {
    const text = query(); // the one signal this effect follows
    untrack(() => search(text, limit())); // reads in here do not subscribe
  });
  // docgen-example:end one-dependency
  return { limit, query, stop };
}

// docgen-example:start from-object
export const FilterPanel = defineView({
  tag: 'docs-filter-panel',
  state: () => fromObject({ query: '', ascending: true }),
  template: ({ query, ascending }) => html`
    <input
      aria-label="Filter"
      .value=${query()}
      @input=${(event: Event) => query.set((event.target as HTMLInputElement).value)}
    />
    <button type="button" @click=${() => ascending.set(!ascending())}>
      Sort ${ascending() ? 'A to Z' : 'Z to A'}
    </button>
  `,
});
// docgen-example:end from-object
