// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { defineView, html, signal, tag as resolveTag } from '@statebloom/view';
import { installDefineViewProfiler, resetInspectables } from '@statebloom/view/dev';
import { InspectorElement } from './InspectorElement.js';

// Aliased on import (`resolveTag`) — every `it` below declares its own local `const tag = freshTag()`
// for the `defineView` under test, and shadowing the resolver import with that would be confusing.
const INSPECTOR_TAG = resolveTag('inspector');
if (!customElements.get(INSPECTOR_TAG)) customElements.define(INSPECTOR_TAG, InspectorElement);

let tagSeq = 0;
const freshTag = (): `${string}-${string}` => `sb-inspector-view-${tagSeq++}`;

afterEach(() => {
  installDefineViewProfiler(false);
  resetInspectables();
  document.body.replaceChildren();
});
beforeEach(() => installDefineViewProfiler());

describe('InspectorElement Components section', () => {
  it('lists connected defineView instances and shows input metadata', () => {
    const tag = freshTag();
    defineView({
      tag,
      devtools: { redact: ['token'] },
      properties: { token: 'sk-1', label: 'hello' },
      state: () => ({ n: signal(0) }),
      template: () => html`<span>x</span>`,
    });
    document.body.append(document.createElement(tag));

    const inspector = document.createElement(INSPECTOR_TAG) as InspectorElement;
    document.body.append(inspector);
    inspector.open();
    inspector.selectTab('components');

    const text = inspector.textContent ?? '';
    expect(text).toContain(tag);
    expect(text).toContain('token'); // name shown
    expect(text).toContain('label');
  });

  it('follows views mounted while it is open, and picks up the ones mounted while it was closed', async () => {
    const tag = freshTag();
    defineView({ tag, state: () => ({ n: signal(0) }), template: () => html`<span>x</span>` });
    const inspector = document.createElement(INSPECTOR_TAG) as InspectorElement;
    document.body.append(inspector);
    inspector.open();
    inspector.selectTab('components');
    expect(inspector.textContent).not.toContain(tag);

    document.body.append(document.createElement(tag));
    await Promise.resolve();
    expect(inspector.textContent).toContain(tag);

    inspector.close();
    document.body.append(document.createElement(tag));
    await Promise.resolve();
    inspector.open();
    inspector.selectTab('components');
    expect(inspector.querySelectorAll('[data-testid="dev.inspector.componentRow"]')).toHaveLength(
      2
    );
  });

  it('never surfaces a redacted or unavailable value even with "Show values" on', () => {
    const tag = freshTag();
    defineView({
      tag,
      devtools: { redact: ['token'] },
      properties: { token: 'sk-1', label: 'hello' },
      state: () => ({ n: signal(0) }),
      template: () => html`<span>x</span>`,
    });
    document.body.append(document.createElement(tag));

    const inspector = document.createElement(INSPECTOR_TAG) as InspectorElement;
    document.body.append(inspector);
    inspector.open();
    inspector.selectTab('components');

    // Select the component and turn value-peeking on.
    const selectButton = inspector.querySelector<HTMLButtonElement>(
      '[data-testid="dev.inspector.componentRow"]'
    );
    selectButton?.click();
    const showValuesToggle = inspector.querySelector<HTMLButtonElement>(
      '[data-testid="dev.inspector.showValues"]'
    );
    showValuesToggle?.click();

    const text = inspector.textContent ?? '';
    expect(text).not.toContain('sk-1');
    expect(text).toContain('‹redacted›');
  });

  it('renders the actual JSON value for a non-redacted peek once "Show values" is on', () => {
    const tag = freshTag();
    defineView({
      tag,
      devtools: { redact: ['token'] },
      properties: { token: 'sk-1', label: 'hello' },
      state: () => ({ n: signal(0) }),
      template: () => html`<span>x</span>`,
    });
    document.body.append(document.createElement(tag));

    const inspector = document.createElement(INSPECTOR_TAG) as InspectorElement;
    document.body.append(inspector);
    inspector.open();
    inspector.selectTab('components');

    // Drive the same controls the UI exposes — select the component, then flip the "Show values"
    // toggle — rather than reaching into internal state.
    const selectButton = inspector.querySelector<HTMLButtonElement>(
      '[data-testid="dev.inspector.componentRow"]'
    );
    selectButton?.click();
    const showValuesToggle = inspector.querySelector<HTMLButtonElement>(
      '[data-testid="dev.inspector.showValues"]'
    );
    showValuesToggle?.click();

    // Positive path: a non-redacted `{ kind: 'value' }` peek must render its actual JSON, not a
    // sentinel. This is the counterpart to the redaction test above — together they rule out a
    // `renderInspectionValue` that unconditionally returns '‹redacted›' (which would pass the
    // negative-only assertions but never surface a real value).
    const text = inspector.textContent ?? '';
    expect(text).toContain('"hello"'); // JSON.stringify('hello') for the non-redacted `label` input
  });

  it('renders a legible fallback (never throws) for values JSON.stringify cannot represent', () => {
    const tag = freshTag();
    // `JSON.stringify` returns `undefined` for a function (not a string, not a throw), so a
    // `renderInspectionValue` that relied on it would render an empty cell instead of crashing.
    // This is asserted alongside the circular-reference case below, which does throw.
    const onClick = (): void => {};
    const circular: { self?: unknown } = {};
    circular.self = circular;
    defineView({
      tag,
      properties: { onClick, circular },
      state: () => ({ n: signal(0) }),
      template: () => html`<span>x</span>`,
    });
    document.body.append(document.createElement(tag));

    const inspector = document.createElement(INSPECTOR_TAG) as InspectorElement;
    document.body.append(inspector);
    inspector.open();
    inspector.selectTab('components');

    const selectButton = inspector.querySelector<HTMLButtonElement>(
      '[data-testid="dev.inspector.componentRow"]'
    );
    // Selecting the row and toggling "Show values" re-renders through `componentDetail` ->
    // `renderInspectionValue` for every declared input, including `onClick` and `circular` — if
    // either throws, this click (and the render it triggers) throws too.
    expect(() => selectButton?.click()).not.toThrow();
    const showValuesToggle = inspector.querySelector<HTMLButtonElement>(
      '[data-testid="dev.inspector.showValues"]'
    );
    expect(() => showValuesToggle?.click()).not.toThrow();

    const rows = Array.from(inspector.querySelectorAll('[aria-label="Declared inputs"] li'));
    const onClickRow = rows.find((row) => row.textContent?.includes('onClick'));
    const circularRow = rows.find((row) => row.textContent?.includes('circular'));
    expect(onClickRow).toBeDefined();
    expect(circularRow).toBeDefined();

    // `onClick`'s value cell falls back to `String(v.value)` (a function's source, not blank).
    const onClickValueCell = onClickRow?.querySelector('span:last-child');
    expect(onClickValueCell?.textContent ?? '').not.toBe('');
    expect(onClickValueCell?.textContent ?? '').toContain('=>');

    // `circular`'s value cell falls back to the unserializable sentinel, not blank or a throw.
    const circularValueCell = circularRow?.querySelector('span:last-child');
    expect(circularValueCell?.textContent).toBe('‹unserializable›');
  });
});
