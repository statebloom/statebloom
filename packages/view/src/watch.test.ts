// `watch()` writes one binding when its signal changes, without a run of the template it is in. That a value it
// writes is checked at every place that can run script is in `script-sinks.browser.test.ts`.
import { freshTag } from '@statebloom/testing';
import { guard } from 'lit-html/directives/guard.js';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import {
  applyDefineViewHmrUpdate,
  installDefineViewHmr,
  uninstallDefineViewHmr,
} from './define-view-hmr.js';
import { FormAssociatedElement, type FormSchemaResult } from './forms/form-associated-element.js';
import {
  batch,
  computed,
  createRef,
  defineView,
  effect,
  html,
  keyedRepeat,
  nothing,
  onRenderError,
  ref,
  render,
  signal,
  type Renderable,
  type Signal,
  watch,
} from './index.js';
import { inspectNode } from './signals.js';
import { createVirtualList } from './virtual-list.js';

const JS = 'javascript:alert(1)';
const readers = (source: object): number => inspectNode(source)!.dependents.length;

/** A view of `template`, in the document, and how often `template` ran. */
function show(
  template: () => Renderable,
  options: { fallback?: () => Renderable; schedule?: (flush: () => void) => void } = {}
) {
  const runs = vi.fn(template);
  const View = defineView({
    tag: freshTag('sb-watch-view'),
    ...options,
    state: () => ({}),
    template: () => runs(),
  });
  const el = new View();
  document.body.append(el);
  onTestFinished(() => el.remove());
  return { el, runs };
}

describe('watch()', () => {
  it('writes its place in every position and runs the template once', () => {
    const text = signal('a');
    const on = signal(false);
    const clicked = vi.fn();
    const handler = signal<() => void>(() => clicked('first'));
    const { el, runs } = show(
      () =>
        html`<button
          class=${watch(text)}
          title="x ${watch(text)} y"
          ?hidden=${watch(on)}
          .value=${watch(text)}
          @click=${watch(handler)}
        >
          ${watch(text)}
        </button>`
    );
    const button = el.querySelector('button')!;
    batch(() => {
      text.set('b');
      on.set(true);
      handler.set(() => clicked('second'));
    });
    button.click();
    expect([button.className, button.title, button.hidden, button.value]).toEqual([
      'b',
      'x b y',
      true,
      'b',
    ]);
    expect(button.textContent.trim()).toBe('b');
    expect(clicked.mock.calls).toEqual([['second']]);
    expect(runs).toHaveBeenCalledOnce();
  });

  it('renders a template it is given, with batched handlers, and removes it for nothing', () => {
    const [a, b] = [signal(0), signal(0)];
    const seen: string[] = [];
    onTestFinished(effect(() => void seen.push(`${a()}${b()}`)));
    const both = (): void => {
      a.set(1);
      b.set(1);
    };
    const content = signal<Renderable>('none');
    const { el } = show(() => html`<p>${watch(content)}</p>`);
    content.set(html`<b @click=${both}>x</b>`);
    el.querySelector('b')!.click();
    expect(seen).toEqual(['00', '11']);
    content.set(nothing);
    expect(el.querySelector('p')!.textContent).toBe('');
  });

  it('evaluates no item template of a list for a change of one row', () => {
    const rows = [1, 2, 3].map((id) => ({ id, label: signal(`row ${id}`) }));
    const row = vi.fn((item: (typeof rows)[number]) => html`<li>${watch(item.label)}</li>`);
    const { el } = show(
      () =>
        html`<ul>
          ${keyedRepeat(rows, ({ id }) => id, row)}
        </ul>`
    );
    rows[1]!.label.set('changed');
    expect([...el.querySelectorAll('li')].map((li) => li.textContent)).toEqual([
      'row 1',
      'changed',
      'row 3',
    ]);
    expect(row).toHaveBeenCalledTimes(3);
  });

  it('follows another signal when a render passes one, and leaves the first', () => {
    const [first, second] = [signal('1'), signal('2')];
    const current = signal(first);
    const { el } = show(() => html`<p>${watch(current())}</p>`);
    current.set(second);
    expect([readers(first), readers(second)]).toEqual([0, 1]);
    second.set('3');
    expect(el.textContent).toBe('3');
  });

  it('shows the value of the write in the same batch as a change that renders', () => {
    const [value, other] = [signal(1), signal(1)];
    const { el } = show(() => html`<p>${other()} ${watch(value)}</p>`);
    batch(() => {
      value.set(2);
      other.set(2);
    });
    expect(el.textContent).toBe('2 2');
  });

  it('sets the properties of an element in a template as one change', () => {
    const Child = defineView({
      tag: freshTag('sb-watch-child'),
      properties: { a: 0, b: 0 },
      state: () => ({}),
      template: (_state, { a, b }) => {
        seen.push(`${a()}${b()}`);
        return nothing;
      },
    });
    const seen: string[] = [];
    const child = new Child();
    const n = signal(0);
    const tag = child.localName;
    const strings = Object.assign([`<${tag} .a=`, ' .b=', `></${tag}>`], {
      raw: ['', '', ''],
    }) as unknown as TemplateStringsArray;
    const pair = computed(() => html(strings, n(), n()));
    show(() => html`${watch(pair)}`);
    seen.length = 0;
    n.set(1);
    expect(seen).toEqual(['11']);
  });
});

describe('the subscription of watch()', () => {
  it('is gone for each of 10,000 rows once they are cleared', () => {
    const shared = signal(0);
    const rows = signal(Array.from({ length: 10_000 }, (_, id) => id));
    const { el } = show(
      () =>
        html`${keyedRepeat(
          rows(),
          (id) => id,
          () => html`<i>${watch(shared)}</i>`
        )}`
    );
    expect(readers(shared)).toBe(10_000);
    rows.set([]);
    expect(el.querySelector('i')).toBeNull();
    expect(readers(shared)).toBe(0);
  });

  it('ends when its element is removed and starts again with the present value', () => {
    const value = signal('a');
    const { el } = show(() => html`<p>${watch(value)}</p>`);
    el.remove();
    expect(readers(value)).toBe(0);
    value.set('b');
    expect(el.textContent).toBe('a');
    document.body.append(el);
    expect(el.textContent).toBe('b');
    value.set('c');
    expect(el.textContent).toBe('c');
    expect(readers(value)).toBe(1);
  });

  it('starts again in a part that the render after a reconnect leaves alone', () => {
    const value = signal('a');
    const { el } = show(() => html`${guard([], () => html`<p>${watch(value)}</p>`)}`);
    el.remove();
    value.set('b');
    document.body.append(el);
    expect(el.textContent).toBe('b');
  });

  it('survives a move, in which a ref keeps its element', () => {
    const value = signal('a');
    const target = createRef();
    const { el } = show(() => html`<p ${ref(target)}>${watch(value)}</p>`);
    const other = document.createElement('div');
    document.body.append(other);
    onTestFinished(() => other.remove());
    other.append(el);
    value.set('b');
    expect(el.textContent).toBe('b');
    el.remove();
    expect(target.value).toBe(el.querySelector('p'));
  });

  it('ends with a virtual list whose cell has it', () => {
    const value = signal('a');
    const container = document.createElement('div');
    container.style.height = '200px';
    document.body.append(container);
    onTestFinished(() => container.remove());
    const list = createVirtualList<{ id: string }>({
      columns: [{ key: 'id', cell: () => html`<i>${watch(value)}</i>` }],
      container,
      rowHeight: 20,
    });
    list.apply({ kind: 'reset', result: { rows: [{ id: '1' }], start: 0, count: 1 } });
    value.set('b');
    expect(container.querySelector('i')!.textContent).toBe('b');
    list.dispose();
    expect(readers(value)).toBe(0);
  });

  it('ends with a form element whose template has it, and starts again', () => {
    const value = signal('a');
    class WatchForm extends FormAssociatedElement<object, object, object> {
      public override configure(configuration: object): void {
        super.configure(configuration);
      }
      protected commitValue(): void {}
      protected createDraft(): object {
        return {};
      }
      protected fieldLabel(field: string): string {
        return field;
      }
      protected parseDraft(draft: object): FormSchemaResult<object> {
        return { data: draft, success: true };
      }
      protected template() {
        return html`<p>${watch(value)}</p>`;
      }
    }
    customElements.define(freshTag('sb-watch-form'), WatchForm);
    const form = new WatchForm();
    form.configure({});
    document.body.append(form);
    onTestFinished(() => form.remove());
    form.remove();
    expect(readers(value)).toBe(0);
    value.set('b');
    document.body.append(form);
    value.set('c');
    expect(form.textContent).toContain('c');
  });
});

describe('watch() in an element with a schedule', () => {
  function scheduled() {
    const flushes: (() => void)[] = [];
    return {
      flush: () => flushes.splice(0).forEach((flush) => flush()),
      flushes,
      schedule: (flush: () => void) => void flushes.push(flush),
    };
  }

  it('writes the last value once, when the scheduler says', () => {
    const value = signal('a');
    const { flush, flushes, schedule } = scheduled();
    const { el } = show(() => html`<p>${watch(value)}</p>`, { schedule });
    flush();
    value.set('b');
    value.set('c');
    expect(el.textContent).toBe('a');
    expect(flushes).toHaveLength(1);
    flush();
    expect(el.textContent).toBe('c');
  });

  it('writes nothing when the element has gone meanwhile', () => {
    const value = signal('a');
    const { flush, schedule } = scheduled();
    const { el } = show(() => html`<p>${watch(value)}</p>`, { schedule });
    flush();
    value.set('b');
    el.remove();
    flush();
    expect(el.textContent).toBe('a');
  });

  it('hands an error of a late write to the element', () => {
    const value = signal('/a');
    const { flush, schedule } = scheduled();
    const errors = contained();
    const { el } = show(() => html`<a href=${watch(value)}></a>`, {
      fallback: () => 'gone',
      schedule,
    });
    flush();
    value.set(JS);
    expect(flush).not.toThrow();
    flush();
    expect(el.textContent).toBe('gone');
    expect(errors).toEqual([expect.stringContaining('[SB209]')]);
  });
});

/** What elements contain during the test. */
function contained(): string[] {
  const errors: string[] = [];
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const stop = onRenderError((error) => errors.push((error as Error).message));
  onTestFinished(() => {
    stop();
    vi.restoreAllMocks();
  });
  return errors;
}

describe('an error of watch()', () => {
  it.each([
    [
      'a value that render() refuses',
      (bad: Signal<boolean>) => computed(() => (bad() ? JS : '/a')),
    ],
    [
      'a computed that throws',
      (bad: Signal<boolean>) =>
        computed(() => {
          if (bad()) throw new Error('no address');
          return '/a';
        }),
    ],
  ])('stays in the element, which recovers with the next good value: %s', (_name, sourceOf) => {
    const errors = contained();
    const bad = signal(false);
    const source = sourceOf(bad);
    const { el } = show(() => html`<a href=${watch(source)}></a>`, { fallback: () => 'gone' });
    expect(() => bad.set(true)).not.toThrow();
    expect([el.querySelector('a'), el.textContent]).toEqual([null, 'gone']);
    expect(errors).toHaveLength(1);
    bad.set(false);
    expect(el.querySelector('a')?.getAttribute('href')).toBe('/a');
  });

  it('is contained on the first render too, and the element recovers', () => {
    const errors = contained();
    const url = signal(JS);
    const { el } = show(() => html`<a href=${watch(url)}></a>`, { fallback: () => 'gone' });
    expect(el.textContent).toBe('gone');
    expect(errors).toHaveLength(1);
    url.set('/a');
    expect(el.querySelector('a')?.getAttribute('href')).toBe('/a');
  });

  it('reaches the writer where no element renders, and the binding goes on', () => {
    const url = signal('/a');
    const root = document.createElement('div');
    render(html`<a href=${watch(url)}></a>`, root);
    const href = (): string | null => root.firstElementChild!.getAttribute('href');
    expect(() => url.set(JS)).toThrow('[SB209]');
    expect(href()).toBe('/a');
    url.set('/b');
    expect(href()).toBe('/b');
  });
});

describe('watch() and hot reload', () => {
  it('follows the signals of the new version and leaves those of the old one', () => {
    installDefineViewHmr();
    onTestFinished(uninstallDefineViewHmr);
    const tag = freshTag('sb-watch-hot');
    const made: Signal<number>[] = [];
    const version = (label: string) => ({
      tag,
      state: () => {
        const count = signal(0);
        made.push(count);
        return { count };
      },
      template: ({ count }: { count: Signal<number> }) => html`<p>${label} ${watch(count)}</p>`,
    });
    defineView(version('v1'));
    const el = document.createElement(tag);
    document.body.append(el);
    onTestFinished(() => el.remove());
    made[0]!.set(1);
    expect(applyDefineViewHmrUpdate(tag, version('v2')).kind).toBe('swapped');
    expect(el.textContent).toBe('v2 1');
    made.at(-1)!.set(2);
    expect(el.textContent).toBe('v2 2');
    expect(readers(made[0]!)).toBe(0);
  });
});
