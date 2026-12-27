// `shadow: shadowRoot()`: a `defineView` element with a shadow root. A form sees such a field in
// packages/ui/src/form-control.conformance.test.ts, where the one of the docs is a row. A page with a
// strict policy, server markup and the engines' accessibility trees are in `shadow.browser.test.ts`,
// hosts that change the children in examples/framework-interop-conformance (`live-children.test.ts`).
import { cleanup, freshTag, renderSnapshot } from '@statebloom/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import {
  applyDefineViewHotUpdate,
  installDefineViewHotReload,
  uninstallDefineViewHotReload,
} from './define-view-hmr.js';
import {
  getInspectableComponents,
  installDefineViewProfiler,
} from './define-view-instrumentation.js';
import { capture } from './diagnostics.js';
import { formValue } from './forms/index.js';
import { defineView, effect, eventType, html, nothing, signal } from './index.js';
import { getRenderStats, resetRenderStats } from './render-profiler.js';
import { shadowRoot } from './shadow.js';

afterEach(() => {
  cleanup();
  uninstallDefineViewHotReload();
  vi.restoreAllMocks();
  document.adoptedStyleSheets = [];
  document.body.replaceChildren();
});

/** `markup` as the children of a new `<tag>` in the page. */
function place(View: new () => HTMLElement, markup = ''): HTMLElement {
  const el = new View();
  el.innerHTML = markup;
  document.body.append(el);
  return el;
}
const inside = <E extends HTMLElement = HTMLElement>(el: HTMLElement, selector: string): E =>
  el.shadowRoot!.querySelector<E>(selector)!;
/** What the slots of `el` show, by the name of the slot. */
const shown = (el: HTMLElement): Record<string, string[]> =>
  Object.fromEntries(
    [...el.shadowRoot!.querySelectorAll('slot')].map((slot) => [
      slot.name,
      slot.assignedElements().map(({ id }) => id),
    ])
  );
const color = (el: Element): string => getComputedStyle(el).color;

describe('children', () => {
  const definePanel = () =>
    defineView({
      tag: freshTag('live-panel'),
      shadow: shadowRoot(),
      state: () => ({}),
      template: (_state, { content }) =>
        html`<header><slot name="title">No title</slot></header>
          <main>${content}</main>`,
    });

  it('stay in place, and show in their slot when they are added, moved, renamed and removed', () => {
    const el = place(definePanel(), '<h2 id="t" slot="title"></h2><p id="a"></p><p id="b"></p>');
    const [title, a, b] = el.children as unknown as HTMLElement[];
    expect([...el.children]).toEqual([title, a, b]);
    expect(shown(el)).toEqual({ '': ['a', 'b'], title: ['t'] });

    const added = Object.assign(document.createElement('p'), { id: 'c' });
    el.insertBefore(added, a!);
    expect(shown(el)['']).toEqual(['c', 'a', 'b']);
    el.append(a!);
    expect(shown(el)['']).toEqual(['c', 'b', 'a']);
    b!.slot = 'title';
    el.removeChild(title!);
    expect(shown(el)).toEqual({ '': ['c', 'a'], title: ['b'] });
    el.replaceChildren();
    expect(shown(el)).toEqual({ '': [], title: [] });
  });

  it('keep the focus and the state of a control while the element is upgraded', () => {
    const tag = freshTag('late-panel');
    document.body.innerHTML = `<${tag}><input></${tag}>`;
    const input = document.querySelector('input')!;
    input.focus();
    const blurred = vi.fn();
    input.addEventListener('blur', blurred);
    defineView({
      tag,
      shadow: shadowRoot(),
      state: () => ({}),
      template: () => html`<slot></slot>`,
    });
    expect(input.parentElement?.localName).toBe(tag);
    expect(document.activeElement).toBe(input);
    expect(blurred).not.toHaveBeenCalled();
  });

  it('come back when the template shows its slot again', () => {
    const open = signal(true);
    const View = defineView({
      tag: freshTag('live-details'),
      shadow: shadowRoot(),
      state: () => ({}),
      template: (_state, { content }) => (open() ? html`<div>${content}</div>` : nothing),
    });
    const el = place(View, '<p id="a"></p>');
    open.set(false);
    expect(el.shadowRoot!.querySelector('slot')).toBeNull();
    open.set(true);
    expect(shown(el)).toEqual({ '': ['a'] });
  });

  it('show in a snapshot where the template puts them', () => {
    const el = place(definePanel(), '<p>Body</p>');
    expect(renderSnapshot(el).text().split('\n').slice(1)).toEqual([
      '  <header>',
      '    "No title"',
      '  <main>',
      '    <p>',
      '      "Body"',
    ]);
  });
});

describe('rendering', () => {
  it('batches handlers, passes declared events out and keeps its state over a move', () => {
    const runs = vi.fn();
    const View = defineView({
      tag: freshTag('shadow-counter'),
      events: { count: eventType<number>() },
      shadow: shadowRoot(),
      state: (_inputs, host) => {
        const a = signal(0);
        const b = signal(0);
        const add = (): void => {
          a.set(a() + 1);
          b.set(b() + 1);
          host.emit('count', a());
        };
        return { a, add, b };
      },
      template: ({ a, add, b }) => {
        runs();
        return html`<button @click=${add}>${a()} ${b()}</button>`;
      },
    });
    const el = place(View);
    const heard = vi.fn();
    document.body.addEventListener('count', heard, { once: true });
    inside(el, 'button').click();
    expect(runs).toHaveBeenCalledTimes(2);
    expect(heard.mock.calls[0]![0]).toMatchObject({ detail: 1, target: el });
    const section = document.createElement('section');
    document.body.append(section);
    section.append(el);
    expect(inside(el, 'button').textContent).toBe('1 1');
    expect(el.shadowRoot!.querySelectorAll('button')).toHaveLength(1);
  });

  it('is seen by the profiler and the inspector', () => {
    installDefineViewProfiler();
    try {
      const count = signal(0);
      const View = defineView({
        tag: freshTag('profiled-shadow'),
        shadow: shadowRoot(),
        state: () => ({ count }),
        template: (state) => html`<p>${state.count()}</p>`,
      });
      const { localName } = place(View);
      count.set(1);
      expect(getRenderStats().find(({ name }) => name === localName)?.count).toBe(2);
      expect(getInspectableComponents().map(({ name }) => name)).toContain(localName);
    } finally {
      installDefineViewProfiler(false);
      resetRenderStats();
    }
  });

  it('refuses a script binding there too (SB209)', () => {
    const errors: string[] = [];
    const listen = (event: ErrorEvent): void => {
      event.preventDefault();
      errors.push(event.message);
    };
    addEventListener('error', listen);
    const View = defineView({
      tag: freshTag('shadow-link'),
      shadow: shadowRoot(),
      state: () => ({}),
      template: () => html`<a href=${'javascript:alert(1)'}>x</a>`,
    });
    place(View);
    removeEventListener('error', listen);
    expect(errors.join()).toContain('[SB209]');
  });

  it('renders again with new styles after a hot update, and reloads when the root would change', () => {
    installDefineViewHotReload();
    const tag = freshTag('hot-shadow');
    const options = (styles: string, delegatesFocus = false) => ({
      tag,
      shadow: shadowRoot({ delegatesFocus, styles }),
      state: () => ({ count: signal(0) }),
      template: ({ count }: { count: () => number }) => html`<p>${styles} ${count()}</p>`,
    });
    const el = place(defineView(options('p { color: rgb(1, 2, 3) }')), '<b id="a"></b>');
    expect(color(inside(el, 'p'))).toBe('rgb(1, 2, 3)');
    const next = options('p { color: rgb(4, 5, 6) }');
    expect(applyDefineViewHotUpdate(tag, next).kind).toBe('swapped');
    expect(color(inside(el, 'p'))).toBe('rgb(4, 5, 6)');
    expect(inside(el, 'p').textContent).toContain('rgb(4, 5, 6)');
    expect(el.children).toHaveLength(1);

    expect(applyDefineViewHotUpdate(tag, options('', true)).kind).toBe('reload');
    const { shadow: _, ...light } = next;
    expect(applyDefineViewHotUpdate(tag, light).kind).toBe('reload');
  });
});

describe('styles', () => {
  it('stay inside, take the tokens of the page, and match the states of the element', () => {
    const page = new CSSStyleSheet();
    page.replaceSync(':root { --ink: rgb(1, 2, 3) } p { color: rgb(9, 9, 9) }');
    document.adoptedStyleSheets = [page];
    let host!: { cssStates: { set(name: 'open', on: boolean): void } };
    const View = defineView({
      tag: freshTag('styled-view'),
      cssStates: { open: false },
      shadow: shadowRoot({
        styles: 'p { color: var(--ink) } :host(:state(open)) p { color: rgb(4, 5, 6) }',
      }),
      state: (_inputs, own) => {
        host = own;
        return {};
      },
      template: () => html`<p part="text">Text</p>`,
    });
    const el = place(View);
    const text = inside(el, 'p');
    expect(color(text)).toBe('rgb(1, 2, 3)');
    host.cssStates.set('open', true);
    expect(color(text)).toBe('rgb(4, 5, 6)');
    page.insertRule(`${el.localName}:state(open)::part(text) { color: rgb(7, 8, 9) }`);
    expect(color(text)).toBe('rgb(7, 8, 9)');
    const outside = document.createElement('p');
    document.body.append(outside);
    expect(color(outside)).toBe('rgb(9, 9, 9)');
  });

  it('share one sheet per text, in the order given', () => {
    const shared = '.x { color: rgb(1, 1, 1) }';
    const own = new CSSStyleSheet();
    own.replaceSync('.x { color: rgb(2, 2, 2) }');
    const [first, second] = [[shared, own], shared].map((styles) => {
      const View = defineView({
        tag: freshTag('sheet-view'),
        shadow: shadowRoot({ styles }),
        state: () => ({}),
        template: () => html`<p class="x"></p>`,
      });
      return place(View);
    }) as [HTMLElement, HTMLElement];
    const [text, sheet] = first.shadowRoot!.adoptedStyleSheets;
    expect(text).toBe(second.shadowRoot!.adoptedStyleSheets[0]);
    expect(sheet).toBe(own);
    expect([first, second].map((el) => color(inside(el, 'p')))).toEqual([
      'rgb(2, 2, 2)',
      'rgb(1, 1, 1)',
    ]);
  });
});

describe('focus', () => {
  it('reaches a control with focus() on the element when it is delegated', () => {
    const define = (delegatesFocus: boolean) =>
      defineView({
        tag: freshTag('focus-view'),
        shadow: shadowRoot({ delegatesFocus }),
        state: () => ({}),
        template: () => html`<button>Go</button>`,
      });
    const plain = place(define(false));
    plain.focus();
    expect(document.activeElement).toBe(document.body);
    const el = place(define(true));
    el.focus();
    expect(document.activeElement).toBe(el);
    expect(el.shadowRoot!.activeElement).toBe(inside(el, 'button'));
  });
});

describe('a field', () => {
  const defineField = (label = '') =>
    defineView({
      tag: freshTag('shadow-field'),
      formAssociated: formValue({ default: '' }),
      props: { label },
      shadow: shadowRoot(),
      state: (_inputs, { field }) => {
        field.validate(() =>
          field.value() === 'bad' ? { flags: { customError: true }, message: 'Bad.' } : null
        );
        return field;
      },
      template: (field, inputs) =>
        html`<input
            id="control"
            aria-label=${inputs.label() || field.label()?.text || nothing}
            .value=${field.value()}
            @input=${(event: InputEvent) =>
              field.input((event.target as HTMLInputElement).value, event)}
            @change=${() => field.change()}
          />
          <button type="button" @click=${() => field.choose('')}>Clear</button><slot></slot>`,
    });

  it('reports one input and one change, and leaves those of a child in a slot alone', async () => {
    const el = place(defineField('Code'), '<input id="child">') as HTMLElement & { value: string };
    const heard: string[] = [];
    for (const type of ['input', 'change']) {
      document.body.addEventListener(type, (event) => {
        heard.push(`${type} ${(event.target as HTMLElement).localName}`);
      });
    }
    await userEvent.type(inside(el, 'input'), 'a');
    await userEvent.tab();
    expect(el.value).toBe('a');
    expect(heard.splice(0)).toEqual([`input ${el.localName}`, `change ${el.localName}`]);
    await userEvent.type(document.getElementById('child')!, 'b');
    expect(heard).toEqual(['input input']);
    expect(el.value).toBe('a');
  });

  it('takes a key press on a button inside as that, and not as a click on its label', async () => {
    const el = place(defineField('Code')) as HTMLElement & { value: string };
    el.value = 'abc';
    inside(el, 'button').focus();
    await userEvent.keyboard('{Enter}');
    expect(el.value).toBe('');
    expect(el.shadowRoot!.activeElement).toBe(inside(el, 'button'));
    el.blur();
    expect(document.activeElement).toBe(document.body);
  });

  it('gives the text of an outside label and no id, which could not be used inside', () => {
    const View = defineField();
    const el = new View();
    el.id = 'named';
    const label = document.createElement('label');
    label.id = 'label';
    label.htmlFor = 'named';
    label.textContent = 'Coupon';
    document.body.append(label, el);
    expect(inside(el, 'input').getAttribute('aria-label')).toBe('Coupon');
    let ids: string | undefined = 'unset';
    const stop = effect(() => {
      ids = (el as unknown as { field: { label(): { ids?: string } } }).field.label().ids;
    });
    stop();
    expect(ids).toBeUndefined();
  });

  it('is reported when its control has no name (SB405), also in a slot and when shown later', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { events: reported, stop } = capture();
    try {
      const Unnamed = defineField();
      const Fallback = defineView({
        tag: freshTag('fallback-field'),
        formAssociated: formValue({ default: '' }),
        shadow: shadowRoot(),
        state: () => ({ open: signal(false) }),
        template: ({ open }) =>
          html`<div ?hidden=${!open()}>
              <slot><input /></slot>
            </div>
            <button aria-label="Open" @click=${() => open.set(true)}></button>`,
      });
      place(defineField('Code'));
      const unnamed = place(Unnamed);
      const late = place(Fallback);
      await vi.waitFor(() => expect(reported).toHaveLength(1));
      expect(reported[0]).toMatchObject({ code: 'SB405', nodeName: unnamed.localName });
      inside(late, 'button').click();
      await vi.waitFor(() => expect(reported).toHaveLength(2));
      expect(reported[1]).toMatchObject({ code: 'SB405', nodeName: late.localName });
    } finally {
      stop();
    }
  });
});

it('is a value, not a flag', () => {
  const neverRun = (): void => {
    // @ts-expect-error -- the option takes what shadowRoot() returns.
    defineView({ shadow: true, state: () => ({}), template: () => html`` });
  };
  void neverRun;
  expect(shadowRoot().delegatesFocus).toBe(false);
});
