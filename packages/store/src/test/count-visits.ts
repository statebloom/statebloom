// Counts the elements that the arrays, maps and sets of the code under test visit, so a test can
// compare how much work two store sizes take without a clock. A method that walks an array counts
// the whole array, also when it could stop early.

type Method = (this: unknown, ...args: unknown[]) => unknown;

const WALKS = [
  'concat',
  'every',
  'filter',
  'find',
  'findIndex',
  'findLast',
  'findLastIndex',
  'flatMap',
  'forEach',
  'includes',
  'indexOf',
  'map',
  'reduce',
  'slice',
  'some',
  'splice',
] as const;

/** Runs `work` and returns the number of elements it visited. */
export function countVisits(work: () => void): number {
  const stop = startCounting();
  let visits = 0;
  try {
    work();
  } finally {
    visits = stop();
  }
  return visits;
}

/** {@link countVisits} until `work` settles; what else runs meanwhile counts too. */
export async function countVisitsUntil(work: () => Promise<void>): Promise<number> {
  const stop = startCounting();
  let visits = 0;
  try {
    await work();
  } finally {
    visits = stop();
  }
  return visits;
}

function startCounting(): () => number {
  let visits = 0;
  const restore: Array<() => void> = [];
  const patch = (target: object, key: PropertyKey, wrap: (original: Method) => Method): void => {
    const original = Reflect.get(target, key) as Method;
    Reflect.set(target, key, wrap(original));
    restore.push(() => Reflect.set(target, key, original));
  };
  const counted = (original: Method): Method =>
    function (this: unknown, ...args) {
      const iterator = Reflect.apply(original, this, args) as Iterator<unknown>;
      return {
        next() {
          const step = iterator.next();
          if (step.done !== true) visits += 1;
          return step;
        },
        [Symbol.iterator]() {
          return this;
        },
      };
    };

  for (const key of WALKS) {
    patch(
      Array.prototype,
      key,
      (original) =>
        function (this: unknown, ...args) {
          if (Array.isArray(this)) visits += this.length;
          return Reflect.apply(original, this, args);
        }
    );
  }
  patch(Array.prototype, Symbol.iterator, counted);
  for (const prototype of [Map.prototype, Set.prototype]) {
    for (const key of ['entries', 'keys', 'values', Symbol.iterator] as const) {
      patch(prototype, key, counted);
    }
    patch(
      prototype,
      'forEach',
      (original) =>
        function (this: unknown, ...args) {
          if (typeof this === 'object' && this !== null && 'size' in this)
            visits += Number(this.size);
          return Reflect.apply(original, this, args);
        }
    );
  }
  return () => {
    // Newest first: `Map.prototype.entries` and its iterator are one function, patched twice.
    for (let index = restore.length - 1; index >= 0; index--) restore[index]?.();
    return visits;
  };
}
