// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  firstDayOfWeek,
  monthGrid,
  outOfBounds,
  parseBound,
  parseISO,
  parseRange,
  toISO,
} from './civil-date.js';

describe('parseISO', () => {
  it.each(['2026-02-28', '2028-02-29', '0099-12-31'])('reads %s back as written', (text) => {
    expect(toISO(parseISO(text)!)).toBe(text);
  });

  it.each(['2026-02-29', '2026-13-01', '2026-00-10', '2026-1-1', '06/20/2026', ''])(
    'refuses %j rather than rolling it over',
    (text) => {
      expect(parseISO(text)).toBeNull();
    }
  );
});

describe('parseRange', () => {
  it('sorts a reversed pair', () => {
    expect(parseRange(['2026-07-02', '2026-06-20'])).toEqual({
      end: parseISO('2026-07-02'),
      start: parseISO('2026-06-20'),
    });
  });

  it.each([[['2026-06-20', '']], [['2026-06-20']], ['2026-06-20']])('refuses %j', (value) => {
    expect(parseRange(value)).toBeNull();
  });
});

describe('outOfBounds', () => {
  it('includes both bounds and ignores one that is not a date', () => {
    const bounds = { max: parseBound('soon'), min: parseBound(' 2026-06-20 ') };
    expect(outOfBounds(parseISO('2026-06-20')!, bounds)).toBe(false);
    expect(outOfBounds(parseISO('2026-06-19')!, bounds)).toBe(true);
    expect(outOfBounds(parseISO('9999-01-01')!, bounds)).toBe(false);
  });
});

describe('the month grid', () => {
  it('starts on the first day of the locale week on or before the month', () => {
    const june = parseISO('2026-06-01')!; // a Monday
    expect(toISO(monthGrid(june, firstDayOfWeek('en-US'))[0]!)).toBe('2026-05-31');
    const grid = monthGrid(june, firstDayOfWeek('de-DE'));
    expect([grid.length, toISO(grid[0]!), toISO(grid.at(-1)!)]).toEqual([
      42,
      '2026-06-01',
      '2026-07-12',
    ]);
  });
});
