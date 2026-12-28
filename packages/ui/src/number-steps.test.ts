import { describe, expect, it } from 'vitest';
import { defaultLargeStep, stepFrom, stepsAround } from './number-steps.js';

describe('stepFrom', () => {
  it('adds up without the noise of binary fractions', () => {
    let value: number | null = 0;
    for (let count = 0; count < 3; count += 1) value = stepFrom(value, 0.1, { step: 0.1 });
    expect(value).toBe(0.3);
    expect(stepFrom(1.25, 1, {})).toBe(2.25);
  });

  it.each([
    ['nothing gives the first step', null, 1, {}, 1],
    ['nothing gives the first step down', null, -1, {}, -1],
    ['nothing goes to the limits', null, 1, { min: 5 }, 5],
    ['nothing goes to the limits from above', null, 1, { max: -5 }, -5],
    ['a number between two steps goes to the next', 1.25, 0.5, { step: 0.5 }, 1.5],
    ['and down to the one before', 1.25, -0.5, { step: 0.5 }, 1],
    ['the steps are counted from the minimum', 4, 3, { min: 1, step: 3 }, 7],
    ['a large step ends on a step', 0, 10, { min: 0, step: 3 }, 9],
    ['a step over the maximum ends on it', 95, 10, { max: 100 }, 100],
    ['or on the last step before it', 6, 10, { max: 10, min: 0, step: 3 }, 9],
    ['a number outside comes back to the limit', 500, -1, { max: 100 }, 100],
  ] as const)('%s', (_name, value, by, limits, next) => {
    expect(stepFrom(value, by, limits)).toBe(next);
  });

  it.each([
    ['at the maximum', 100, 1, { max: 100 }],
    ['at the minimum', 0, -1, { min: 0 }],
    ['at the last step', 9, 3, { max: 10, min: 0, step: 3 }],
    ['away from the limits', 500, 1, { max: 100 }],
  ] as const)('leads nowhere %s', (_name, value, by, limits) => {
    expect(stepFrom(value, by, limits)).toBeNull();
  });
});

it('a large step is ten steps, without the noise of binary fractions', () => {
  const steps = [0.07, 0.09, 0.57, 0.023, 1, 5];
  expect(steps.map(defaultLargeStep)).toEqual([0.7, 0.9, 5.7, 0.23, 10, 50]);
  // With the noise, 0.09 * 10 lies below the tenth step and would lead to the ninth.
  for (const step of steps) {
    const large = defaultLargeStep(step);
    expect(stepFrom(0, large, { min: 0, step })).toBe(large);
    expect(stepFrom(large, -large, { min: 0, step })).toBe(0);
  }
});

it('stepsAround finds the steps next to a number, or the number itself', () => {
  expect(stepsAround(0.3, 0, 0.1)).toEqual([0.3, 0.3]);
  expect(stepsAround(4, 0, 3)).toEqual([3, 6]);
  expect(stepsAround(5, 0, 3)).toEqual([3, 6]);
  expect(stepsAround(-1, 0, 3)).toEqual([-3, 0]);
  expect(stepsAround(1_000_000.01, 0, 0.01)).toEqual([1_000_000.01, 1_000_000.01]);
});
