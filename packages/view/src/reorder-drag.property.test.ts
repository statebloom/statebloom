// The pure part of dragging an item: any sequence of events ends idle, and the items have room for each other
// wherever the dragged one is.
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { MOTION_EASE_SETTLE } from './motion-tokens.js';
import {
  ended,
  givenUp,
  IDLE,
  keepInside,
  landingOffset,
  moved,
  pressed,
  pressedAgain,
  scrollSpeed,
  shiftOf,
  targetOf,
  type Gesture,
  type RowPlace,
} from './reorder-drag.js';

const press = (pointerId: number, pointerType = 'mouse'): Gesture =>
  pressed('a', { clientX: 0, clientY: 0, pointerId, pointerType });

const pointer = fc.integer({ max: 3, min: 1 });
const at = fc.integer({ max: 20, min: -20 });
const eventArb = fc.oneof(
  fc.record({ kind: fc.constant('press' as const), pointer }),
  fc.record({ kind: fc.constant('move' as const), pointer, x: at, y: at }),
  fc.record({ kind: fc.constant('end' as const), pointer }),
  fc.record({ kind: fc.constant('escape' as const) })
);
type Played = typeof eventArb extends fc.Arbitrary<infer T> ? T : never;

function play(gesture: Gesture, event: Played): Gesture {
  switch (event.kind) {
    case 'end':
      return ended(gesture, event.pointer);
    case 'escape':
      return givenUp(gesture);
    case 'move':
      return moved(gesture, event.pointer, event.x, event.y);
    case 'press': {
      const next = pressedAgain(gesture, event.pointer);
      return next.phase === 'idle' ? press(event.pointer) : next;
    }
  }
}

describe('property: the gesture', () => {
  it('ends idle after any events, once its pointer is let go, and by two presses at most', () => {
    fc.assert(
      fc.property(fc.array(eventArb), pointer, (events, other) => {
        const gesture = events.reduce(play, IDLE);
        const released = [1, 2, 3].reduce(ended, gesture);
        expect(released).toBe(IDLE);
        // The release never came: what the next presses do anywhere on the page.
        expect(pressedAgain(pressedAgain(gesture, other), other)).toBe(IDLE);
      })
    );
  });

  it('drags only what its own pointer pressed and moved, and never again after it was given up', () => {
    fc.assert(
      fc.property(fc.array(eventArb), (events) => {
        let gesture: Gesture = IDLE;
        for (const event of events) {
          const before = gesture;
          gesture = play(gesture, event);
          if (gesture.phase !== 'dragging' || before.phase === 'dragging') continue;
          expect(before.phase).toBe('pressed');
          expect(event).toMatchObject({ kind: 'move', pointer: gesture.pointerId });
        }
      })
    );
  });

  it('takes a small move for a tap, and a larger one of a finger than of a mouse', () => {
    for (const [type, slop] of [
      ['mouse', 4],
      ['touch', 8],
      ['pen', 8],
    ] as const) {
      const gesture = press(1, type);
      expect(moved(gesture, 1, 0, slop - 1)).toBe(gesture);
      expect(moved(gesture, 1, 0, -slop)).toMatchObject({ id: 'a', phase: 'dragging' });
    }
  });
});

/** Rows of different heights with one gap, some of them no items. The row `from` is an item. */
const layoutArb = fc
  .record({
    gap: fc.integer({ max: 12, min: 0 }),
    rows: fc.array(fc.record({ height: fc.integer({ max: 90, min: 1 }), isItem: fc.boolean() }), {
      maxLength: 8,
      minLength: 1,
    }),
    seed: fc.nat(),
  })
  .map(({ gap, rows, seed }) => {
    const from = seed % rows.length;
    let top = 0;
    const places = rows.map(({ height, isItem }, index): RowPlace => {
      const place = {
        bottom: top + height,
        id: isItem || index === from ? String(index) : undefined,
        top,
      };
      top = place.bottom + gap;
      return place;
    });
    return { from, gap, places };
  });

describe('property: the places', () => {
  it('leave every row its room, in the order the drop gives', () => {
    fc.assert(
      fc.property(layoutArb, fc.integer({ max: 900, min: -900 }), ({ from, gap, places }, raw) => {
        const offset = keepInside(places, from, raw);
        const to = targetOf(places, from, offset);
        expect(places[to]!.id).toBeDefined();
        const order = places.map((_, index) => index).toSpliced(from, 1);
        order.splice(to, 0, from);
        let top = 0;
        for (const index of order) {
          const shift =
            index === from ? landingOffset(places, from, to) : shiftOf(places, from, to, index);
          expect(places[index]!.top + shift).toBe(top);
          top = places[index]!.bottom + shift + gap;
        }
      })
    );
  });

  it('let an item reach the first and the last place, and no further', () => {
    fc.assert(
      fc.property(layoutArb, ({ from, places }) => {
        const items = places.flatMap(({ id }, index) => (id === undefined ? [] : [index]));
        for (const [far, index] of [
          [-1e6, items[0]!],
          [1e6, items.at(-1)!],
        ] as const) {
          const offset = keepInside(places, from, far);
          expect(targetOf(places, from, offset)).toBe(index);
          expect(offset).toBe(landingOffset(places, from, index));
        }
      })
    );
  });

  it('change when the edge in front passes the middle of a row', () => {
    const rows = [0, 1, 2].map((n) => ({ bottom: n * 40 + 40, id: String(n), top: n * 40 }));
    expect([20, 21, 60, 61].map((offset) => targetOf(rows, 0, offset))).toEqual([0, 1, 1, 2]);
    expect([-20, -21, -61].map((offset) => targetOf(rows, 2, offset))).toEqual([2, 1, 0]);
  });
});

describe('scrolling near an edge', () => {
  it('is faster the nearer to the edge, and rests in the middle', () => {
    expect(scrollSpeed(300, 0, 600)).toBe(0);
    expect(scrollSpeed(70, 0, 600)).toBe(0);
    const [near, nearer, edge, outside] = [40, 20, 0, -50].map((y) => scrollSpeed(y, 0, 600));
    expect(near).toBeLessThan(0);
    expect(nearer).toBeLessThan(near!);
    expect(edge).toBeLessThan(nearer!);
    expect(outside).toBe(edge);
    expect(scrollSpeed(600, 0, 600)).toBe(-edge!);
    // No room to rest in would be no room to drop in.
    expect(scrollSpeed(20, 0, 40)).toBe(0);
    expect(scrollSpeed(20, 30, 10)).toBe(0);
  });
});

describe('the settle curve', () => {
  it('is the spring its comment describes', () => {
    const z = 0.85;
    const w = Math.sqrt(1 - z * z);
    const spring = (t: number): number =>
      1 - Math.exp(-z * t) * (Math.cos(w * t) + (z / w) * Math.sin(w * t));
    const end = Math.log(1000) / z;
    const points = Array.from({ length: 21 }, (_, index) =>
      index === 20 ? 1 : Number(spring((index / 20) * end).toFixed(3))
    );
    expect(MOTION_EASE_SETTLE).toBe(`linear(${points.join(', ')})`);
  });
});
