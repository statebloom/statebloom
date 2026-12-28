// Sparkline scaling for negative, 0..1 ratio, non-finite and very large data.
import { afterEach, describe, expect, it } from 'vitest';
import { render } from '@statebloom/view';
import { page } from 'vitest/browser';
import { sparkline } from './sparkline.js';

afterEach(() => document.body.replaceChildren());

const mount = (t: unknown): HTMLElement => {
  const c = document.createElement('div');
  document.body.append(c);
  render(t, c);
  return c;
};
const ys = (c: HTMLElement): number[] =>
  c
    .querySelector('polyline')!
    .getAttribute('points')!
    .split(' ')
    .map((p) => Number(p.split(',')[1]));

describe('sparkline scaling', () => {
  it('negative values stay inside the 0..32 viewBox', () => {
    for (const y of ys(mount(sparkline({ data: [-5, -2, -8, 3], color: 'red' })))) {
      expect(y).toBeGreaterThanOrEqual(0);
      expect(y).toBeLessThanOrEqual(32);
    }
  });

  it('a 0..1 ratio series uses the full height', () => {
    const y = ys(mount(sparkline({ data: [0.01, 0.02, 0.03, 0.04], color: 'red' })));
    expect(Math.min(...y)).toBe(0);
    expect(Math.max(...y)).toBe(32);
  });

  it('a NaN in the data does not blank the line', () => {
    const c = mount(sparkline({ data: [1, 2, Number.NaN, 4], color: 'red' }));
    const points = c.querySelector('polyline')!.getAttribute('points')!;
    expect(points).not.toContain('NaN');
    expect(points.split(' ')).toHaveLength(3);
  });

  it('handles very large series without overflowing the stack', () => {
    const data = Array.from({ length: 300_000 }, (_unused, i) => i);
    expect(() => mount(sparkline({ data, color: 'red' }))).not.toThrow();
  });
});

describe('sparkline label option', () => {
  it('exposes a labelled chart as an image with that name', () => {
    const c = mount(sparkline({ data: [1, 2, 3], color: 'red', label: 'Tasks created' }));
    const img = page.getByRole('img', { name: 'Tasks created' }).element();
    expect(img).toBe(c.querySelector('svg'));
    expect(img.getAttribute('aria-hidden')).toBeNull();
  });

  it('gives the placeholder the same image role and name without enough data', () => {
    const c = mount(sparkline({ data: [1], color: 'red', label: 'Tasks created' }));
    const img = page.getByRole('img', { name: 'Tasks created' }).element();
    expect(img).toBe(c.querySelector('div'));
    expect(c.querySelector('svg')).toBeNull();
  });

  it('keeps the drawing hidden and role-less without a label', () => {
    const svg = mount(sparkline({ data: [1, 2, 3], color: 'red' })).querySelector('svg')!;
    expect(svg.getAttribute('aria-hidden')).toBe('true');
    expect(svg.hasAttribute('role')).toBe(false);
    expect(svg.hasAttribute('aria-label')).toBe(false);
  });

  it('keeps the placeholder role-less without a label', () => {
    const div = mount(sparkline({ data: [], color: 'red' })).querySelector('div')!;
    expect(div.hasAttribute('role')).toBe(false);
    expect(div.hasAttribute('aria-label')).toBe(false);
  });

  it.each([
    ['line', [1, 2, 3]],
    ['placeholder', [1]],
  ])('hides the %s with an empty label, and without one', (_form, data) => {
    for (const label of ['', undefined]) {
      const drawing = mount(sparkline({ data, color: 'red', label })).firstElementChild!;
      expect(drawing.getAttribute('aria-hidden')).toBe('true');
      expect(drawing.hasAttribute('role')).toBe(false);
      expect(drawing.hasAttribute('aria-label')).toBe(false);
    }
    expect(page.getByRole('img').elements()).toEqual([]);
  });
});
