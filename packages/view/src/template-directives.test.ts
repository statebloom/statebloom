// Coverage for the curated template directives (`keyedRepeat`, `ref`/`createRef`, `styleProperties`). Mirrors
// render.test.ts's style for the batching assertions (a dependent effect must flush exactly once).
import { describe, expect, it, onTestFinished } from 'vitest';
import { html, type RootPart } from 'lit-html';
import { AsyncDirective, directive } from 'lit-html/async-directive.js';
import { effect, signal } from './signals.js';
import { render } from './render.js';
import { styleProperties, type StyleProperties } from './style-properties.js';
import { createRef, keyedRepeat, ref } from './template-directives.js';

interface Row {
  readonly id: string;
  readonly label: string;
}

describe('keyedRepeat', () => {
  it('flushes a dependent effect exactly once for two signal.set() calls inside a @click handler on a keyedRepeat item (AC6)', () => {
    const a = signal(0);
    const b = signal(0);
    const effectRuns: number[] = [];
    effect(() => {
      a();
      b();
      effectRuns.push(1);
    });
    effectRuns.length = 0;

    const rows: Row[] = [
      { id: 'x', label: 'X' },
      { id: 'y', label: 'Y' },
    ];
    const container = document.createElement('div');
    render(
      html`<ul>
        ${keyedRepeat(
          rows,
          (row) => row.id,
          (row) =>
            html`<li
              @click=${() => {
                a.set(row.id.length);
                b.set(row.id.length);
              }}
            >
              ${row.label}
            </li>`
        )}
      </ul>`,
      container
    );

    const secondItem = container.querySelectorAll('li')[1];
    secondItem?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(effectRuns).toHaveLength(1);
    expect(a()).toBe(1);
    expect(b()).toBe(1);
  });

  it('still auto-batches a @event handler nested inside a further nested TemplateResult within a keyedRepeat item', () => {
    const a = signal(0);
    const b = signal(0);
    const effectRuns: number[] = [];
    effect(() => {
      a();
      b();
      effectRuns.push(1);
    });
    effectRuns.length = 0;

    const rows: Row[] = [{ id: 'only', label: 'Only' }];
    const container = document.createElement('div');
    render(
      html`<ul>
        ${keyedRepeat(
          rows,
          (row) => row.id,
          (row) =>
            html`<li>
              ${html`<button
                @click=${() => {
                  a.set(1);
                  b.set(1);
                }}
              >
                ${row.label}
              </button>`}
            </li>`
        )}
      </ul>`,
      container
    );

    container.querySelector('button')?.click();
    expect(effectRuns).toHaveLength(1);
    expect(a()).toBe(1);
    expect(b()).toBe(1);
  });

  it('does not mutate the item template callback or its returned TemplateResult', () => {
    const fn = (): void => {};
    let capturedTemplate: unknown;
    const rows: Row[] = [{ id: 'a', label: 'A' }];
    const container = document.createElement('div');
    render(
      html`<ul>
        ${keyedRepeat(
          rows,
          (row) => row.id,
          (row) => {
            const t = html`<li @click=${fn}>${row.label}</li>`;
            capturedTemplate = t;
            return t;
          }
        )}
      </ul>`,
      container
    );
    expect((capturedTemplate as { values: readonly unknown[] }).values[0]).toBe(fn);
  });

  it('reorders DOM by key instead of recreating it — the exact same <input> element is reused across the move, not a freshly created lookalike (identity/focus preservation)', () => {
    const items = signal<Row[]>([
      { id: 'a', label: 'Alpha' },
      { id: 'b', label: 'Beta' },
      { id: 'c', label: 'Gamma' },
    ]);
    const container = document.createElement('div');
    document.body.append(container);
    try {
      const draw = (): void => {
        render(
          html`<ul>
            ${keyedRepeat(
              items(),
              (row) => row.id,
              (row) => html`<li data-id=${row.id}><input data-id=${row.id} /></li>`
            )}
          </ul>`,
          container
        );
      };
      effect(draw);

      const betaInput = container.querySelector<HTMLInputElement>('input[data-id="b"]');
      expect(betaInput).not.toBeNull();
      betaInput?.focus();
      expect(document.activeElement).toBe(betaInput);
      // A custom expando, set directly on the live node — a second, independent proof (beyond `toBe`
      // reference equality below) that whatever ends up at this position after the reorder is the
      // exact same object, not a fresh element that merely matches by attribute.
      (betaInput as HTMLInputElement & { __marker?: string }).__marker = 'same-node';

      // Reverse the array — "b" moves from the middle to the middle still, but "a"/"c" swap ends,
      // exercising the reconciler's move path. The same <input> DOM node (not a freshly created one)
      // must still be at this position afterward, proving lit-html's real repeat() reused it by key
      // instead of lit-html's own plain `.map()` array-diffing (which reuses parts positionally, not
      // by identity, and would not guarantee this for a reordered list).
      items.set([...items.peek()].reverse());

      const betaInputAfter = container.querySelector<HTMLInputElement>('input[data-id="b"]');
      expect(betaInputAfter).toBe(betaInput);
      expect((betaInputAfter as (HTMLInputElement & { __marker?: string }) | null)?.__marker).toBe(
        'same-node'
      );
      // This does not assert that `document.activeElement` survives the move: whether a reparent
      // keeps focus differs between DOM implementations.
      // The `toBe`/`__marker` identity checks above are the real, environment-independent proof of
      // "same DOM node, not recreated" that focus preservation in a real browser actually rests on.

      const ids = [...container.querySelectorAll('li')].map((li) => li.dataset['id']);
      expect(ids).toEqual(['c', 'b', 'a']);
    } finally {
      container.remove();
    }
  });

  it('renders an empty list as no items and repopulates correctly afterward', () => {
    const items = signal<Row[]>([{ id: 'only', label: 'Only' }]);
    const container = document.createElement('div');
    const draw = (): void => {
      render(
        html`<ul>
          ${keyedRepeat(
            items(),
            (row) => row.id,
            (row) => html`<li>${row.label}</li>`
          )}
        </ul>`,
        container
      );
    };
    effect(draw);
    expect(container.querySelectorAll('li')).toHaveLength(1);

    items.set([]);
    expect(container.querySelectorAll('li')).toHaveLength(0);

    items.set([{ id: 'again', label: 'Again' }]);
    expect(container.querySelector('li')?.textContent).toBe('Again');
  });
});

// lit-html's `repeat` leaves the second of a row's two comment markers in the DOM when it removes the
// row (repeat.ts), so these count every node, comments included.
describe('keyedRepeat removes every node of a row', () => {
  /** A list drawn into `container`, and the nodes it has per row and with no rows. */
  function list(row: (id: string) => ReturnType<typeof html> = (id) => html`<li>${id}</li>`) {
    const container = document.createElement('ul');
    document.body.append(container);
    onTestFinished(() => container.remove());
    let root!: RootPart;
    const draw = (ids: string): void => {
      root = render(html`${keyedRepeat(ids, (id) => id, row)}`, container);
    };
    draw('');
    const empty = container.childNodes.length;
    draw('a');
    const perRow = container.childNodes.length - empty;
    draw('');
    return {
      container,
      draw,
      root: () => root,
      rows: () => (container.childNodes.length - empty) / perRow,
      text: () => container.textContent,
    };
  }

  it.each([
    ['one by one from the front', ['abcd', 'bcd', 'cd', 'd', '']],
    ['one by one from the back', ['abcd', 'abc', 'ab', 'a', '']],
    ['from the middle', ['abcde', 'abde', 'ae']],
    ['all at once, repeatedly', ['abc', '', 'abc', '', 'abc', '']],
    ['replaced by other rows', ['abc', 'def', 'gh', 'ijkl']],
    ['removed while the others move', ['abcdef', 'fcxa', 'axcf', 'cy', 'yzc']],
    ['only moved', ['abcd', 'dcba', 'bdac', 'abcd']],
  ])('%s', (_name, steps) => {
    const { draw, rows, text } = list();
    for (const ids of steps) {
      draw(ids);
      expect(text()).toBe(ids);
      expect(rows()).toBe(ids.length);
    }
  });

  it('keeps the element, focus and text selection of a row that stays while others go', () => {
    const { container, draw, rows } = list((id) => html`<li><input id=${id} value="text" /></li>`);
    draw('abcd');
    const input = container.querySelector<HTMLInputElement>('#c')!;
    input.focus();
    input.setSelectionRange(1, 3);
    draw('bcd');
    draw('c');
    expect(container.querySelector('#c')).toBe(input);
    expect(document.activeElement).toBe(input);
    expect([input.selectionStart, input.selectionEnd]).toEqual([1, 3]);
    expect(rows()).toBe(1);
  });

  it('keeps the element of a row that moves in the update that removes others', () => {
    const { container, draw } = list((id) => html`<li id=${id}></li>`);
    draw('abcde');
    const [b, d] = [container.querySelector('#b'), container.querySelector('#d')];
    draw('dxb');
    expect([...container.children]).toEqual([d, container.querySelector('#x'), b]);
  });

  it('counts rows with nested templates, nested lists and several elements', () => {
    const { container, draw, rows } = list(
      (id) =>
        html`<li>${html`<b>${id}</b>`}</li>
          <li>
            ${keyedRepeat(
              [1, 2],
              (n) => n,
              (n) => html`<i>${n}</i>`
            )}
          </li>`
    );
    draw('abc');
    draw('ca');
    expect(rows()).toBe(2);
    expect([...container.querySelectorAll('b')].map((b) => b.textContent)).toEqual(['c', 'a']);
    draw('');
    expect(rows()).toBe(0);
  });

  it('shrinks a list nested in a row that stays', () => {
    const container = document.createElement('div');
    const draw = (inner: string): void => {
      render(
        html`${keyedRepeat(
          ['row'],
          (id) => id,
          () =>
            html`<ul>
              ${keyedRepeat(
                inner,
                (id) => id,
                (id) => html`<li>${id}</li>`
              )}
            </ul>`
        )}`,
        container
      );
    };
    draw('');
    const list = container.querySelector('ul')!;
    const empty = list.childNodes.length;
    draw('abc');
    draw('');
    expect(container.querySelector('ul')).toBe(list);
    expect(list.childNodes).toHaveLength(empty);
  });

  it('disconnects the directives and clears the refs of a removed row once, and no other', () => {
    const log: string[] = [];
    class Probe extends AsyncDirective {
      #id = '';
      render(id: string): string {
        this.#id = id;
        return id;
      }
      override disconnected(): void {
        log.push(`-${this.#id}`);
      }
      override reconnected(): void {
        log.push(`+${this.#id}`);
      }
    }
    const probe = directive(Probe);
    const refs = { a: createRef(), b: createRef(), c: createRef() };
    const { draw, root } = list(
      (id) => html`<li ${ref(refs[id as keyof typeof refs])}>${probe(id)}</li>`
    );
    log.length = 0;
    draw('abc');
    draw('ca');
    expect(log).toEqual(['-b']);
    expect(refs.b.value).toBeUndefined();
    expect(refs.a.value?.textContent).toBe('a');
    // The rows that stayed are still told when the whole tree goes and comes back.
    root().setConnected(false);
    root().setConnected(true);
    expect(log.slice(1).toSorted()).toEqual(['+a', '+c', '-a', '-c']);
  });

  it('leaves at most one marker behind while it is still removing rows', () => {
    const lengths: number[] = [];
    const watched: { container?: HTMLElement } = {};
    class Probe extends AsyncDirective {
      render(id: string): string {
        return id;
      }
      // lit-html calls this for a row just before it removes that row.
      override disconnected(): void {
        // `list` removes a row of its own before the container is watched.
        if (watched.container) lengths.push(watched.container.childNodes.length);
      }
    }
    const probe = directive(Probe);
    const drawn = list((id) => html`<li>${probe(id)}</li>`);
    const empty = drawn.container.childNodes.length;
    drawn.draw('abcdef');
    watched.container = drawn.container;
    const full = drawn.container.childNodes.length;
    const perRow = (full - empty) / 6;
    drawn.draw('');
    expect(lengths).toHaveLength(6);
    lengths.forEach((length, removed) => {
      expect(length - (full - removed * perRow)).toBeLessThanOrEqual(1);
    });
  });

  it('removes a row that renders nothing', () => {
    const { draw, rows } = list(() => html``);
    draw('abc');
    draw('b');
    expect(rows()).toBe(1);
    draw('');
    expect(rows()).toBe(0);
  });

  it('is unchanged by a row callback that throws, and removes rows on the next render', () => {
    let failing = false;
    const { draw, rows, text } = list((id) => {
      if (failing && id === 'c') throw new TypeError('row blew up');
      return html`<li>${id}</li>`;
    });
    draw('abc');
    failing = true;
    expect(() => draw('ca')).toThrow('row blew up');
    expect(text()).toBe('abc');
    expect(rows()).toBe(3);
    failing = false;
    draw('ca');
    expect(text()).toBe('ca');
    expect(rows()).toBe(2);
  });

  it('gives its place to another value and takes it back', () => {
    const container = document.createElement('div');
    const draw = (value: unknown): void => void render(html`<p>${value}</p>`, container);
    const rowsOf = (ids: string) =>
      keyedRepeat(
        ids,
        (id) => id,
        (id) => html`<i>${id}</i>`
      );
    const p = () => container.querySelector('p')!;
    draw('');
    const empty = p().childNodes.length;
    draw(rowsOf('abc'));
    draw('text');
    expect(p().childNodes).toHaveLength(empty + 1);
    draw(['x', 'y'].map((id) => html`<i>${id}</i>`));
    draw(rowsOf('b'));
    expect(p().textContent).toBe('b');
    draw(rowsOf(''));
    expect(p().childNodes).toHaveLength(empty);
  });
});

describe('ref / createRef', () => {
  it('captures the element on render via a Ref object', () => {
    const inputRef = createRef<HTMLInputElement>();
    const container = document.createElement('div');
    render(html`<input ${ref(inputRef)} />`, container);
    expect(inputRef.value).toBe(container.querySelector('input'));
  });

  it('clears the ref (undefined) once the referenced element stops being rendered', () => {
    const show = signal(true);
    const inputRef = createRef<HTMLInputElement>();
    const container = document.createElement('div');
    const draw = (): void => {
      render(show() ? html`<input ${ref(inputRef)} />` : html`<span>gone</span>`, container);
    };
    effect(draw);
    expect(inputRef.value).toBeInstanceOf(HTMLInputElement);

    show.set(false);
    expect(inputRef.value).toBeUndefined();
  });

  it('supports a callback ref, called with the element then with undefined on removal', () => {
    const seen: Array<Element | undefined> = [];
    const show = signal(true);
    const container = document.createElement('div');
    const draw = (): void => {
      render(
        show() ? html`<input ${ref((el) => seen.push(el))} />` : html`<span>gone</span>`,
        container
      );
    };
    effect(draw);
    expect(seen).toHaveLength(1);
    expect(seen[0]).toBeInstanceOf(HTMLInputElement);

    show.set(false);
    expect(seen).toHaveLength(2);
    expect(seen[1]).toBeUndefined();
  });
});

describe('styleProperties', () => {
  const box = (properties: StyleProperties) => html`<div ${styleProperties(properties)}></div>`;

  it('sets every property through the CSSOM within the render that creates the element', () => {
    const container = document.createElement('div');
    render(box({ width: '40%', 'inset-inline-start': '10%', '--fill': '3' }), container);
    const el = container.firstElementChild as HTMLElement;
    expect(el.style.getPropertyValue('width')).toBe('40%');
    expect(el.style.getPropertyValue('inset-inline-start')).toBe('10%');
    expect(el.style.getPropertyValue('--fill')).toBe('3');
  });

  it('updates a changed value on the same element', () => {
    const container = document.createElement('div');
    render(box({ width: '40%' }), container);
    const el = container.firstElementChild as HTMLElement;
    render(box({ width: '75%' }), container);
    expect(container.firstElementChild).toBe(el);
    expect(el.style.getPropertyValue('width')).toBe('75%');
  });

  it('clears a property that becomes undefined or leaves the map, and leaves properties it never set', () => {
    const container = document.createElement('div');
    render(box({ left: '10%', top: '5px', width: '40%' }), container);
    const el = container.firstElementChild as HTMLElement;
    el.style.setProperty('color', 'red');

    render(box({ left: undefined, width: '40%' }), container);
    expect(el.style.getPropertyValue('left')).toBe('');
    expect(el.style.getPropertyValue('top')).toBe('');
    expect(el.style.getPropertyValue('width')).toBe('40%');
    expect(el.style.getPropertyValue('color')).toBe('red');

    // A property cleared once is set again when it comes back.
    render(box({ left: '20%' }), container);
    expect(el.style.getPropertyValue('left')).toBe('20%');
    expect(el.style.getPropertyValue('width')).toBe('');
    expect(el.style.getPropertyValue('color')).toBe('red');
  });

  it('throws when bound anywhere but element position', () => {
    const container = document.createElement('div');
    expect(() =>
      render(html`<div title=${styleProperties({ width: '1px' })}></div>`, container)
    ).toThrow(/element position/);
  });
});
