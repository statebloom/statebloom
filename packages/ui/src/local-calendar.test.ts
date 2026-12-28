// The arithmetic of every calendar the engine has, checked against what the engine itself writes for each
// day. Engines may disagree about an observed calendar, so nothing here names a fixed date of one.
import { describe, expect, it } from 'vitest';
import { addDays, type CalendarDate, utcInstant } from './civil-date.js';
import { monthCalendar } from './local-calendar.js';

const CALENDARS = Intl.supportedValuesOf('calendar');
/** Around two Hebrew leap months (2024 and 2027), a Persian leap day (2025) and a Chinese leap month
 * (2025). */
const FIRST: CalendarDate = { day: 10, month: 0, year: 2023 };
const MONTHS = 60;

const dayFormat = (calendar: string): Intl.DateTimeFormat =>
  new Intl.DateTimeFormat('en-u-nu-latn', {
    calendar,
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
    year: 'numeric',
  });

describe.each(CALENDARS)('the %s calendar', (name) => {
  const calendar = monthCalendar(name);

  it('has every day once, in months that count from 1', () => {
    const format = dayFormat(name);
    let start = calendar.monthStart(FIRST);
    for (let month = 0; month < MONTHS; month += 1) {
      const next = calendar.addMonths(start, 1);
      expect(calendar.addMonths(next, -1)).toEqual(start);
      const days: number[] = [];
      const months = new Set<string>();
      for (let day = start; utcInstant(day) < utcInstant(next); day = addDays(day, 1)) {
        const parts = format.formatToParts(utcInstant(day));
        days.push(Number(parts.find(({ type }) => type === 'day')?.value));
        months.add(parts.find(({ type }) => type === 'month')?.value ?? '');
        expect(calendar.monthStart(day)).toEqual(start);
      }
      expect(days).toEqual(days.map((_day, index) => index + 1));
      expect(months.size).toBe(1);
      start = next;
    }
  });

  it('comes back to the same month after a year forward and a year back', () => {
    let start = calendar.monthStart(FIRST);
    const format = new Intl.DateTimeFormat('en-u-nu-latn', {
      calendar: name,
      month: 'long',
      timeZone: 'UTC',
    });
    for (let month = 0; month < MONTHS; month += 1) {
      const next = calendar.addYears(start, 1);
      const days = (utcInstant(next).getTime() - utcInstant(start).getTime()) / 86_400_000;
      expect(days).toBeGreaterThan(350);
      expect(days).toBeLessThan(386);
      // A leap month has no namesake in the next year, and its neighbour is the one to come back to.
      if (format.format(utcInstant(next)) === format.format(utcInstant(start))) {
        expect(calendar.addYears(next, -1)).toEqual(start);
      }
      start = calendar.addMonths(start, 1);
    }
  });
});

describe('a calendar whose days `Intl` counts with a gap', () => {
  it('keeps the months whole where Buddhist dates change from Julian to Gregorian', () => {
    const calendar = monthCalendar('buddhist');
    let start = calendar.monthStart({ day: 1, month: 7, year: 1582 });
    for (let month = 0; month < 5; month += 1) {
      const next = calendar.addMonths(start, 1);
      expect(calendar.monthStart(addDays(next, -1))).toEqual(start);
      expect(calendar.addMonths(next, -1)).toEqual(start);
      start = next;
    }
  });
});
