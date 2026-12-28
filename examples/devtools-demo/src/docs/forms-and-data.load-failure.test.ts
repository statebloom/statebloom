// @vitest-environment happy-dom
// The lazy-loading sample of ./forms-and-data.ts when its chunk does not load. A file of its own: the
// sample keeps a chart that has loaded for as long as the page lives.
import { afterEach, expect, it, vi } from 'vitest';
import './forms-and-data.js';

const chunk = vi.hoisted(() => ({ requests: 0 }));
vi.mock('./report-chart.js', () => {
  chunk.requests += 1;
  throw new Error('chunk failed');
});

afterEach(() => {
  document.body.replaceChildren();
});

it('keeps focus on the button while the chart loads and after a failure', async () => {
  const panel = document.createElement('docs-report-panel');
  document.body.append(panel);
  const button = panel.querySelector('button')!;
  button.focus();
  for (const attempt of [1, 2]) {
    button.click();
    button.click(); // joins the load under way
    expect(panel.querySelector('[role="status"]')?.textContent).toBe('Loading the chart…');
    expect(panel.querySelector('[role="alert"]')).toBeNull();
    expect(document.activeElement).toBe(button);
    await vi.waitFor(() =>
      expect(panel.querySelector('[role="alert"]')?.textContent).toBe(
        'The chart could not be loaded.'
      )
    );
    expect(document.activeElement).toBe(button);
    expect(button.getAttribute('aria-disabled')).toBe('false');
    expect(chunk.requests).toBe(attempt);
  }
});
