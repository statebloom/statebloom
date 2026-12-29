// a11y coverage for the generic Spinner primitive. Its label is hidden text inside a `role="status"`
// node (#49) and is spoken once, through the shared `announce()` regions: a live region inserted with
// its text is often silent (#398).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { html, render } from '@statebloom/view';
import { ANNOUNCE_DEDUPE_WINDOW_MS, teardownAnnouncer } from '@statebloom/view/announcer';
import { spinner, spinnerClass } from './spinner.js';

let container: HTMLDivElement;

function mount(node: unknown): HTMLElement {
  container = document.createElement('div');
  document.body.append(container);
  render(node, container);
  return container.firstElementChild as HTMLElement;
}

afterEach(() => {
  document.body.replaceChildren();
});

describe('spinner — semantics', () => {
  it('renders role="status" holding the default label as visually hidden text', () => {
    const el = mount(spinner());
    expect(el.getAttribute('role')).toBe('status');
    expect(el.textContent?.trim()).toBe('Loading');
    const text = el.querySelector('span');
    expect(text?.className).toContain('sb:sr-only');
    // The name lives in the content, so there is no second, competing `aria-label`.
    expect(el.hasAttribute('aria-label')).toBe(false);
  });

  it('accepts a caller-supplied (i18n-ready) label', () => {
    const el = mount(spinner({ label: 'Loading portfolios...' }));
    expect(el.textContent?.trim()).toBe('Loading portfolios...');
  });

  it('applies data-testid passthrough, and omits it when absent', () => {
    expect(mount(spinner({ testId: 'project.spinner' })).getAttribute('data-testid')).toBe(
      'project.spinner'
    );
    expect(mount(spinner()).hasAttribute('data-testid')).toBe(false);
  });
});

describe('spinner — announcement', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    teardownAnnouncer();
  });
  afterEach(() => {
    teardownAnnouncer();
    vi.useRealTimers();
  });

  /** What the polite region says once pending announcements are written, past the de-dupe window. */
  async function spoken(): Promise<string> {
    await vi.advanceTimersByTimeAsync(ANNOUNCE_DEDUPE_WINDOW_MS);
    return document.querySelector('[data-sb-live-region="polite"]')?.textContent ?? '';
  }

  it('speaks the label when it appears, and is no live region itself', async () => {
    const el = mount(spinner({ label: 'Loading messages' }));
    expect(el.getAttribute('aria-live')).toBe('off');
    expect(await spoken()).toBe('Loading messages');
  });

  it('is silent on a re-render and speaks a changed label', async () => {
    mount(spinner({ label: 'Loading' }));
    await spoken();
    teardownAnnouncer();
    render(spinner({ label: 'Loading' }), container);
    expect(await spoken()).toBe('');
    render(spinner({ label: 'Still loading' }), container);
    expect(await spoken()).toBe('Still loading');
  });

  it('speaks one shared label once for several spinners', async () => {
    mount(html`${spinner()}${spinner()}`);
    expect(await spoken()).toBe('Loading');
  });

  it('speaks each time a wrapper shows it again', async () => {
    const said: string[] = [];
    container = document.createElement('div');
    document.body.append(container);
    for (const loading of [true, false, true, true]) {
      render(html`<div ?hidden=${!loading}>${spinner({ label: 'Loading mail' })}</div>`, container);
      said.push(await spoken());
      teardownAnnouncer();
    }
    expect(said).toEqual(['Loading mail', '', 'Loading mail', '']);
  });

  it.each([
    html`<div aria-hidden="true">${spinner()}</div>`,
    html`<div hidden>${spinner()}</div>`,
    html`<div inert>${spinner()}</div>`,
  ])('is silent where a screen reader does not reach it (%#)', async (template) => {
    mount(template);
    expect(await spoken()).toBe('');
  });
});

describe('spinnerClass — size mapping (bridged @theme utilities only)', () => {
  it('defaults to the md (32px) size', () => {
    const cls = spinnerClass({});
    expect(cls).toContain('sb:h-8 sb:w-8');
    expect(cls).toContain('sb:animate-spin');
    expect(cls).toContain('sb:border-accent-strong');
  });

  it('maps each size to its dimensions', () => {
    expect(spinnerClass({ size: 'sm' })).toContain('sb:h-4 sb:w-4');
    expect(spinnerClass({ size: 'lg' })).toContain('sb:h-12 sb:w-12');
  });

  it('appends escape-hatch class last', () => {
    expect(spinnerClass({ class: 'mx-auto mb-4' }).endsWith('mx-auto mb-4')).toBe(true);
  });
});
