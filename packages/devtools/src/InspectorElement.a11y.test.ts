/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { defineElement, tag } from '@statebloom/view';
import type { InspectionSnapshot } from '@statebloom/local-first';
import { StoreHandle } from '@statebloom/local-first';
// Store wiring goes through the package's own store seam: storeSourceFromHandle assigned directly
// onto the element's public, per-instance `storeSource` property.
import { storeSourceFromHandle } from './store-source.js';
import { InspectorElement } from './InspectorElement.js';

// The element is registered by `installStatebloomDevtools()` at call time; these tests mount it
// directly, so they register it themselves.
defineElement(tag('inspector'), InspectorElement);

const SNAP: InspectionSnapshot = {
  intents: [
    {
      id: 'intent-1',
      entityId: 'e1',
      auditLabel: 'task.status.update',
      status: 'rejected',
      ts: 1,
      change: {} as never,
    },
  ],
  conflicts: [],
  subscriptions: [
    {
      subscriptionId: 's1',
      projection: 'my-work',
      params: {} as never,
      count: 3,
      createdAt: 0,
      lastChangeAt: null,
    },
  ],
  traces: [
    {
      t: 0,
      boundary: 'projection',
      op: 'query',
      params: {} as never,
      durationMs: 9,
      ok: true,
      traceId: 't1',
      spanId: 's1',
    },
  ],
};

function fakeStore() {
  const handle = { inspect: vi.fn(async () => SNAP) } as unknown as StoreHandle;
  return { handle };
}

/**
 * The rendered text of `selector`, whitespace-normalized.
 *
 * Asserting on raw `textContent` makes a test hostage to how oxfmt reflows the lit template that
 * produced the markup. When a template line crosses `printWidth`, oxfmt wraps it, turning
 * `<p …>${this.label}</p>` into three lines, and in lit-html that indentation is real text nodes,
 * so an exact `.toBe('Root A')` fails on a change that alters nothing observable. oxfmt formats
 * embedded HTML in `html` tagged templates and exposes no option to leave them alone, so line
 * breaking inside a template is the formatter's business and can move at any time.
 *
 * This is the same normalization `@statebloom/testing`'s `renderSnapshot` applies to every text
 * node it serializes, which is why snapshot-based assertions are not affected. Kept local rather
 * than exported from that package: this is test-internal, and adding a `@statebloom/testing` export
 * would be a StateBloom public-surface change for no gain.
 *
 * Collapses interior runs too, not just `trim()`: a reflow can break text mid-string
 * (`Render HUD —\n  Root B`), which a trim alone would still fail on.
 */
function textOf(el: Element, selector: string): string | undefined {
  const node = el.querySelector(selector);
  return node === null ? undefined : (node.textContent ?? '').replaceAll(/\s+/g, ' ').trim();
}

/** Mount an inspector wired to `store` (assigned directly), open it, and let the first
 *  inspection poll resolve. */
async function mountOpen(store: StoreHandle): Promise<InspectorElement> {
  const el = document.createElement(tag('inspector')) as InspectorElement;
  el.storeSource = storeSourceFromHandle(store);
  document.body.append(el);
  el.open();
  // createInspectionStore polls immediately on first subscribe; flush the async inspect().
  await Promise.resolve();
  await Promise.resolve();
  return el;
}

describe('InspectorElement a11y', () => {
  afterEach(() => {
    document.body.replaceChildren();
  });

  it('is a labelled dialog with a 5-tab tablist', async () => {
    const { handle } = fakeStore();
    const el = await mountOpen(handle);
    const dialog = el.querySelector('[role="dialog"]');
    expect(dialog).toHaveAttribute('aria-label', 'StateBloom Inspector');
    expect(el.querySelector('[role="tablist"]')).not.toBeNull();
    expect(el.querySelectorAll('[role="tab"]')).toHaveLength(5);
  });

  it('surfaces its `label` in the accessible name and a visible heading, when set', async () => {
    const { handle } = fakeStore();
    const el = await mountOpen(handle);
    el.label = 'Root A';
    el.close();
    el.open();
    const dialog = el.querySelector('[role="dialog"]');
    expect(dialog).toHaveAttribute('aria-label', 'StateBloom Inspector — Root A');
    expect(textOf(el, '[data-testid="dev.inspector.label"]')).toBe('Root A');
  });

  it('omits the label heading and uses the unlabelled accessible name when no `label` is set', async () => {
    const { handle } = fakeStore();
    const el = await mountOpen(handle);
    expect(el.querySelector('[data-testid="dev.inspector.label"]')).toBeNull();
    expect(el.querySelector('[role="dialog"]')).toHaveAttribute(
      'aria-label',
      'StateBloom Inspector'
    );
  });

  it('moves focus into the dialog on open and restores it on close', async () => {
    const { handle } = fakeStore();
    const trigger = document.createElement('button');
    document.body.append(trigger);
    trigger.focus();
    expect(document.activeElement).toBe(trigger);

    const el = await mountOpen(handle);
    expect(el.querySelector('[role="dialog"]')).toBe(document.activeElement);

    el.close();
    expect(document.activeElement).toBe(trigger);
    trigger.remove();
  });

  it('closes on Escape', async () => {
    const { handle } = fakeStore();
    const el = await mountOpen(handle);
    const dialog = el.querySelector('[role="dialog"]')!;
    dialog.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(el.querySelector('[role="dialog"]')).toBeNull();
  });

  it('closes on Escape when focus has left the dialog, and returns focus to the opener', async () => {
    const { handle } = fakeStore();
    const trigger = document.createElement('button');
    const elsewhere = document.createElement('button');
    document.body.append(trigger, elsewhere);
    trigger.focus();
    const el = await mountOpen(handle);
    elsewhere.focus();
    expect(el.contains(document.activeElement)).toBe(false);

    elsewhere.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(el.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('makes the scrolling tabpanel keyboard-focusable', async () => {
    const { handle } = fakeStore();
    const el = await mountOpen(handle);
    const panel = el.querySelector<HTMLElement>('[role="tabpanel"]')!;
    expect(panel).toHaveAttribute('tabindex', '0');
    expect(panel).toHaveAttribute('aria-labelledby', 'sb-tab-intents');
    panel.focus();
    expect(document.activeElement).toBe(panel);
  });

  it('switches tabs with ArrowRight, moving selection AND DOM focus (roving tabindex)', async () => {
    const { handle } = fakeStore();
    const el = await mountOpen(handle);
    const tablist = el.querySelector('[role="tablist"]')!;
    const tabsBefore = el.querySelectorAll<HTMLButtonElement>('[role="tab"]');
    expect(tabsBefore[0]).toHaveAttribute('aria-selected', 'true');
    tabsBefore[0]!.focus();

    tablist.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));

    const tabsAfter = el.querySelectorAll<HTMLButtonElement>('[role="tab"]');
    expect(tabsAfter[1]).toHaveAttribute('aria-selected', 'true');
    // Roving tabindex must move keyboard focus, not just selection (DoD §2.3).
    expect(document.activeElement).toBe(tabsAfter[1]);
    expect(tabsAfter[1]).toHaveAttribute('tabindex', '0');
    expect(tabsAfter[0]).toHaveAttribute('tabindex', '-1');
  });

  it.each(['altKey', 'ctrlKey', 'metaKey'])(
    'does not switch tabs on an arrow key with %s',
    async (modifier) => {
      const { handle } = fakeStore();
      const el = await mountOpen(handle);
      const selected = el.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')!;
      for (const key of ['ArrowRight', 'ArrowLeft']) {
        const event = new KeyboardEvent('keydown', {
          bubbles: true,
          cancelable: true,
          key,
          [modifier]: true,
        });
        selected.dispatchEvent(event);
        expect(event.defaultPrevented, key).toBe(false);
        expect(selected, key).toHaveAttribute('aria-selected', 'true');
      }
    }
  );

  it('shows utilization, wait, queue depth, queued and errors per resource in a labelled table', async () => {
    const base = { params: {} as never, traceId: 't', spanId: 's' };
    const inspect = vi.fn(async () => ({
      ...SNAP,
      traces: [
        { ...base, boundary: 'store', op: 'emit', t: 0, durationMs: 50, queuedMs: 0, ok: true },
        { ...base, boundary: 'store', op: 'emit', t: 50, durationMs: 25, queuedMs: 50, ok: true },
        {
          ...base,
          boundary: 'sync',
          op: 'apply',
          t: 0,
          durationMs: 100,
          ok: false,
          error: { kind: 'query', message: 'x' },
        },
      ],
    }));
    const el = await mountOpen({ inspect } as unknown as StoreHandle);
    el.selectTab('resources');
    const table = el.querySelector('table[aria-label="Resource usage"]');
    expect(table).not.toBeNull();
    const rows = [...(table?.querySelectorAll('tbody tr') ?? [])].map((tr) =>
      [...tr.children].map((cell) => (cell.textContent ?? '').trim())
    );
    expect(rows).toEqual([
      ['store', '75%', '50.0ms', '1', '—', '0'],
      ['sync', '100%', '0.0ms', '0', '—', '1'],
    ]);
  });

  it('keeps gauge samples out of Traces and shows the backlog under Queued', async () => {
    const base = { params: {} as never, traceId: 't', spanId: 's' };
    const inspect = vi.fn(async () => ({
      ...SNAP,
      traces: [
        { ...base, boundary: 'worker', op: 'run', t: 0, durationMs: 10, ok: true },
        { ...base, boundary: 'worker', op: 'queued', t: 5, durationMs: 0, ok: true, gauge: 2 },
        { ...base, boundary: 'worker', op: 'queued', t: 6, durationMs: 0, ok: true, gauge: 5 },
        { ...base, boundary: 'worker', op: 'queued', t: 8, durationMs: 0, ok: true, gauge: 2 },
      ],
    }));
    const el = await mountOpen({ inspect } as unknown as StoreHandle);
    el.selectTab('traces');
    const items = [...el.querySelectorAll('ul[aria-label="Trace stream"] li')];
    expect(items).toHaveLength(1);
    expect(items[0]?.textContent).not.toContain('queued');
    el.selectTab('resources');
    const row = el.querySelector('table[aria-label="Resource usage"] tbody tr');
    expect([...(row?.children ?? [])].map((c) => (c.textContent ?? '').trim())[4]).toBe(
      '2 (max 5)'
    );
  });
});
