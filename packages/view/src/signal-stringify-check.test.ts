// A signal converted to a string throws a named error in development builds. The throw
// fires on exactly the positions lit-html converts with `String()` (text child, attribute) and never
// on property, event or boolean bindings.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, freshTag, mountElement } from '@statebloom/testing';
import { html } from 'lit-html';
import { computed, getNodeName, readonly, signal } from './signals.js';
import { defineView } from './define-view.js';
import { render } from './render.js';
import { signalStringifiedMessage } from './signal-stringify-check.js';
import { surfaceReactionErrors } from './reaction-errors.test.support.js';

const ANCHOR = 'https://docs.statebloom.dev/diagnostics/#bare-signal-read';

afterEach(() => {
  cleanup();
  document.body.replaceChildren();
  vi.unstubAllEnvs();
  vi.resetModules();
});

function thrownBy(fn: () => unknown): Error {
  try {
    fn();
  } catch (error) {
    return error as Error;
  }
  throw new Error('expected the callback to throw');
}

describe('signal converted to a string throws in development', () => {
  it('text position throws SignalStringifiedError naming the fix and the anchor', () => {
    const count = signal(0);
    const error = thrownBy(() => render(html`<p>${count}</p>`, document.createElement('div')));
    expect(error.name).toBe('SignalStringifiedError');
    expect(error.message).toContain('${count()}');
    expect(error.message).toContain(ANCHOR);
  });

  it('attribute position throws, whole-value and partial', () => {
    const count = signal(0);
    const asString = count as unknown as string;
    expect(() => render(html`<p class=${asString}></p>`, document.createElement('div'))).toThrow(
      /was converted to a string/
    );
    expect(() =>
      render(html`<p class="a ${asString}"></p>`, document.createElement('div'))
    ).toThrow(/was converted to a string/);
  });

  it('property position does not throw and hands over the signal itself', () => {
    const count = signal(0);
    const container = document.createElement('div');
    expect(() => render(html`<p .foo=${count}></p>`, container)).not.toThrow();
    // Test-only: the property was set by the `.foo=` binding above, so the element is read as such.
    const target = container.querySelector('p') as unknown as Record<string, unknown>;
    expect(target.foo).toBe(count);
  });

  it('event position does not throw', () => {
    const count = signal(0);
    const handler = count as unknown as () => void;
    expect(() =>
      render(html`<button @click=${handler}></button>`, document.createElement('div'))
    ).not.toThrow();
  });

  it('boolean position does not throw', () => {
    const count = signal(0);
    const flag = count as unknown as boolean;
    expect(() =>
      render(html`<p ?hidden=${flag}></p>`, document.createElement('div'))
    ).not.toThrow();
  });

  it('a called signal renders its value', () => {
    const count = signal(7);
    const container = document.createElement('div');
    render(html`<p>${count()}</p>`, container);
    expect(container.textContent).toBe('7');
  });

  it('computed and readonly accessors throw in text position', () => {
    const derived = computed(() => 1);
    const view = readonly(signal(1));
    expect(() => render(html`<p>${derived}</p>`, document.createElement('div'))).toThrow(
      /was converted to a string/
    );
    expect(() => render(html`<p>${view}</p>`, document.createElement('div'))).toThrow(
      /was converted to a string/
    );
  });

  it('names the debug name, including through readonly(), and leaves getNodeName(readonly) undefined', () => {
    const sig = signal(0, { name: 'taskCount' });
    expect(thrownBy(() => String(sig)).message).toContain('"taskCount"');
    const view = readonly(sig);
    expect(thrownBy(() => String(view)).message).toContain('"taskCount"');
    expect(getNodeName(view)).toBeUndefined();
  });

  it('an unnamed signal gets the generic message', () => {
    const message = thrownBy(() => String(signal(0))).message;
    expect(message).toBe(`[SB201] ${signalStringifiedMessage(undefined)}`);
    expect(message.startsWith('[SB201] A StateBloom signal')).toBe(true);
  });

  it('a template literal and String() outside any template throw', () => {
    const count = signal(0);
    expect(() => `${count as unknown as string}`).toThrow(/was converted to a string/);
    expect(() => String(count)).toThrow(/was converted to a string/);
  });

  it('toString is not enumerable', () => {
    expect(Object.keys(signal(0))).not.toContain('toString');
  });

  it('a later render into the same container recovers after a throwing render', () => {
    const count = signal(3);
    const container = document.createElement('div');
    expect(() => render(html`<p>${count}</p>`, container)).toThrow();
    render(html`<p>${count()}</p>`, container);
    expect(container.querySelector('p')?.textContent).toBe('3');
  });

  it('a defineView template interpolating a bare declared input throws on mount', () => {
    const tag = freshTag('sb-test-view');
    defineView({
      tag,
      props: { label: 'Hello' },
      state: () => ({}),
      template: (_state, { label }) => html`<span>${label}</span>`,
    });
    expect(() => surfaceReactionErrors(() => mountElement(document.createElement(tag)))).toThrow(
      /was converted to a string/
    );
  });

  it('a defineView mount with a bare state signal throws SignalStringifiedError', () => {
    const tag = freshTag('sb-test-view');
    defineView({
      tag,
      state: () => ({ count: signal(0) }),
      template: (state) => html`${state.count}`,
    });
    const error = thrownBy(() =>
      surfaceReactionErrors(() => mountElement(document.createElement(tag)))
    );
    expect(error.name).toBe('SignalStringifiedError');
  });
});
