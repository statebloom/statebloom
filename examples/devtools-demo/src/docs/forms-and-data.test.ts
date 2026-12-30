// @vitest-environment happy-dom
// What the Forms and "Async resources" pages say their samples (./forms-and-data.ts) do. The chart loads
// once per page, so its failure is in ./forms-and-data.load-failure.test.ts.
import { afterEach, describe, expect, it, vi } from 'vitest';
import './forms-and-data.js';

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

function mount(tag: string): HTMLElement {
  const el = document.createElement(tag);
  document.body.append(el);
  return el;
}

describe('the Forms page sample', () => {
  it('labels the control and shows its error after a submit, wired to the control', () => {
    const form = mount('docs-title-form');
    const input = () => form.querySelector('input')!;
    expect(form.querySelector('label')?.getAttribute('for')).toBe('docs-title');
    expect(input().getAttribute('aria-invalid')).toBe('false');
    expect(input().getAttribute('aria-required')).toBe('true');
    expect(form.querySelector('[role="alert"]')).toBeNull();

    form.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    const error = form.querySelector('[role="alert"]');
    expect(error?.textContent).toContain('Enter a title.');
    expect(input().getAttribute('aria-invalid')).toBe('true');
    expect(input().getAttribute('aria-describedby')).toContain(error?.id);

    input().value = 'Plan';
    input().dispatchEvent(new Event('input'));
    expect(form.querySelector('[role="alert"]')).toBeNull();
    expect(input().getAttribute('aria-invalid')).toBe('false');
  });
});

describe('the Async resources page samples', () => {
  it('shows loading, then the data, and aborts a load a newer one replaces', async () => {
    const signals: AbortSignal[] = [];
    const replies: Array<(items: string[]) => void> = [];
    vi.stubGlobal('fetch', (_url: string, init: RequestInit) => {
      signals.push(init.signal!);
      const { promise, resolve } = Promise.withResolvers<Pick<Response, 'json' | 'ok'>>();
      replies.push((items) => resolve({ json: () => Promise.resolve(items), ok: true }));
      return promise;
    });
    const list = mount('docs-item-list');
    expect(list.querySelector('[role="status"]')?.textContent).toBe('Loading the items…');

    list.querySelector('button')!.click();
    expect(signals).toHaveLength(2);
    expect(signals[0]?.aborted).toBe(true);
    replies[1]?.(['a', 'b']);
    await vi.waitFor(() => expect(list.querySelectorAll('li')).toHaveLength(2));
    expect(list.querySelector('[role="status"]')).toBeNull();
  });

  it('reports a failed load', async () => {
    vi.stubGlobal('fetch', () => Promise.reject(new Error('offline')));
    const list = mount('docs-item-list');
    await vi.waitFor(() =>
      expect(list.querySelector('[role="alert"]')?.textContent).toBe(
        'The items could not be loaded.'
      )
    );
  });

  it('keeps the items while a reload runs and after it fails, and says which it is', async () => {
    vi.stubGlobal('fetch', () => Promise.resolve(Response.json(['a', 'b'])));
    const list = mount('docs-item-list');
    await vi.waitFor(() => expect(list.querySelectorAll('li')).toHaveLength(2));
    const row = list.querySelector('li');

    vi.stubGlobal('fetch', () => Promise.reject(new Error('offline')));
    list.querySelector('button')!.click();
    expect(list.querySelector('[role="status"]')?.textContent).toBe('Refreshing 2 items…');
    await vi.waitFor(() =>
      expect(list.querySelector('[role="alert"]')?.textContent).toBe(
        'The items could not be refreshed. They may be out of date.'
      )
    );
    expect(list.querySelector('[role="status"]')).toBeNull();
    expect(list.querySelectorAll('li')).toHaveLength(2);
    expect(list.querySelector('li')).toBe(row);
  });

  it('reports an HTTP error whose body is JSON', async () => {
    vi.stubGlobal('fetch', () =>
      Promise.resolve(Response.json({ message: 'boom' }, { status: 500 }))
    );
    const list = mount('docs-item-list');
    await vi.waitFor(() => expect(list.querySelector('[role="status"]')).toBeNull());
    expect(list.querySelector('[role="alert"]')?.textContent).toBe(
      'The items could not be loaded.'
    );
    expect(list.querySelectorAll('li')).toHaveLength(0);
  });

  it('loads the chart module on the first click, renders it and moves focus into it', async () => {
    const panel = mount('docs-report-panel');
    expect(customElements.get('docs-report-chart')).toBeUndefined();
    const button = panel.querySelector('button')!;
    button.focus();
    button.click();
    expect(panel.querySelector('[role="status"]')?.textContent).toBe('Loading the chart…');
    expect(document.activeElement).toBe(button);
    expect(button.getAttribute('aria-disabled')).toBe('true');
    await vi.waitFor(() =>
      expect(panel.querySelector('figcaption')?.textContent).toBe('Monthly report')
    );
    expect(customElements.get('docs-report-chart')).toBeDefined();
    // Focus follows into the chart, since the user asked for it.
    await vi.waitFor(() => expect(panel.contains(document.activeElement)).toBe(true));
  });
});
