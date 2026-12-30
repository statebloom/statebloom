// `defineView` returns a constructor typed from its definition: declared `props`/`properties` are
// typed properties of an instance, and a declared event's `detail` is typed in `addEventListener`.
// The type assertions are enforced by `tsc` (this package's tsconfig covers `src/**/*`, test files
// included): with an erased `CustomElementConstructor` return type, `el.label` and `event.detail`
// would be TS2339 and every `@ts-expect-error` below would be unused (TS2578). The runtime
// assertions keep the file a real test that exercises the same element.
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, freshTag, mountElement } from '@statebloom/testing';
import { html } from 'lit-html';
import { defineView, eventType } from './define-view.js';
import type { DefinedViewClass, ElementOf } from './index.js';

afterEach(() => {
  cleanup();
});

/** Compile-time equality: resolves to `true` only when `A` and `B` are mutually assignable. */
type Equals<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;

describe('defineView — the returned class is typed from the definition', () => {
  it('types declared inputs and event details on the element', () => {
    const Card = defineView({
      tag: freshTag('sb-typed-card'),
      props: { label: 'x', count: 0 },
      properties: { item: null as { id: string } | null },
      events: {
        'value-change': eventType<{ value: string }>(),
        'value-reset': eventType(),
      },
      state: (_inputs, host) => ({
        change: (value: string): boolean => host.emit('value-change', { value }),
        reset: (): boolean => host.emit('value-reset'),
      }),
      template: (state, { label }) =>
        html`<button @click=${() => state.change(label())}>${label()}</button>
          <i @click=${() => state.reset()}></i>`,
    });
    const el = new Card();

    const label: string = el.label;
    const count: number = el.count;
    el.item = { id: 'a' };
    // Never called: these exist so `tsc` proves the instance members are typed.
    const neverRun = (): void => {
      // @ts-expect-error — `count` is declared `number`.
      el.count = 'not a number';
      // @ts-expect-error — `item` is declared `{ id: string } | null`.
      el.item = { id: 1 };
      // @ts-expect-error — `missing` is not a declared input.
      void el.missing;
    };
    void neverRun;
    const details: string[] = [];
    el.addEventListener('value-change', (event) => {
      details.push(event.detail.value);
    });
    el.addEventListener('value-reset', (event) => {
      const detail: null = event.detail;
      details.push(String(detail));
    });
    // An undeclared name still resolves to the platform's own overloads.
    el.addEventListener('click', (event) => {
      const button: number = event.button;
      void button;
    });

    // `ElementOf` names the instance type for an `HTMLElementTagNameMap` augmentation.
    const same: Equals<ElementOf<typeof Card>, InstanceType<typeof Card>> = true;
    void same;
    // An existing `CustomElementConstructor` annotation still accepts the typed class.
    const erased: CustomElementConstructor = Card;
    const typed: DefinedViewClass = defineView({ state: () => ({}), template: () => html`` });

    mountElement(el, { parent: document.body });
    expect([label, count, el.item]).toEqual(['x', 0, { id: 'a' }]);
    el.querySelector('button')?.click();
    el.querySelector('i')?.click();
    expect(details).toEqual(['x', 'null']);
    expect(typeof erased).toBe('function');
    expect(typeof typed).toBe('function');
  });

  it('widens a literal prop default to its primitive, and keeps a declared union', () => {
    const Toggle = defineView({
      tag: freshTag('sb-typed-toggle'),
      props: {
        active: false,
        open: { default: true },
        label: 'x',
        count: 0,
        volume: { default: 50 },
        size: 'sm' as 'sm' | 'lg',
        tone: { default: 'info' as 'info' | 'warn' },
      },
      state: ({ active, open, label, count, volume, size, tone }) => {
        // The accessors `state()`/`template()` read resolve to the same types as the properties.
        const accessors: Equals<
          [
            ReturnType<typeof active>,
            ReturnType<typeof open>,
            ReturnType<typeof label>,
            ReturnType<typeof count>,
            ReturnType<typeof volume>,
            ReturnType<typeof size>,
            ReturnType<typeof tone>,
          ],
          [boolean, boolean, string, number, number, 'sm' | 'lg', 'info' | 'warn']
        > = true;
        return { accessors };
      },
      template: () => html``,
    });
    type Toggle = ElementOf<typeof Toggle>;
    const el = new Toggle();

    // The settable instance properties take any value of the default's primitive type.
    el.active = true;
    el.open = false;
    el.label = 'y';
    el.count = 1;
    el.volume = 75;
    const widened: Equals<
      [Toggle['active'], Toggle['open'], Toggle['label'], Toggle['count'], Toggle['volume']],
      [boolean, boolean, string, number, number]
    > = true;
    // A union default is the author's value set, not widened.
    const unions: Equals<[Toggle['size'], Toggle['tone']], ['sm' | 'lg', 'info' | 'warn']> = true;
    const neverRun = (): void => {
      // @ts-expect-error — `active` is `boolean`, not `string`.
      el.active = 'yes';
      // @ts-expect-error — `size` is `'sm' | 'lg'`.
      el.size = 'xl';
      // @ts-expect-error — `tone` is `'info' | 'warn'`.
      el.tone = 'error';
    };
    void [widened, unions, neverRun];

    mountElement(el, { parent: document.body });
    expect([el.active, el.open, el.label, el.count, el.volume]).toEqual([true, false, 'y', 1, 75]);
  });

  it('keeps a branded or template-literal prop default, widening only true literals', () => {
    type Brand = string & { readonly __brand: 1 };
    type NumBrand = number & { readonly __brand: 1 };
    type Slug = `a-${number}`;
    const Branded = defineView({
      tag: freshTag('sb-typed-branded'),
      props: {
        br: 'x' as Brand,
        nbr: 1 as NumBrand,
        slug: { default: 'a-1' as Slug },
        fixed: 'x' as const,
        mixed: 'a' as 'a' | Brand,
      },
      state: ({ br, nbr, slug, fixed }) => {
        const accessors: Equals<
          [
            ReturnType<typeof br>,
            ReturnType<typeof nbr>,
            ReturnType<typeof slug>,
            ReturnType<typeof fixed>,
          ],
          [Brand, NumBrand, Slug, string]
        > = true;
        return { accessors };
      },
      template: () => html``,
    });
    type Branded = ElementOf<typeof Branded>;
    const el = new Branded();

    // A brand or a template literal is not a literal: the declared type is kept, so a plain string
    // is rejected where the brand is required. A lone `as const` literal still widens.
    const kept: Equals<
      [Branded['br'], Branded['nbr'], Branded['slug'], Branded['fixed']],
      [Brand, NumBrand, Slug, string]
    > = true;
    el.br = 'y' as Brand;
    el.slug = 'a-2';
    el.fixed = 'y';
    // A union with a brand member is kept whole. The element type intersects the inferred props
    // with the inline-callback context's, which leaves unreduced `'a' & { __brand }` members, so
    // the check is mutual assignability rather than identity.
    const mixedOut: 'a' | Brand = el.mixed;
    el.mixed = 'a';
    el.mixed = 'z' as Brand;
    const neverRun = (): void => {
      // @ts-expect-error — `br` is the brand, not a bare `string`.
      el.br = 'y';
      // @ts-expect-error — `slug` is `` `a-${number}` ``, not a bare `string`.
      el.slug = 'b';
      // @ts-expect-error — `nbr` is the number brand, not a bare `number`.
      el.nbr = 2;
      // @ts-expect-error — `mixed` is `'a' | Brand`, not a bare `string`.
      el.mixed = 'b';
    };
    void [kept, mixedOut, neverRun];
    expect([el.br, el.slug, el.fixed, el.mixed]).toEqual(['y', 'a-2', 'y', 'z']);
  });

  it('types an inline validate, parse and stringify from the default', () => {
    const Inline = defineView({
      tag: freshTag('sb-typed-inline'),
      props: {
        n: {
          default: 5,
          validate: (v) => {
            const typed: Equals<typeof v, number> = true;
            return typed && v > 0;
          },
          parse: Number,
        },
        s: {
          default: 'a',
          validate: (v) => {
            const typed: Equals<typeof v, string> = true;
            return typed && v.length > 0;
          },
          parse: (raw) => raw.trim(),
        },
        b: {
          default: false,
          validate: (v) => {
            const typed: Equals<typeof v, boolean> = true;
            return typed && v === !v;
          },
          parse: (raw) => raw === 'on',
        },
        r: {
          default: 1,
          stringify: (v) => {
            const typed: Equals<typeof v, number> = true;
            return typed ? v.toFixed(1) : '';
          },
        },
      },
      state: () => ({}),
      template: () => html``,
    });
    const el = new Inline();
    const n: number = el.n;
    const s: string = el.s;
    const b: boolean = el.b;
    const sameNumber: Equals<typeof n, number> = true;
    const sameString: Equals<typeof s, string> = true;
    const sameBoolean: Equals<typeof b, boolean> = true;
    void [sameNumber, sameString, sameBoolean];
    expect([n, s, b]).toEqual([5, 'a', false]);
  });
});
