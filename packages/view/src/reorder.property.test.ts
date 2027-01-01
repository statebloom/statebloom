// The pure order of a list the user moves items in: a move is a permutation, and a held move always ends.
// The second half plays an application that answers late, out of step with the page, while items come, go
// and change places.
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  dropEarlierMove,
  moveItem,
  positionAfter,
  showing,
  showOrder,
  type Move,
  type ReorderState,
} from './reorder.js';

const POOL = ['a', 'b', 'c', 'd', 'e', 'f', 'g'] as const;
const sorted = (ids: readonly string[]): string[] => [...ids].sort();
const orderArb = fc.uniqueArray(fc.constantFrom(...POOL), { minLength: 1, maxLength: 7 });

/** What an application does with a move: the item goes after its new predecessor, or before its successor.
 * `undefined` when neither is there any more. */
function applyMove(order: readonly string[], move: Move): string[] | undefined {
  const rest = order.filter((id) => id !== move.id);
  if (rest.length === order.length) return rest;
  if (move.previousId === null && move.nextId === null) return [...order];
  const after = move.previousId === null ? -1 : rest.indexOf(move.previousId);
  const before = move.nextId === null ? -1 : rest.indexOf(move.nextId);
  const at = after >= 0 ? after + 1 : before >= 0 ? before : undefined;
  return at === undefined ? undefined : rest.toSpliced(at, 0, move.id);
}

describe('property: one move', () => {
  it('is a permutation that puts the item at `to` and leaves the order of the others', () => {
    fc.assert(
      fc.property(orderArb, fc.nat(), fc.nat(), (order, fromSeed, toSeed) => {
        const from = fromSeed % order.length;
        const to = toSeed % order.length;
        const id = order[from]!;
        const moved = moveItem(showing(order), id, to);
        if (from === to) {
          expect(moved).toBeUndefined();
          return;
        }
        const { move, state } = moved!;
        expect(sorted(state.projected)).toEqual(sorted(order));
        expect(state.projected.filter((other) => other !== id)).toEqual(
          order.filter((other) => other !== id)
        );
        expect(state.projected[to]).toBe(id);
        expect(move).toEqual({
          from,
          id,
          nextId: state.projected[to + 1] ?? null,
          previousId: state.projected[to - 1] ?? null,
          to,
        });
        // The application that follows the two neighbours gets the same order, and the move ends.
        const shown = applyMove(order, move)!;
        expect(shown).toEqual(state.projected);
        expect(showOrder(state, shown)).toEqual(showing(shown));
      })
    );
  });

  it('stays in the list in every direction', () => {
    expect(positionAfter(0, 'up', 3)).toBe(0);
    expect(positionAfter(1, 'up', 3)).toBe(0);
    expect(positionAfter(1, 'down', 3)).toBe(2);
    expect(positionAfter(2, 'down', 3)).toBe(2);
    expect(positionAfter(2, 'top', 3)).toBe(0);
    expect(positionAfter(0, 'bottom', 3)).toBe(2);
  });
});

type Step =
  | { readonly item: number; readonly kind: 'move'; readonly to: number }
  | { readonly kind: 'answer' | 'show' }
  | { readonly at: number; readonly kind: 'insert' | 'refuse' | 'remove' }
  | { readonly at: number; readonly kind: 'swap' };

const stepArb: fc.Arbitrary<Step> = fc.oneof(
  { weight: 4, arbitrary: fc.record({ kind: fc.constant('move'), item: fc.nat(), to: fc.nat() }) },
  {
    weight: 4,
    arbitrary: fc.record({ kind: fc.constantFrom('answer', 'show') }),
  },
  {
    weight: 2,
    arbitrary: fc.record({ kind: fc.constantFrom('insert', 'refuse', 'remove'), at: fc.nat() }),
  },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant('swap'), at: fc.nat() }) }
) as fc.Arbitrary<Step>;

describe('property: held moves', () => {
  it('end when the application has answered, whatever happened to the list meanwhile', () => {
    fc.assert(
      fc.property(orderArb, fc.array(stepArb, { maxLength: 24 }), (initial, steps) => {
        let state = showing(initial);
        /** The application's own order, and the moves it has not dealt with. */
        let data: readonly string[] = initial;
        let queue: readonly Move[] = [];
        let created = 0;

        const last = new Map<string, Move>();

        // In any order, as rejections arrive.
        const refuse = (move: Move): void => {
          queue = queue.filter((other) => other !== move);
          const isLast = last.get(move.id) === move;
          state = isLast ? showing(state.shown) : dropEarlierMove(state, move.id);
        };
        const answer = (): void => {
          const [move, ...rest] = queue;
          if (move === undefined) return;
          queue = rest;
          const next = applyMove(data, move);
          if (next === undefined) refuse(move);
          else data = next;
        };

        for (const step of steps) {
          // An answer that another change undoes before the page shows it cannot be seen, and its move would
          // stay held until the next one.
          if (['insert', 'remove', 'swap'].includes(step.kind)) state = showOrder(state, data);
          switch (step.kind) {
            case 'move': {
              const count = state.projected.length;
              if (count === 0) break;
              const id = state.projected[step.item % count]!;
              const moved = moveItem(state, id, step.to % count);
              if (moved === undefined) break;
              state = moved.state;
              queue = [...queue, moved.move];
              last.set(id, moved.move);
              break;
            }
            case 'answer':
              answer();
              break;
            case 'refuse':
              if (queue.length > 0) refuse(queue[step.at % queue.length]!);
              break;
            case 'show':
              state = showOrder(state, data);
              break;
            case 'insert':
              created += 1;
              data = data.toSpliced(step.at % (data.length + 1), 0, `new-${created}`);
              break;
            case 'remove':
              if (data.length > 0) data = data.toSpliced(step.at % data.length, 1);
              break;
            case 'swap': {
              const at = step.at % Math.max(data.length - 1, 1);
              const [first, second] = [data[at], data[at + 1]];
              if (first !== undefined && second !== undefined) {
                data = data.toSpliced(at, 2, second, first);
              }
              break;
            }
          }
          expect(sorted(state.projected)).toEqual(sorted(state.shown));
          for (const id of state.held.keys()) expect(state.shown).toContain(id);
        }

        // The application shows each answer by itself.
        state = showOrder(state, data);
        while (queue.length > 0) {
          answer();
          state = showOrder(state, data);
        }
        expect(state.held.size).toBe(0);
        expect(state.projected).toEqual(data);
      }),
      { numRuns: 2000 }
    );
  });
});

describe('a held move', () => {
  const press = (state: ReorderState, id: string, to: number): ReorderState =>
    moveItem(state, id, to)!.state;

  it('is what the next move counts from', () => {
    const once = press(showing(['a', 'b', 'c', 'd']), 'a', 1);
    const twice = moveItem(once, 'a', 2)!;
    expect(twice.move).toEqual({ from: 1, id: 'a', nextId: 'd', previousId: 'c', to: 2 });
  });

  it('outlives the answer to an earlier press', () => {
    const twice = press(press(showing(['a', 'b', 'c', 'd']), 'a', 1), 'a', 2);
    const answered = showOrder(twice, ['b', 'a', 'c', 'd']);
    expect(answered.projected).toEqual(['b', 'c', 'a', 'd']);
    expect(showOrder(answered, ['b', 'c', 'a', 'd']).held.size).toBe(0);
  });

  it('survives a change of the list that still shows the old place', () => {
    const moved = press(showing(['a', 'b', 'c']), 'a', 1);
    expect(showOrder(moved, ['a', 'b', 'x', 'c']).projected).toEqual(['b', 'a', 'x', 'c']);
    // The item it was to come after is gone.
    expect(showOrder(moved, ['a', 'c']).held.size).toBe(0);
  });

  it('ends when the application puts the item somewhere else', () => {
    const moved = press(showing(['a', 'b', 'c', 'd']), 'a', 3);
    const elsewhere = showOrder(moved, ['b', 'a', 'c', 'd']);
    expect(elsewhere.held.size).toBe(0);
    expect(elsewhere.projected).toEqual(['b', 'a', 'c', 'd']);
  });

  it('keeps the order of two items that wait, when every other one is gone', () => {
    const both = press(press(showing(['a', 'b', 'c', 'd']), 'd', 1), 'a', 1);
    expect(both.projected).toEqual(['d', 'a', 'b', 'c']);
    expect(showOrder(both, ['a', 'd']).projected).toEqual(['d', 'a']);
  });

  it('outlives the failure of an earlier press', () => {
    const twice = press(press(showing(['a', 'b', 'c', 'd']), 'a', 1), 'a', 2);
    const dropped = dropEarlierMove(twice, 'a');
    expect(dropped.projected).toEqual(['b', 'c', 'a', 'd']);
    // The last one is never dropped this way.
    expect(dropEarlierMove(dropped, 'a')).toBe(dropped);
  });

  it('costs nothing once it is over: the projected order is the shown one', () => {
    const order = ['b', 'a'];
    const { projected } = showOrder(press(showing(['a', 'b']), 'a', 1), order);
    expect(projected).toBe(order);
  });
});
