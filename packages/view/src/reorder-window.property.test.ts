// The order around a few places of a long list has to say what the whole order says: each sequence of moves and
// late answers is played against both.
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { moveItem, showing, showOrder, type Move } from './reorder.js';
import {
  moveBeside,
  moveToward,
  placesOf,
  rankOf,
  showRows,
  windowAround,
  type RankedRows,
  type WindowOrder,
} from './reorder-window.js';

const REACH = 3;
const COUNT = 40;
const initial = Array.from({ length: COUNT }, (_, index) => `r${index}`);

const rowsOf = (order: readonly string[], start = 0, end = order.length): RankedRows => ({
  count: order.length,
  idAt: (rank) => (rank >= start && rank < end ? order[rank] : undefined),
});

/** What an application does that stores a move by the neighbour it is told of. */
function follow(order: readonly string[], { id, previousId, nextId }: Move): readonly string[] {
  const rest = order.filter((other) => other !== id);
  const at = previousId === null ? rest.indexOf(nextId!) : rest.indexOf(previousId) + 1;
  return rest.toSpliced(at, 0, id);
}

const stepArb = fc.oneof(
  fc.record({
    direction: fc.constantFrom('up' as const, 'down' as const),
    kind: fc.constant('press' as const),
  }),
  fc.record({
    direction: fc.constantFrom('top' as const, 'bottom' as const),
    kind: fc.constant('end' as const),
  }),
  fc.record({
    beside: fc.nat(COUNT - 1),
    isAfter: fc.boolean(),
    kind: fc.constant('drop' as const),
  }),
  fc.record({ kind: fc.constant('answer' as const) })
);

describe('property: a move in a part of the order', () => {
  it('is the move in the whole order, however late the answers come', () => {
    fc.assert(
      fc.property(fc.nat(COUNT - 1), fc.array(stepArb, { maxLength: 20 }), (start, steps) => {
        const id = initial[start]!;
        let data: readonly string[] = initial;
        let whole = showing(data);
        let part: WindowOrder | undefined;
        let queue: readonly Move[] = [];
        const show = (): void => {
          whole = showOrder(whole, data);
          if (part === undefined) return;
          const ranks = placesOf(part).map((place) => data.indexOf(place));
          part = showRows(part, rowsOf(data), ranks, REACH);
          if (part.state.held.size === 0) part = undefined;
        };
        for (const step of steps) {
          if (step.kind === 'answer') {
            const [first, ...rest] = queue;
            if (first === undefined) continue;
            queue = rest;
            data = follow(data, first);
            show();
            continue;
          }
          const from = whole.projected.indexOf(id);
          let to = from;
          let moved;
          if (step.kind === 'drop') {
            // A drop is at a row in view, where an earlier move has been shown.
            if (queue.length > 0) continue;
            const beside = data[step.beside]!;
            if (beside === id) continue;
            const others = data.filter((other) => other !== id);
            to = others.indexOf(beside) + (step.isAfter ? 1 : 0);
            const around = windowAround(rowsOf(data), from, step.beside, REACH);
            moved = moveBeside(around, id, beside, step.isAfter);
          } else {
            to = { bottom: COUNT - 1, down: from + 1, top: 0, up: from - 1 }[step.direction];
            const order = part ?? windowAround(rowsOf(data), data.indexOf(id), undefined, REACH);
            moved = moveToward(order, id, step.direction);
          }
          const expected = to < 0 || to >= COUNT ? undefined : moveItem(whole, id, to);
          // The next row may be out of reach, when many moves are unanswered.
          if (moved === undefined && step.kind === 'press') continue;
          expect(moved?.move.from).toBe(expected?.move.from);
          expect(moved?.move.to).toBe(expected?.move.to);
          if (moved === undefined || expected === undefined) continue;
          const { nextId, previousId } = moved.move;
          expect([expected.move.nextId, undefined]).toContain(nextId);
          expect([expected.move.previousId, undefined]).toContain(previousId);
          expect(rankOf(moved.order, id)).toBe(to);
          whole = expected.state;
          part = moved.order.state.held.size > 0 ? moved.order : undefined;
          queue = [...queue, expected.move];
        }
        while (queue.length > 0) {
          data = follow(data, queue[0]!);
          queue = queue.slice(1);
          show();
        }
        expect(part).toBeUndefined();
      }),
      { numRuns: 2000 }
    );
  });
});

describe('rows that are not loaded', () => {
  const rows = rowsOf(initial, 10, 20);

  it('are passed on the way to an end, and the neighbour there is unknown', () => {
    const order = windowAround(rows, 15);
    expect(moveToward(order, 'r15', 'bottom')?.move).toEqual({
      from: 15,
      id: 'r15',
      nextId: null,
      previousId: undefined,
      to: 39,
    });
    expect(moveToward(order, 'r15', 'top')?.move).toEqual({
      from: 15,
      id: 'r15',
      nextId: undefined,
      previousId: null,
      to: 0,
    });
  });

  it('are not passed one by one', () => {
    expect(moveToward(windowAround(rows, 19), 'r19', 'down')).toBeUndefined();
    expect(moveToward(windowAround(rows, 11), 'r11', 'up')).toBeUndefined();
    expect(moveToward(windowAround(rows, 18), 'r18', 'down')?.move).toMatchObject({
      nextId: undefined,
      previousId: 'r19',
      to: 19,
    });
  });
});

it('has the same neighbour at both ends as the whole list', () => {
  const order = windowAround(rowsOf(initial), 0);
  expect(moveToward(order, 'r0', 'up')).toBeUndefined();
  expect(moveToward(order, 'r0', 'top')).toBeUndefined();
  expect(moveToward(windowAround(rowsOf(initial), 39), 'r39', 'bottom')).toBeUndefined();
});
