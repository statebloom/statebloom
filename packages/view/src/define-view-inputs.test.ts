// defineView input channels: attribute-backed `props`, validated declarations, rich `properties`
// and the reserved-name guard.
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, freshTag as statebloomFreshTag, mountElement } from '@statebloom/testing';
import { html } from 'lit-html';
import { effect, signal, untrack } from './signals.js';
import {
  DefineViewInvalidAttributeError,
  defineView,
  enumProp,
  setDefineViewInstrumentationHook,
  type DefineViewInstrumentationTarget,
  type Renderable,
  type ViewPropDeclaration,
} from './define-view.js';
import { surfaceReactionErrors } from './reaction-errors.test.support.js';

const freshTag = (): `${string}-${string}` => statebloomFreshTag('sb-test-view');

// Fixtures connect through `mountElement(el, { parent: document.body })` so `cleanup()` removes
// them — see define-view.test.ts's header for why.
afterEach(cleanup);

// External inputs. A `props` option turns each named input into (a) an observed, kebab-cased HTML
// attribute, (b) a settable instance property, and (c) a read-tracked ReadonlySignal exposed to both
// `state()` and `template()`, so writing the property/attribute re-renders through the same effect.
// The no-props authoring path (hello-counter) is unaffected.
describe('defineView — external inputs (props)', () => {
  it('renders a prop default and exposes it to the template as a read-tracked signal', () => {
    const tag = freshTag();
    defineView({
      tag,
      props: { label: 'Hello' },
      state: () => ({}),
      template: (_state, { label }) => html`<span class="v">${label()}</span>`,
    });
    const el = document.createElement(tag);
    mountElement(el, { parent: document.body });
    expect(el.querySelector('.v')?.textContent).toBe('Hello');
  });

  it('re-renders when the settable instance property is written', () => {
    const tag = freshTag();
    defineView({
      tag,
      props: { label: 'a' },
      state: () => ({}),
      template: (_state, { label }) => html`<span class="v">${label()}</span>`,
    });
    const el = document.createElement(tag) as HTMLElement & { label: string };
    mountElement(el, { parent: document.body });
    expect(el.querySelector('.v')?.textContent).toBe('a');

    el.label = 'b';
    expect(el.querySelector('.v')?.textContent).toBe('b');
    expect(el.label).toBe('b'); // property getter reflects current value
  });

  it('observes the kebab-cased attribute and coerces to the default value type', () => {
    const tag = freshTag();
    defineView({
      tag,
      props: { maxCount: 1, disabled: false },
      state: () => ({}),
      template: (_state, { maxCount, disabled }) =>
        html`<span class="v">${maxCount()}:${String(disabled())}</span>`,
    });
    const el = document.createElement(tag);
    mountElement(el, { parent: document.body });
    expect(el.querySelector('.v')?.textContent).toBe('1:false');

    el.setAttribute('max-count', '5'); // number coercion
    el.setAttribute('disabled', ''); // boolean: presence = true
    expect(el.querySelector('.v')?.textContent).toBe('5:true');

    el.removeAttribute('disabled');
    expect(el.querySelector('.v')?.textContent).toBe('5:false');
  });

  it.each(['', '  '])('reads an empty number (%j) as an absent attribute', (empty) => {
    const tag = freshTag();
    defineView({
      tag,
      props: { maxCount: 5, volume: { default: 50, validate: (v: number) => v > 0 } },
      state: () => ({}),
      template: (_state, { maxCount, volume }) => html`<i>${maxCount()}:${volume()}</i>`,
    });
    const el = document.createElement(tag);
    el.setAttribute('max-count', empty);
    mountElement(el, { parent: document.body });
    expect(el.textContent).toBe('5:50');
    el.setAttribute('volume', '7');
    el.setAttribute('volume', empty);
    expect(el.textContent).toBe('5:50');
  });

  it('reports its observed attributes as the kebab-cased prop names', () => {
    const tag = freshTag();
    const Cls = defineView({
      tag,
      props: { maxCount: 0, label: 'x' },
      state: () => ({}),
      template: () => html`<i>x</i>`,
    }) as CustomElementConstructor & { readonly observedAttributes?: readonly string[] };
    expect([...(Cls.observedAttributes ?? [])].sort()).toEqual(['label', 'max-count']);
  });

  it('passes props to state() so internal state can derive from an input set before connect', () => {
    const tag = freshTag();
    defineView({
      tag,
      props: { start: 10 },
      state: ({ start }) => ({ n: signal(start()) }),
      template: ({ n }) => html`<span class="v">${n()}</span>`,
    });
    const el = document.createElement(tag) as HTMLElement & { start: number };
    el.start = 7; // written before connect — state() reads it on first connect
    mountElement(el, { parent: document.body });
    expect(el.querySelector('.v')?.textContent).toBe('7');
  });

  // A property assigned on an element created before its class is defined must not be lost: the
  // custom-element "lazy upgrade" case. The pre-upgrade write is an own data property that shadows
  // the prototype accessor; the constructor captures and deletes it, so the template sees the
  // pre-upgrade value instead of the prop's default.
  it('preserves a prop value assigned before the element is upgraded (lazy-upgrade own-property shadowing)', () => {
    const tag = freshTag();
    const el = document.createElement(tag); // plain element: `tag` is not registered yet
    // Narrow cast at this DOM-upgrade boundary: a pre-upgrade element is untyped until its class
    // exists.
    (el as unknown as { count: string }).count = '7';
    defineView({
      tag,
      props: { count: '0' },
      state: () => ({}),
      template: (_state, { count }) => html`<span class="v">${count()}</span>`,
    });
    mountElement(el, { parent: document.body }); // the upgrade happens here
    expect(el.querySelector('.v')?.textContent).toBe('7'); // pre-upgrade value survives, not '0'
  });
});

// Validated, configurable attribute-backed inputs. `props` accepts a per-key union: the bare
// default (AC6, proven above) or a richer `ViewPropDeclaration` carrying
// `parse`/`validate`/`attribute`/`reflect`/`stringify`, all optional.
describe('defineView — validated attribute-backed inputs', () => {
  it('supports a rich per-key declaration alongside a bare default in the same props record (AC1/AC6)', () => {
    const tag = freshTag();
    defineView({
      tag,
      props: {
        label: 'hi', // bare default — shorthand for `{ default: 'hi' }`
        volume: {
          default: 50,
          validate: (v: number) => v >= 0 && v <= 100,
        } satisfies ViewPropDeclaration<number>,
      },
      state: () => ({}),
      template: (_s, { label, volume }) => html`<span class="v">${label()}:${volume()}</span>`,
    });
    const el = document.createElement(tag);
    mountElement(el, { parent: document.body });
    expect(el.querySelector('.v')?.textContent).toBe('hi:50');
  });

  it('rejects an attribute value outside a declared enum constraint (dev/test throws, AC2/AC4/AC7)', () => {
    const tag = freshTag();
    defineView({
      tag,
      props: { status: enumProp(['active', 'inactive'] as const, 'active') },
      state: () => ({}),
      template: (_s, { status }) => html`<span class="v">${status()}</span>`,
    });
    const el = document.createElement(tag);
    mountElement(el, { parent: document.body });
    expect(el.querySelector('.v')?.textContent).toBe('active');

    expect(() => surfaceReactionErrors(() => el.setAttribute('status', 'bogus'))).toThrow(
      DefineViewInvalidAttributeError
    );
    expect(el.querySelector('.v')?.textContent).toBe('active'); // rejected write never lands

    el.setAttribute('status', 'inactive');
    expect(el.querySelector('.v')?.textContent).toBe('inactive');
  });

  it('rejects a non-finite number attribute for a declared numeric prop — the "validated number" built-in (AC2/AC4)', () => {
    const tag = freshTag();
    defineView({
      tag,
      props: { volume: { default: 50 } satisfies ViewPropDeclaration<number> },
      state: () => ({}),
      template: (_s, { volume }) => html`<span class="v">${volume()}</span>`,
    });
    const el = document.createElement(tag);
    mountElement(el, { parent: document.body });
    expect(() => surfaceReactionErrors(() => el.setAttribute('volume', 'not-a-number'))).toThrow(
      DefineViewInvalidAttributeError
    );
    expect(el.querySelector('.v')?.textContent).toBe('50'); // unchanged, never NaN
  });

  it('validates a bare-default number like a declared one — malformed input throws in dev, never NaN', () => {
    const tag = freshTag();
    defineView({
      tag,
      props: { count: 0 }, // bare default — shorthand for `{ default: 0 }`
      state: () => ({}),
      template: (_s, { count }) => html`<span class="v">${String(count())}</span>`,
    });
    const el = document.createElement(tag);
    mountElement(el, { parent: document.body });
    expect(() => surfaceReactionErrors(() => el.setAttribute('count', 'nope'))).toThrow(
      DefineViewInvalidAttributeError
    );
    expect(el.querySelector('.v')?.textContent).toBe('0');
  });

  it('treats a thrown parse() converter as a "converter failure" under the same malformed-input policy (AC1/AC7)', () => {
    const tag = freshTag();
    defineView({
      tag,
      props: {
        csv: {
          default: 0,
          parse: (raw: string) => {
            if (raw === 'bad') throw new Error('cannot parse csv');
            return raw.split(',').length;
          },
        } satisfies ViewPropDeclaration<number>,
      },
      state: () => ({}),
      template: (_s, { csv }) => html`<span class="v">${csv()}</span>`,
    });
    const el = document.createElement(tag);
    mountElement(el, { parent: document.body });
    expect(() => surfaceReactionErrors(() => el.setAttribute('csv', 'bad'))).toThrow(
      DefineViewInvalidAttributeError
    );

    el.setAttribute('csv', 'a,b,c');
    expect(el.querySelector('.v')?.textContent).toBe('3');
  });

  it('keeps HTML boolean-presence semantics for a rich boolean declaration (AC1/AC6 parity)', () => {
    const tag = freshTag();
    defineView({
      tag,
      props: { disabled: { default: false } satisfies ViewPropDeclaration<boolean> },
      state: () => ({}),
      template: (_s, { disabled }) => html`<span class="v">${String(disabled())}</span>`,
    });
    const el = document.createElement(tag);
    mountElement(el, { parent: document.body });
    expect(el.querySelector('.v')?.textContent).toBe('false');

    el.setAttribute('disabled', '');
    expect(el.querySelector('.v')?.textContent).toBe('true');

    el.removeAttribute('disabled');
    expect(el.querySelector('.v')?.textContent).toBe('false');
  });

  it('observes a custom attribute name instead of the auto kebab-case default (AC3)', () => {
    const tag = freshTag();
    const Cls = defineView({
      tag,
      props: { maxCount: { default: 1, attribute: 'limit' } satisfies ViewPropDeclaration<number> },
      state: () => ({}),
      template: (_s, { maxCount }) => html`<span class="v">${maxCount()}</span>`,
    }) as CustomElementConstructor & { readonly observedAttributes?: readonly string[] };
    expect([...(Cls.observedAttributes ?? [])]).toEqual(['limit']); // not the auto 'max-count'

    const el = document.createElement(tag);
    mountElement(el, { parent: document.body });
    el.setAttribute('limit', '9');
    expect(el.querySelector('.v')?.textContent).toBe('9');
  });

  it('rejects two props resolving to the same attribute name at definition time (AC3)', () => {
    expect(() =>
      defineView({
        props: {
          a: { default: 0, attribute: 'shared' } satisfies ViewPropDeclaration<number>,
          b: { default: '', attribute: 'shared' } satisfies ViewPropDeclaration<string>,
        },
        state: () => ({}),
        template: () => html`<i>x</i>`,
      })
    ).toThrow(/attribute name/);
  });

  it("does NOT reflect the property to the attribute by default — today's exact behavior (AC3)", () => {
    const tag = freshTag();
    defineView({
      tag,
      props: { label: 'a' },
      state: () => ({}),
      template: (_s, { label }) => html`<span class="v">${label()}</span>`,
    });
    const el = document.createElement(tag) as HTMLElement & { label: string };
    mountElement(el, { parent: document.body });
    el.label = 'b';
    expect(el.hasAttribute('label')).toBe(false); // never reflected unless `reflect: true`
  });

  it('reflects a property write to the DOM attribute when reflect: true is declared (AC3 opt-in)', () => {
    const tag = freshTag();
    defineView({
      tag,
      props: { label: { default: 'a', reflect: true } satisfies ViewPropDeclaration<string> },
      state: () => ({}),
      template: (_s, { label }) => html`<span class="v">${label()}</span>`,
    });
    const el = document.createElement(tag) as HTMLElement & { label: string };
    mountElement(el, { parent: document.body });
    el.label = 'b';
    expect(el.getAttribute('label')).toBe('b');
    expect(el.querySelector('.v')?.textContent).toBe('b');
  });

  it('reflects a boolean prop via HTML presence convention (setAttribute/removeAttribute, not stringify)', () => {
    const tag = freshTag();
    defineView({
      tag,
      props: { on: { default: false, reflect: true } satisfies ViewPropDeclaration<boolean> },
      state: () => ({}),
      template: (_s, { on }) => html`<span class="v">${String(on())}</span>`,
    });
    const el = document.createElement(tag) as HTMLElement & { on: boolean };
    mountElement(el, { parent: document.body });

    el.on = true;
    expect(el.hasAttribute('on')).toBe(true);
    expect(el.getAttribute('on')).toBe('');

    el.on = false;
    expect(el.hasAttribute('on')).toBe(false);
  });

  describe('reflected boolean prop with default: true', () => {
    const defineTrueDefault = (): string => {
      const tag = freshTag();
      defineView({
        tag,
        props: { enabled: { default: true, reflect: true } satisfies ViewPropDeclaration<boolean> },
        state: () => ({}),
        template: (_s, { enabled }) => html`<span class="v">${String(enabled())}</span>`,
      });
      return tag;
    };
    type EnabledEl = HTMLElement & { enabled: boolean };
    const text = (el: HTMLElement): string => el.querySelector('.v')?.textContent ?? '';

    it('supports repeated true→false→true property writes with consistent property/attribute/render', () => {
      const el = document.createElement(defineTrueDefault()) as EnabledEl;
      mountElement(el, { parent: document.body });

      for (const next of [true, false, true, false, true]) {
        el.enabled = next;
        expect(el.enabled).toBe(next);
        expect(el.hasAttribute('enabled')).toBe(next);
        expect(text(el)).toBe(String(next));
      }
    });

    it('stays false after an explicit false write when the attribute was authored present', () => {
      const tag = defineTrueDefault();
      const el = document.createElement(tag) as EnabledEl;
      el.setAttribute('enabled', '');
      mountElement(el, { parent: document.body });
      expect(el.enabled).toBe(true);

      el.enabled = false;
      expect(el.enabled).toBe(false);
      expect(el.hasAttribute('enabled')).toBe(false);
      expect(text(el)).toBe('false');

      el.enabled = true;
      expect(el.enabled).toBe(true);
      expect(el.hasAttribute('enabled')).toBe(true);
      expect(text(el)).toBe('true');
    });

    it('does not render duplicate transitions for one explicit false write', () => {
      const tag = freshTag();
      const seen: boolean[] = [];
      defineView({
        tag,
        props: { enabled: { default: true, reflect: true } satisfies ViewPropDeclaration<boolean> },
        state: () => ({}),
        template: (_s, { enabled }) => {
          seen.push(enabled());
          return html`<i></i>`;
        },
      });
      const el = document.createElement(tag) as EnabledEl;
      mountElement(el, { parent: document.body });
      el.enabled = true;
      seen.length = 0;
      el.enabled = false;
      expect(seen).toEqual([false]);
    });

    it('author-originated attribute removal still resets to the declared default (true)', () => {
      const el = document.createElement(defineTrueDefault()) as EnabledEl;
      mountElement(el, { parent: document.body });
      el.enabled = false;
      expect(el.enabled).toBe(false);

      el.removeAttribute('enabled'); // authored removal: documented default-reset policy
      expect(el.enabled).toBe(false); // attribute already absent → no change event, still false

      el.setAttribute('enabled', '');
      expect(el.enabled).toBe(true);
      el.removeAttribute('enabled');
      expect(el.enabled).toBe(true); // authored removal restores the declared default
      expect(text(el)).toBe('true');
    });

    it('a pre-upgrade false assignment replays and a later authored removal still follows the default', () => {
      const tag = freshTag();
      const el = document.createElement(tag) as EnabledEl;
      el.enabled = false; // before the class is registered: own data property
      defineView({
        tag,
        props: { enabled: { default: true, reflect: true } satisfies ViewPropDeclaration<boolean> },
        state: () => ({}),
        template: (_s, { enabled }) => html`<span class="v">${String(enabled())}</span>`,
      });
      mountElement(el, { parent: document.body });
      expect(el.enabled).toBe(false);
      expect(text(el)).toBe('false');

      el.enabled = true;
      el.enabled = false;
      expect(el.enabled).toBe(false);
    });
  });

  it('does not loop or double-render when a reflecting property write round-trips through attributeChangedCallback (AC3/AC7)', () => {
    const tag = freshTag();
    let renderCount = 0;
    defineView({
      tag,
      props: { count: { default: 0, reflect: true } satisfies ViewPropDeclaration<number> },
      state: () => ({}),
      template: (_s, { count }) => {
        renderCount++;
        return html`<span class="v">${count()}</span>`;
      },
    });
    const el = document.createElement(tag) as HTMLElement & { count: number };
    mountElement(el, { parent: document.body });
    const afterConnect = renderCount;

    expect(() => {
      el.count = 5;
    }).not.toThrow();

    expect(el.getAttribute('count')).toBe('5');
    expect(el.querySelector('.v')?.textContent).toBe('5');
    // Exactly one additional render from the property write itself: the round-tripped
    // attributeChangedCallback signal.set is a same-value no-op (Object.is dedup), so it must not
    // trigger a second render.
    expect(renderCount).toBe(afterConnect + 1);
  });

  it('settles (no infinite loop) even when a custom parse/stringify pair does not round-trip faithfully — the round-tripped value wins', () => {
    const tag = freshTag();
    defineView({
      tag,
      props: {
        // Deliberately lossy: stringify always emits '1' and parse always returns 1, so any property
        // write lands as 1 after the reflect round trip.
        lossy: {
          default: 0,
          reflect: true,
          stringify: () => '1',
          parse: () => 1,
        } satisfies ViewPropDeclaration<number>,
      },
      state: () => ({}),
      template: (_s, { lossy }) => html`<span class="v">${lossy()}</span>`,
    });
    const el = document.createElement(tag) as HTMLElement & { lossy: number };
    mountElement(el, { parent: document.body });

    expect(() => {
      el.lossy = 42;
    }).not.toThrow(); // terminates after one bounce: no re-entrant setAttribute is possible
    expect(el.getAttribute('lossy')).toBe('1');
    // The round trip re-parses '1' back to 1, overwriting the assigned 42: the documented tradeoff
    // of a non-faithful parse/stringify pair (the round-tripped value wins).
    expect(el.querySelector('.v')?.textContent).toBe('1');
  });

  it.each([
    ['always', Number.POSITIVE_INFINITY],
    ['once', 1],
  ])('keeps the value an effect puts in place of a reflected write (%s) (#797)', (_name, times) => {
    const tag = freshTag();
    const seen: number[] = [];
    let left = times;
    defineView({
      tag,
      props: { count: { default: 0, reflect: true } satisfies ViewPropDeclaration<number> },
      state: (inputs, host) => {
        host.addDisposer(
          effect(() => {
            const count = inputs.count();
            seen.push(count);
            if (count <= 3 || left === 0) return;
            left -= 1;
            untrack(() => {
              (host as unknown as { count: number }).count = 3;
            });
          })
        );
        return {};
      },
      template: (_s, { count }) => html`<span class="v">${count()}</span>`,
    });
    const el = document.createElement(tag) as HTMLElement & { count: number };
    mountElement(el, { parent: document.body });
    seen.length = 0;
    el.count = 5;
    expect(seen).toEqual([5, 3]);
    expect([el.count, el.getAttribute('count'), el.querySelector('.v')?.textContent]).toEqual([
      3,
      '3',
      '3',
    ]);
  });

  it.each([Number.POSITIVE_INFINITY, Number.NaN])(
    'keeps %s written to a reflected number property, and still refuses it as an attribute (#860)',
    (value) => {
      const tag = freshTag();
      defineView({
        tag,
        props: { limit: { default: 10, reflect: true } satisfies ViewPropDeclaration<number> },
        state: () => ({}),
        template: (_s, { limit }) => html`<span class="v">${limit()}</span>`,
      });
      const el = document.createElement(tag) as HTMLElement & { limit: number };
      mountElement(el, { parent: document.body });
      surfaceReactionErrors(() => {
        el.limit = value;
      });
      expect([el.limit, el.getAttribute('limit'), el.querySelector('.v')?.textContent]).toEqual([
        value,
        String(value),
        String(value),
      ]);
      expect(() => surfaceReactionErrors(() => el.setAttribute('limit', String(value)))).toThrow(
        DefineViewInvalidAttributeError
      );
    }
  );

  it('restores the declared default on attribute removal without re-validating it, even if the default itself would fail validate (AC5)', () => {
    const tag = freshTag();
    defineView({
      tag,
      props: {
        status: {
          // A default that would not itself pass `validate`, proving removal restores it verbatim and
          // unvalidated (the declared default is trusted as authored).
          default: 'unknown',
          validate: (v: string) => v === 'active' || v === 'inactive',
        } satisfies ViewPropDeclaration<string>,
      },
      state: () => ({}),
      template: (_s, { status }) => html`<span class="v">${status()}</span>`,
    });
    const el = document.createElement(tag);
    mountElement(el, { parent: document.body });
    el.setAttribute('status', 'active');
    expect(el.querySelector('.v')?.textContent).toBe('active');

    expect(() => el.removeAttribute('status')).not.toThrow();
    expect(el.querySelector('.v')?.textContent).toBe('unknown');
  });

  it('does not re-render for an attribute write that resolves to an unchanged value (AC5 — signal.set dedup)', () => {
    const tag = freshTag();
    let renderCount = 0;
    defineView({
      tag,
      props: { volume: { default: 50 } satisfies ViewPropDeclaration<number> },
      state: () => ({}),
      template: (_s, { volume }) => {
        renderCount++;
        return html`<span class="v">${volume()}</span>`;
      },
    });
    const el = document.createElement(tag);
    mountElement(el, { parent: document.body });
    const afterConnect = renderCount;
    el.setAttribute('volume', '50'); // same as the current value
    expect(renderCount).toBe(afterConnect); // no re-render — Object.is-equal dedup
  });

  describe('InputDescriptor attribute-contract metadata (AC8)', () => {
    afterEach(() => setDefineViewInstrumentationHook(null));

    it('describes the declared attribute contract (custom name, reflect, constraint kind) from the same describeInputs() source', () => {
      const targets: DefineViewInstrumentationTarget[] = [];
      setDefineViewInstrumentationHook((t) => targets.push(t));
      const tag = freshTag();
      defineView({
        tag,
        props: {
          label: 'hi', // bare: no attribute metadata at all
          status: enumProp(['active', 'inactive'] as const, 'active'), // validate only
          limit: {
            default: 1,
            attribute: 'max-limit',
            reflect: true,
            parse: Number,
          } satisfies ViewPropDeclaration<number>,
        },
        state: () => ({}),
        template: () => html`<i>x</i>`,
      });
      mountElement(document.createElement(tag), { parent: document.body });

      const inputs = targets[0]!.describeInputs();
      expect(inputs).toContainEqual({
        channel: 'attribute',
        name: 'label',
        type: 'string',
        attribute: { constraint: 'none', name: 'label', reflect: false },
      });
      expect(inputs).toContainEqual({
        channel: 'attribute',
        name: 'status',
        type: 'string',
        attribute: { constraint: 'validate', name: 'status', reflect: false },
      });
      expect(inputs).toContainEqual({
        channel: 'attribute',
        name: 'limit',
        type: 'number',
        attribute: { constraint: 'parse', name: 'max-limit', reflect: true },
      });
    });
  });
});

describe('defineView rich properties', () => {
  it('passes an object property to state()/template() as a read-tracked signal', () => {
    const tag = freshTag();
    defineView({
      tag,
      properties: { user: { name: 'Ada' } as { name: string } },
      state: () => ({}),
      template: (_s, { user }) => html`<span class="v">${user().name}</span>`,
    });
    const el = document.createElement(tag) as HTMLElement & { user: { name: string } };
    mountElement(el, { parent: document.body });
    expect(el.querySelector('.v')?.textContent).toBe('Ada');
    el.user = { name: 'Grace' };
    expect(el.querySelector('.v')?.textContent).toBe('Grace');
  });

  it('supports array inputs', () => {
    const tag = freshTag();
    defineView({
      tag,
      properties: { items: [] as string[] },
      state: () => ({}),
      template: (_s, { items }) => html`<span class="v">${items().join(',')}</span>`,
    });
    const el = document.createElement(tag) as HTMLElement & { items: string[] };
    mountElement(el, { parent: document.body });
    el.items = ['a', 'b'];
    expect(el.querySelector('.v')?.textContent).toBe('a,b');
  });

  it('supports callback inputs, fully typed, invoked from the template', () => {
    const tag = freshTag();
    const calls: number[] = [];
    defineView({
      tag,
      properties: { onPick: (_n: number) => {} },
      state: () => ({}),
      template: (_s, { onPick }) => html`<button @click=${() => onPick()(7)}>pick</button>`,
    });
    const el = document.createElement(tag) as HTMLElement & { onPick: (n: number) => void };
    mountElement(el, { parent: document.body });
    el.onPick = (n) => calls.push(n);
    el.querySelector('button')!.click();
    expect(calls).toEqual([7]);
  });

  it('is property-only — never reflects a rich prop to an attribute or observes one', () => {
    const tag = freshTag();
    const Cls = defineView({
      tag,
      properties: { data: { x: 1 } as { x: number } },
      state: () => ({}),
      template: (_s, { data }) => html`<span>${data().x}</span>`,
    });
    expect((Cls as unknown as { observedAttributes: string[] }).observedAttributes).toEqual([]);
    const el = document.createElement(tag) as HTMLElement & { data: { x: number } };
    mountElement(el, { parent: document.body });
    el.data = { x: 5 };
    expect(el.getAttribute('data')).toBeNull();
    expect(el.hasAttributes()).toBe(false);
  });

  it('does NOT re-render when the same reference is written (Object.is dedup)', () => {
    const tag = freshTag();
    let renders = 0;
    const ref = { n: 1 };
    defineView({
      tag,
      properties: { obj: ref as { n: number } },
      state: () => ({}),
      template: (_s, { obj }) => {
        renders += 1;
        return html`<span>${obj().n}</span>`;
      },
    });
    const el = document.createElement(tag) as HTMLElement & { obj: { n: number } };
    mountElement(el, { parent: document.body });
    expect(renders).toBe(1);
    el.obj = ref; // same reference
    expect(renders).toBe(1); // no re-render
    el.obj = { n: 2 }; // new reference
    expect(renders).toBe(2);
  });

  it('renders a renderable-content property and updates it', () => {
    // This rich-property entry is named "markup", not "content": "content" is reserved on the
    // `inputs` object for the element's captured light-DOM children (`inputs.content`), and a
    // props/properties entry named "content" throws at definition time (see the reserved-name tests
    // in define-view-content.test.ts).
    const tag = freshTag();
    defineView({
      tag,
      properties: { markup: html`<i class="a">one</i>` as Renderable },
      state: () => ({}),
      template: (_s, { markup }) => html`<div class="host">${markup()}</div>`,
    });
    const el = document.createElement(tag) as HTMLElement & { markup: Renderable };
    mountElement(el, { parent: document.body });
    expect(el.querySelector('.host .a')?.textContent).toBe('one');
    el.markup = html`<b class="b">two</b>`;
    expect(el.querySelector('.host .b')?.textContent).toBe('two');
  });

  it('merges props and properties into one accessor object', () => {
    const tag = freshTag();
    defineView({
      tag,
      props: { count: 0 },
      properties: { label: '' as string },
      state: () => ({}),
      template: (_s, { count, label }) => html`<span class="v">${label()}:${count()}</span>`,
    });
    const el = document.createElement(tag) as HTMLElement & { count: number; label: string };
    mountElement(el, { parent: document.body });
    el.count = 3;
    el.label = 'n';
    expect(el.querySelector('.v')?.textContent).toBe('n:3');
  });

  it('throws at definition time when a name appears in both props and properties', () => {
    const tag = freshTag();
    expect(() =>
      defineView({
        tag,
        props: { size: 0 },
        properties: { size: {} as object },
        state: () => ({}),
        template: () => html`<i>x</i>`,
      })
    ).toThrow(/size/);
  });

  it('replays a rich property assigned BEFORE upgrade (lazy upgrade)', () => {
    const tag = freshTag();
    const el = document.createElement(tag); // plain element: tag not registered yet
    // Pre-upgrade assignment: an ordinary own data property shadowing where the rich-prop accessor
    // will land, which the constructor's capture must preserve. Untyped at this DOM-upgrade boundary.
    (el as unknown as { data: { v: string } }).data = { v: 'early' };

    defineView({
      tag,
      properties: { data: { v: '' } as { v: string } },
      state: () => ({}),
      template: (_s, { data }) => html`<span class="v">${data().v}</span>`,
    });
    mountElement(el, { parent: document.body }); // the upgrade happens here
    expect(el.querySelector('.v')?.textContent).toBe('early'); // pre-upgrade value replayed, not ''
  });

  it('applies a rich property written before connect', () => {
    const tag = freshTag();
    defineView({
      tag,
      properties: { data: { v: '' } as { v: string } },
      state: () => ({}),
      template: (_s, { data }) => html`<span class="v">${data().v}</span>`,
    });
    const el = document.createElement(tag) as HTMLElement & { data: { v: string } };
    el.data = { v: 'preconnect' }; // written while disconnected, after upgrade
    mountElement(el, { parent: document.body });
    expect(el.querySelector('.v')?.textContent).toBe('preconnect');
  });

  it('preserves rich-property values across disconnect and reconnect', () => {
    const tag = freshTag();
    defineView({
      tag,
      properties: { data: { v: 'init' } as { v: string } },
      state: () => ({}),
      template: (_s, { data }) => html`<span class="v">${data().v}</span>`,
    });
    const el = document.createElement(tag) as HTMLElement & { data: { v: string } };
    mountElement(el, { parent: document.body });
    el.data = { v: 'set' };
    expect(el.querySelector('.v')?.textContent).toBe('set');
    el.remove(); // disconnect
    document.body.append(el); // reconnect the same el @statebloom/testing already tracks; a second
    // mountElement() call here would double-track this one fixture, so this stays a plain append
    expect(el.querySelector('.v')?.textContent).toBe('set'); // value survived
  });

  it('a rich-property write after disconnect does not touch detached DOM', () => {
    const tag = freshTag();
    defineView({
      tag,
      properties: { data: { v: 'a' } as { v: string } },
      state: () => ({}),
      template: (_s, { data }) => html`<span class="v">${data().v}</span>`,
    });
    const el = document.createElement(tag) as HTMLElement & { data: { v: string } };
    mountElement(el, { parent: document.body });
    el.remove();
    el.data = { v: 'b' }; // post-removal write
    expect(el.querySelector('.v')?.textContent).toBe('a'); // frozen at last render
  });
});

// A `props`/`properties` input name colliding with a reserved element member (a `DefinedView`
// private instance field, or a member on the DefinedView/HTMLElement prototype chain) is rejected
// at definition time, before `defineElement`/registration. Two failure classes: (a) an
// instance-field collision lets the pre-upgrade capture delete the freshly initialized internal
// field and reroute internal writes through the consumer-visible signal (lifecycle corruption);
// (b) a prototype-member collision shadows a class getter (e.g. `updateComplete`) or an
// HTMLElement accessor (e.g. `title`), so reading it returns the prop value instead of the real
// member.
describe('defineView — reserved-name input guard', () => {
  it('throws at definition time when a properties key collides with an internal instance field (connected)', () => {
    const tag = freshTag();
    expect(() =>
      defineView({
        tag,
        properties: { connected: false },
        state: () => ({}),
        template: () => html`<i></i>`,
      })
    ).toThrow(/collides with a reserved/);
  });

  it('throws at definition time when a props key collides with an internal instance field (renderTick)', () => {
    const tag = freshTag();
    expect(() =>
      defineView({
        tag,
        props: { renderTick: 0 },
        state: () => ({}),
        template: () => html`<i></i>`,
      })
    ).toThrow(/collides with a reserved/);
  });

  it('throws at definition time when a properties key collides with the updateComplete prototype getter', () => {
    const tag = freshTag();
    expect(() =>
      defineView({
        tag,
        properties: { updateComplete: null },
        state: () => ({}),
        template: () => html`<i></i>`,
      })
    ).toThrow(/collides with a reserved/);
  });

  it('throws at definition time when a props key collides with an HTMLElement member (title)', () => {
    const tag = freshTag();
    expect(() =>
      defineView({
        tag,
        props: { title: '' },
        state: () => ({}),
        template: () => html`<i></i>`,
      })
    ).toThrow(/collides with a reserved/);
  });

  it('throws at definition time when a properties key collides with the disposers field', () => {
    const tag = freshTag();
    expect(() =>
      defineView({
        tag,
        properties: { disposers: [] as unknown[] },
        state: () => ({}),
        template: () => html`<i></i>`,
      })
    ).toThrow(/collides with a reserved/);
  });

  it('does not reject an ordinary, non-reserved input name', () => {
    const tag = freshTag();
    expect(() =>
      defineView({
        tag,
        properties: { labels: [] as string[] },
        state: () => ({}),
        template: () => html`<i></i>`,
      })
    ).not.toThrow();
  });
});
