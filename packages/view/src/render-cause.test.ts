// What `getRenderStats()` says caused the last render of an element, in a development build.
import { afterEach, beforeEach, expect, it, onTestFinished } from 'vitest';
import { freshTag } from '@statebloom/testing';
import { userEvent } from 'vitest/browser';
import { consume, ContextProvider, createContext } from './context.js';
import {
  installRuntimeProfiler,
  installDefineViewProfiler,
} from './define-view-instrumentation.js';
import { batch, computed, defineView, html, signal, type DefineViewOptions } from './index.js';
import { MountHost } from './reactive-controller.js';
import {
  getRenderStats,
  installMountHostProfiler,
  resetRenderStats,
  type RenderStat,
} from './render-profiler.js';
import { creationSite } from './signal-graph-inspect.js';
import { guard } from 'lit-html/directives/guard.js';

beforeEach(() => {
  installRuntimeProfiler();
  resetRenderStats();
});
afterEach(() => {
  installMountHostProfiler(false);
  installDefineViewProfiler(false);
  document.body.replaceChildren();
});

function show<S>(options: Omit<DefineViewOptions<S>, 'tag'>): HTMLElement {
  const tag = freshTag();
  const View = defineView({ tag, ...options });
  const el = new View();
  document.body.append(el);
  return el;
}
const statOf = (name: string): RenderStat | undefined =>
  getRenderStats().find((stat) => stat.name === name);
const causesOf = (el: Element) => statOf(el.localName)?.lastCauses;

it('names the signal that a click wrote, for each element that rendered', async () => {
  const count = signal(0, { name: 'count' });
  const other = signal(0, { name: 'other' });
  const label = computed(() => `${count()} items`);
  const button = show({
    state: () => ({}),
    template: () => html`<button @click=${() => count.set(count() + 1)}>${count()}</button>`,
  });
  const text = show({ state: () => ({}), template: () => html`${other()} ${label()}` });
  const still = show({ state: () => ({}), template: () => html`${other()}` });
  expect([button, text, still].map(causesOf)).toEqual(Array(3).fill([{ kind: 'connect' }]));

  await userEvent.click(button.querySelector('button')!);
  expect([button, text].map(causesOf)).toEqual(Array(2).fill([{ kind: 'signal', name: 'count' }]));
  expect(statOf(still.localName)).toMatchObject({ count: 1, lastCauses: [{ kind: 'connect' }] });
});

it('names every signal of a batch that the element reads, and none that an earlier write changed', () => {
  const a = signal(1, { name: 'a' });
  const b = signal(1, { name: 'b' });
  const unread = signal(1, { name: 'unread' });
  const positive = computed(() => a() > 0);
  const el = show({ state: () => ({}), template: () => html`${positive()} ${b()}` });
  a.set(2); // `positive` stays true, so nothing renders
  b.set(2);
  expect(causesOf(el)).toEqual([{ kind: 'signal', name: 'b' }]);
  batch(() => {
    a.set(-1);
    unread.set(2);
    b.set(3);
  });
  expect(causesOf(el)).toEqual([
    { kind: 'signal', name: 'a' },
    { kind: 'signal', name: 'b' },
  ]);
});

it('says where an unnamed signal was created', () => {
  const count = signal(0);
  const el = show({ state: () => ({}), template: () => html`${count()}` });
  count.set(1);
  expect(causesOf(el)).toEqual([
    { createdAt: expect.stringMatching(/\/render-cause\.test\.ts:\d+$/), kind: 'signal' },
  ]);
});

it('says when a prop, a context or requestUpdate() caused the render', () => {
  const Theme = createContext<string>(Symbol('theme'));
  const theme = signal('light', { name: 'source' });
  const parent = document.createElement('div');
  document.body.append(parent);
  const provided = new MountHost(() => {}, undefined, { name: 'provider' });
  new ContextProvider(provided, () => parent, Theme, theme);
  provided.connect();
  onTestFinished(() => provided.disconnect());

  const View = defineView({
    tag: freshTag(),
    props: { size: 1 },
    properties: { items: [] as string[] },
    state: (_inputs, host) => ({ theme: consume(host, () => host, Theme) }),
    template: ({ theme }, { items, size }) => html`${theme()} ${size()} ${items().length}`,
  });
  const el = new View();
  parent.append(el);
  el.size = 2;
  expect(causesOf(el)).toEqual([{ kind: 'input', name: 'size' }]);
  el.items = ['a'];
  expect(causesOf(el)).toEqual([{ kind: 'input', name: 'items' }]);
  theme.set('dark');
  expect(causesOf(el)).toEqual([{ kind: 'context', name: 'theme' }]);
  (el as unknown as { requestUpdate(): void }).requestUpdate();
  expect(causesOf(el)).toEqual([{ kind: 'request' }]);
  parent.append(el);
  expect(causesOf(el)).toContainEqual({ kind: 'connect' });

  expect(statOf('provider')?.lastCauses).toEqual([{ kind: 'connect' }]);
  provided.requestUpdate();
  expect(statOf('provider')?.lastCauses).toEqual([{ kind: 'request' }]);
});

it('collects the causes of the runs that one deferred commit shows, and those of its own reads', () => {
  const flushes: Array<() => void> = [];
  const a = signal(1, { name: 'a' });
  const b = signal(1, { name: 'b' });
  const inCommit = signal(1, { name: 'inCommit' });
  const el = show({
    schedule: (flush) => flushes.push(flush),
    state: () => ({}),
    template: () => html`${a()} ${b()} ${guard([a()], () => inCommit())}`,
  });
  flushes.shift()!();
  a.set(2);
  b.set(2);
  flushes.shift()!();
  expect(causesOf(el)).toEqual([
    { kind: 'signal', name: 'a' },
    { kind: 'signal', name: 'b' },
  ]);
  inCommit.set(2);
  flushes.shift()!();
  expect(causesOf(el)).toEqual([{ kind: 'signal', name: 'inCommit' }]);
});

it.each([
  [
    'Chromium',
    `Error: created
    at register (http://localhost:5173/node_modules/.vite/deps/view.js?v=1:10:5)
    at signal (http://localhost:5173/node_modules/.vite/deps/chunk.js?v=1:20:5)
    at fromObject (http://localhost:5173/node_modules/.vite/deps/view.js?v=1:30:5)
    at createCart (http://localhost:5173/src/cart.ts?t=5:12:9)`,
  ],
  [
    'Firefox and Safari',
    `register@http://localhost:5173/node_modules/.vite/deps/view.js?v=1:10:5
signal@http://localhost:5173/node_modules/.vite/deps/chunk.js?v=1:20:5
createCart@http://localhost:5173/src/cart.ts?t=5:12:9
@http://localhost:5173/src/main.ts:3:1`,
  ],
])('reads the place of the creation from a stack of %s', (_engine, stack) => {
  expect(creationSite(stack)).toBe('/src/cart.ts:12');
});
