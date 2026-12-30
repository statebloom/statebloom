// A signal/prop read at the top level of `defineView` `state()` warns in development.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, freshTag, mountElement } from '@statebloom/testing';
import { html } from 'lit-html';
import { capture } from './diagnostics.js';
import { defineView } from './define-view.js';
import { computed, effect, signal, untrack } from './signals.js';
import { resetTopLevelReadState } from './top-level-signal-read-check.js';

let cap: ReturnType<typeof capture>;
beforeEach(() => {
  resetTopLevelReadState();
  cap = capture();
});
afterEach(() => {
  cap.stop();
  cleanup();
});

const codes = (): string[] => cap.events.map((event) => event.code);

function mount(state: (props: { value(): number }) => unknown): string {
  const tag = freshTag('sr');
  defineView({
    tag,
    props: { value: 1 },
    state: state as never,
    template: () => html`<p></p>`,
  } as never);
  mountElement(document.createElement(tag));
  return tag;
}

describe('signal read at the top level of state()', () => {
  it('a prop read warns with SB203 naming the tag', () => {
    const tag = mount((props) => ({ captured: props.value() }));
    expect(codes()).toEqual(['SB203']);
    expect(cap.events[0]?.message).toContain(`<${tag}>`);
  });

  it('a named signal read names the node, once per site', () => {
    const named = signal(1, { name: 'count' });
    const tag = freshTag('sr');
    let runs = 0;
    defineView({
      tag,
      props: {},
      state: () => {
        for (let i = 0; i < 3; i++) named(); // one site, three reads
        runs++;
        return {};
      },
      template: () => html`<p></p>`,
    } as never);
    mountElement(document.createElement(tag));
    mountElement(document.createElement(tag));
    expect(runs).toBe(2);
    expect(cap.events).toHaveLength(1);
    expect(cap.events[0]?.nodeName).toBe('count');
    expect(cap.events[0]?.message).toContain('"count"');
  });

  it('reads in computed, effect, untrack, peek and returned closures are silent', () => {
    const outside = signal(1);
    mount((props) => {
      const doubled = computed(() => props.value() * 2);
      effect(() => {
        props.value();
        outside();
      });
      untrack(() => props.value());
      untrack(() => outside());
      outside.peek();
      doubled();
      return { read: () => props.value() };
    });
    // `doubled()` is a top-level read of a computed, the one warning here.
    expect(cap.events).toHaveLength(1);
    expect(cap.events[0]?.message).toContain('A signal or prop');
  });

  it('a read in template() and after state() returned is silent', () => {
    const tag = freshTag('sr');
    const outside = signal(1);
    defineView({
      tag,
      props: { value: 1 },
      state: () => ({ read: () => outside() }),
      template: ({ read }: { read(): number }) => html`<p>${read()}</p>`,
    } as never);
    mountElement(document.createElement(tag));
    outside.set(2);
    expect(cap.events).toHaveLength(0);
  });
});
