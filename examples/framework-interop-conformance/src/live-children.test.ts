// The children a host renders inside a `defineView` element, and then adds, moves and removes, in every
// host and engine. With `shadow: shadowRoot()` they stay the host's and show live. Without it the element
// has moved them into its template: the case shows that development says so (SB313).
import '@angular/compiler';
import { defineView, html } from '@statebloom/view';
import { shadowRoot } from '@statebloom/view/shadow';
import { act, createElement, type ReactElement } from 'react';
import { hydrateRoot, type Root } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ComponentHandle, HostNode } from './components/types.js';
import { createAdapters } from './spec/adapters.js';
import type { HostAdapter } from './spec/types.js';

Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);

const SHADOW_TAG = 'live-panel';
defineView({
  tag: SHADOW_TAG,
  shadow: shadowRoot({ styles: 'header { font-weight: bold }' }),
  state: () => ({}),
  template: (_state, { content }) =>
    html`<header><slot name="title"></slot></header>
      <div>${content}</div>`,
});

const CHILDREN: readonly HostNode[] = [
  { attributes: { slot: 'title' }, tag: 'h2', text: 'Title' },
  { each: { attributes: { 'data-item': '{item}' }, tag: 'p', text: 'Item {item}' } },
];
const inputs = (items: readonly string[]) => ({ attributes: {}, items, properties: {} });

let messages: string[];
beforeEach(() => {
  messages = [];
  for (const method of ['warn', 'error'] as const) {
    vi.spyOn(console, method).mockImplementation((...args) => void messages.push(args.join(' ')));
  }
});
afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

async function mount(
  adapter: HostAdapter,
  tag: string
): Promise<{ element: HTMLElement; handle: ComponentHandle }> {
  const container = document.createElement('div');
  document.body.append(container);
  const handle = await adapter.mountComponent(container, {
    children: CHILDREN,
    events: [],
    initial: inputs(['a', 'b']),
    onEvent: () => {},
    tag,
  });
  return { element: handle.element()!, handle };
}

/** The items the slot without a name shows, in order. */
const items = (element: HTMLElement): Array<HTMLElement> =>
  element
    .shadowRoot!.querySelector<HTMLSlotElement>('slot:not([name])')!
    .assignedElements() as HTMLElement[];
const names = (element: HTMLElement): string[] =>
  items(element).map((item) => item.dataset['item']!);

describe.each(createAdapters().map((adapter) => [adapter.name, adapter] as const))(
  '%s',
  (name, adapter) => {
    it('adds, moves and removes the children of a view with a shadow root', async () => {
      const { element, handle } = await mount(adapter, SHADOW_TAG);
      const [a, b] = items(element);
      expect(names(element)).toEqual(['a', 'b']);
      expect(
        element.shadowRoot!.querySelector<HTMLSlotElement>('slot[name="title"]')!.assignedElements()
      ).toEqual([element.querySelector('h2')]);

      await handle.update(inputs(['a', 'b', 'd']));
      expect(names(element)).toEqual(['a', 'b', 'd']);
      // The plain DOM host is written to append and remove only.
      if (name !== 'plain-dom') {
        await handle.update(inputs(['d', 'c', 'b', 'a']));
        expect(names(element)).toEqual(['d', 'c', 'b', 'a']);
        await handle.update(inputs(['a', 'c', 'b', 'd']));
        expect(names(element)).toEqual(['a', 'c', 'b', 'd']);
      }
      expect(items(element).filter((item) => item === a || item === b)).toEqual([a, b]);
      await handle.update(inputs(['b']));
      expect(items(element)).toEqual([b]);
      await handle.update(inputs([]));
      expect(items(element)).toEqual([]);
      await handle.update(inputs(['e']));
      expect(names(element)).toEqual(['e']);

      await handle.unmount();
      expect(element.isConnected).toBe(false);
      expect(messages).toEqual([]);
    });

    it.each([
      ['adds', ['a', 'b', 'c']],
      ['removes', ['b']],
    ])('is told that a view without one lost the child it %s (SB313)', async (what, next) => {
      const tag = `light-panel-${name}-${what}`;
      defineView({
        tag: tag as `${string}-${string}`,
        state: () => ({}),
        template: (_state, { content }) => html`<div>${content}</div>`,
      });
      const { handle } = await mount(adapter, tag);
      // Angular renders the children of an `@for` after it has connected the element.
      if (name !== 'angular') expect(messages).toEqual([]);
      // Some hosts throw here: the node they name is not where they put it.
      await handle.update(inputs(next)).catch(() => {});
      await vi.waitFor(() =>
        expect(messages.filter((message) => message.includes('[SB313]'))).toHaveLength(1)
      );
      expect(messages.find((message) => message.includes('[SB313]'))).toContain(
        'shadow: shadowRoot()'
      );
    });
  }
);

it('lets React hydrate children the server sent, after the element was upgraded', async () => {
  const app = (list: readonly string[]): ReactElement =>
    createElement(
      SHADOW_TAG,
      null,
      list.map((item) => createElement('p', { 'data-item': item, key: item }, item))
    );
  const container = document.createElement('div');
  container.innerHTML = renderToString(app(['a', 'b']));
  document.body.append(container);
  const element = container.firstElementChild as HTMLElement;
  const [a, b] = items(element);
  let root!: Root;
  await act(async () => {
    root = hydrateRoot(container, app(['a', 'b']));
  });
  expect(items(element)).toEqual([a, b]);
  await act(async () => root.render(app(['b', 'c'])));
  expect(container.firstElementChild).toBe(element);
  expect(names(element)).toEqual(['b', 'c']);
  expect(items(element)[0]).toBe(b);
  await act(async () => root.unmount());
  expect(messages).toEqual([]);
});
