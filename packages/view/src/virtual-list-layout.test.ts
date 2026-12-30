import { describe, expect, it } from 'vitest';
import {
  carryOffset,
  computeRenderRange,
  computeScrollAdjustment,
  computeVisibleRange,
  constantRows,
  UNMEASURED_VIEWPORT_ROWS,
} from './virtual-list-layout.js';

describe('computeVisibleRange', () => {
  it('computes start/end under a sticky header from scrollTop/viewportHeight/rowHeight/overscan', () => {
    // headerHeight=40, rowHeight=30, scrollTop=200, viewportHeight=500, overscan=3
    // visible = ceil((500-40)/30) = 16
    // start = max(0, floor(200/30) - 3) = 6 - 3 = 3
    // end = 6 + (ceil((500-40)/30) + 1) + 3 = 6 + 17 + 3 = 26
    const range = computeVisibleRange(200, 500, 40, constantRows(30), 3);
    expect(range).toEqual({ start: 3, end: 26 });
  });

  it('clamps start to 0 when the raw computation would go negative', () => {
    // headerHeight=40, rowHeight=30, scrollTop=0 -> floor(0/30) - 3 = -3, clamped to 0
    const range = computeVisibleRange(0, 500, 40, constantRows(30), 3);
    expect(range.start).toBe(0);
    expect(range).toEqual({ start: 0, end: 20 });
  });

  it('spans the viewport whatever the result count', () => {
    // The range is a standing request: clamped to a one-row result it would stay [0, 1) after the
    // result grew. scrollTop=0, viewportHeight=500, rowHeight=30, overscan=3 -> ceil(500/30) + 1 + 3 = 21.
    const range = computeVisibleRange(0, 500, 0, constantRows(30), 3);
    expect(range).toEqual({ start: 0, end: 21 });
  });

  it('computeVisibleRange covers every on-screen row at overscan 0 and 1', () => {
    const header = 20;
    const rowH = 20;
    const viewport = 100;
    for (const overscan of [0, 1]) {
      for (const scrollTop of [0, 7, 40, 45, 59, 60, 133]) {
        const { start, end } = computeVisibleRange(
          scrollTop,
          viewport,
          header,
          constantRows(rowH),
          overscan
        );
        // Row r spans [header + r*rowH, header + (r+1)*rowH) in scroll content; the sticky header
        // covers [scrollTop, scrollTop + header), so the on-screen rows intersect
        // [scrollTop + header, scrollTop + viewport).
        const first = Math.floor(scrollTop / rowH);
        const last = Math.ceil((scrollTop + viewport - header) / rowH) - 1;
        expect(start).toBeLessThanOrEqual(first);
        expect(end).toBeGreaterThan(last);
      }
    }
  });

  it('reduces to the no-header case when headerHeight is 0', () => {
    // headerHeight=0, rowHeight=25, viewportHeight=250, scrollTop=100, overscan=2
    // visible = ceil(250/25) = 10
    // start = max(0, floor(100/25) - 2) = 4 - 2 = 2
    // end = 4 + (10 + 1) + 2 = 17
    const range = computeVisibleRange(100, 250, 0, constantRows(25), 2);
    expect(range).toEqual({ start: 2, end: 17 });
  });
});

describe('computeRenderRange', () => {
  // headerHeight=20, rowHeight=20, viewportHeight=400, overscan=8:
  // capacity = ceil((400-20)/20) + 1 + 16 = 36.
  const render = (data: { end: number; start: number }, scrollTop: number) =>
    computeRenderRange(data, scrollTop, 400, 20, constantRows(20), 8);

  it('renders a data window no larger than the viewport needs whole, wherever it sits', () => {
    expect(render({ start: 0, end: 36 }, 0)).toEqual({ start: 0, end: 36 });
    expect(render({ start: 500, end: 520 }, 0)).toEqual({ start: 500, end: 520 });
  });

  it('cuts a larger data window to the viewport, overscan included', () => {
    expect(render({ start: 0, end: 10_000 }, 0)).toEqual({ start: 0, end: 36 });
    // Row 5000 is the first one on screen at scrollTop 100000: overscan starts 8 rows earlier.
    expect(render({ start: 0, end: 10_000 }, 100_000)).toEqual({ start: 4992, end: 5028 });
    // Past the end of the data, the last `capacity` rows.
    expect(render({ start: 0, end: 10_000 }, 1_000_000)).toEqual({ start: 9964, end: 10_000 });
  });

  it('keeps the bottom row on screen with no overscan (one past computeVisibleRange)', () => {
    // scrollTop=40 under a 20px header in a 100px viewport shows rows 2..5.
    expect(computeRenderRange({ start: 0, end: 50 }, 40, 100, 20, constantRows(20), 0)).toEqual({
      start: 2,
      end: 7,
    });
  });

  it('sizes an unmeasured viewport as UNMEASURED_VIEWPORT_ROWS rows', () => {
    // capacity = UNMEASURED_VIEWPORT_ROWS + 1 + 16.
    const capacity = UNMEASURED_VIEWPORT_ROWS + 17;
    expect(computeRenderRange({ start: 0, end: 10_000 }, 0, 0, 20, constantRows(20), 8)).toEqual({
      start: 0,
      end: capacity,
    });
    expect(computeRenderRange({ start: 0, end: 10 }, 0, 0, 20, constantRows(20), 8)).toEqual({
      start: 0,
      end: 10,
    });
  });
});

describe('computeScrollAdjustment', () => {
  it('scrolls down when the row bottom edge is below the viewport', () => {
    // rowHeight=30, headerHeight=40, rank=10 -> top=300, bottom=300+30+40=370
    // scrollTop=100, viewportHeight=200 -> scrollTop+viewportHeight=300; 370 > 300
    // -> returns bottom - viewportHeight = 170
    const adjustment = computeScrollAdjustment(10, 100, 200, 40, constantRows(30));
    expect(adjustment).toBe(170);
  });

  it('returns null when the row is already fully visible', () => {
    // rowHeight=30, headerHeight=40, rank=5 -> top=150, bottom=150+30+40=220
    // scrollTop=100, viewportHeight=300 -> top >= scrollTop and bottom <= scrollTop+viewportHeight
    const adjustment = computeScrollAdjustment(5, 100, 300, 40, constantRows(30));
    expect(adjustment).toBeNull();
  });

  it('scrolls up (checked before the bottom case) when the row top is above scrollTop', () => {
    // rowHeight=30, headerHeight=40, rank=2 -> top=60, scrollTop=100 -> top < scrollTop
    // -> returns top = 60, regardless of what the bottom-edge check would say
    const adjustment = computeScrollAdjustment(2, 100, 300, 40, constantRows(30));
    expect(adjustment).toBe(60);
  });

  it('reduces to the no-header case when headerHeight is 0', () => {
    // rowHeight=20, headerHeight=0, rank=2 -> top=40, bottom=40+20+0=60
    // scrollTop=0, viewportHeight=50 -> scrollTop+viewportHeight=50; 60 > 50
    // -> returns bottom - viewportHeight = 10
    const adjustment = computeScrollAdjustment(2, 0, 50, 0, constantRows(20));
    expect(adjustment).toBe(10);
  });
});

describe('carryOffset', () => {
  it('keeps the row and the share of it that is scrolled away', () => {
    expect(carryOffset(constantRows(36), constantRows(72), 100 * 36 + 9)).toBe(100 * 72 + 18);
    expect(carryOffset(constantRows(72), constantRows(36), 100 * 72 + 18)).toBe(100 * 36 + 9);
    expect(carryOffset(constantRows(36), constantRows(72), 0)).toBe(0);
  });

  it('returns the very same offset for rows of the same height', () => {
    expect(carryOffset(constantRows(33.3), constantRows(33.3), 1234.56)).toBe(1234.56);
  });
});
