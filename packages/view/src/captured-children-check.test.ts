// SB313: which changes of a light DOM view's children are reported, and which are the view's own.
import { cleanup, freshTag } from '@statebloom/testing';
import { until } from 'lit-html/directives/until.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { capture, type DiagnosticEvent } from './diagnostics.js';
import { defineView, html, nothing, signal, type Renderable } from './index.js';
import { shadowRoot, type ViewShadow } from './shadow.js';

interface Report {
  readonly events: readonly DiagnosticEvent[];
  stop(): void;
}
let reported: Report;
beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  reported = capture();
});
afterEach(() => {
  reported.stop();
  cleanup();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

/** The end of this task, when every mutation observer has run. */
function taskEnd(): Promise<void> {
  const { promise, resolve } = Promise.withResolvers<void>();
  setTimeout(resolve, 0);
  return promise;
}
const codes = async (): Promise<string[]> => {
  await taskEnd();
  return reported.events.map(({ code }) => code);
};

type Template = (content: Renderable) => Renderable;
interface Placed {
  readonly b: HTMLElement;
  readonly el: HTMLElement;
  readonly i: HTMLElement;
}
/** An element around `<b></b><i></i>`, whose template is `template`. */
function place(template: Template, shadow?: ViewShadow): Placed {
  const View = defineView({
    tag: freshTag('captured-view'),
    ...(shadow && { shadow }),
    state: () => ({}),
    template: (_state, { content }) => template(content),
  });
  const el = new View();
  el.innerHTML = '<b></b><i></i>';
  const [b, i] = [...el.children] as [HTMLElement, HTMLElement];
  document.body.append(el);
  return { b, el, i };
}

const wrapped: Template = (content) => html`<div>${content}</div>`;
const bare: Template = (content) => html`${content}`;
const node = (): HTMLElement => document.createElement('u');

describe.each([
  ['a template around the children', wrapped],
  ['a template of the children alone', bare],
  ['the children as the template', (content: Renderable) => content],
] as const)('%s', (_name, template) => {
  const writes: Record<string, (placed: Placed) => void> = {
    'appends a child': ({ el }) => el.append(node()),
    'clears the element': ({ el }) => el.replaceChildren(),
    'inserts before a child': ({ el, i }) => el.insertBefore(node(), i),
    'inserts before what follows a child': ({ b, el }) => el.insertBefore(node(), b.nextSibling),
    'inserts next to a child': ({ i }) => i.before(node()),
    'moves a child to the end': ({ b, el }) => el.append(b),
    'moves a child past the other': ({ b, i }) => i.after(b),
    'prepends a child': ({ el }) => el.prepend(node()),
    'removes a child': ({ b, el }) => el.removeChild(b),
    'removes a child by itself': ({ b }) => b.remove(),
    'replaces a child': ({ b, el }) => el.replaceChild(node(), b),
    'writes text': ({ el }) => {
      el.textContent = 'Text';
    },
  };

  it.each(Object.entries(writes))('reports a host that %s', async (_what, write) => {
    const placed = place(template);
    try {
      write(placed);
    } catch (error) {
      expect((error as Error).name).toBe('NotFoundError');
    }
    expect(await codes()).toEqual(['SB313']);
    expect(reported.events[0]).toMatchObject({ nodeName: placed.el.localName, severity: 'warn' });
    expect(reported.events[0]!.message).toContain('shadow: shadowRoot()');
  });

  it('is quiet about attributes, text inside a child, and the element leaving and coming back', async () => {
    const { b, el } = place(template);
    b.className = 'x';
    b.setAttribute('slot', 'y');
    el.setAttribute('data-x', '');
    b.append('text');
    el.remove();
    await taskEnd();
    document.body.append(el);
    expect(await codes()).toEqual([]);
  });
});

it('reports once for every element of a definition', async () => {
  const { el } = place(wrapped);
  const other = document.createElement(el.localName);
  other.innerHTML = '<b></b>';
  document.body.append(other);
  el.append(node());
  await taskEnd();
  other.append(node());
  el.append(node());
  expect(await codes()).toEqual(['SB313']);
});

it('is quiet about what the view renders, moves and shows late', async () => {
  const mode = signal(0);
  const late = Promise.withResolvers<unknown>();
  const { b, el } = place((content) => {
    if (mode() === 1) return html`<p>Other</p>`;
    if (mode() === 2) return html`<section>${content}</section>`;
    if (mode() === 3) return nothing;
    if (mode() === 4) return html`<i>first</i>${until(late.promise, content)}`;
    return html`${mode()}${content}`;
  });
  for (const next of [1, 2, 3, 0, 4]) {
    mode.set(next);
    await taskEnd();
  }
  expect(b.parentNode).toBe(el);
  late.resolve(html`<p>Late</p>`);
  await taskEnd();
  expect(b.isConnected).toBe(false);
  expect(el.textContent).toBe('firstLate');
  expect(await codes()).toEqual([]);
});

it('is quiet when a view inside the template is defined late and takes the children', async () => {
  const { b, el } = place((content) => html`<late-inner-view>${content}</late-inner-view>`);
  await taskEnd();
  const open = signal(true);
  defineView({
    tag: 'late-inner-view',
    state: () => ({}),
    template: (_state, { content }) => (open() ? html`<section>${content}</section>` : nothing),
  });
  expect(el.querySelector('late-inner-view > section > b')).toBe(b);
  await taskEnd();
  open.set(false);
  await taskEnd();
  open.set(true);
  expect(b.parentElement?.localName).toBe('section');
  expect(await codes()).toEqual([]);
});

it('reports a change made just before a render of the view', async () => {
  const count = signal(0);
  const { b } = place(
    (content) =>
      html`<p>${count()}</p>
        ${content}`
  );
  b.remove();
  count.set(1);
  expect(await codes()).toEqual(['SB313']);
});

it('is quiet about a node added to a view that takes no children', async () => {
  const View = defineView({
    tag: freshTag('no-children-view'),
    state: () => ({}),
    template: () => html`<p></p>`,
  });
  const el = new View();
  document.body.append(el);
  el.append(node());
  expect(await codes()).toEqual([]);
});

it('is quiet with the option it names', async () => {
  const { b, el } = place(wrapped, shadowRoot());
  el.append(node());
  el.removeChild(b);
  expect(await codes()).toEqual([]);
});
