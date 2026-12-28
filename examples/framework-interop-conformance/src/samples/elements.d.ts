// What TypeScript needs to know about the tags in React's and Solid's JSX. The packages declare each
// element on `HTMLElementTagNameMap`; these map that to JSX.
import type { ClassAttributes, HTMLAttributes } from 'react';
import type {} from '@statebloom/ui';
import type {} from '@statebloom/ui/forms';
import type {} from '@statebloom/view/overlays';
import type {} from '@statebloom/view/table';
import type {} from '@statebloom/view/virtual-list';

type Tag = Extract<keyof HTMLElementTagNameMap, `sb-${string}`>;
type Kebab<S extends string> = S extends `${infer Head}${infer Tail}`
  ? `${Head extends Lowercase<Head> ? Head : `-${Lowercase<Head>}`}${Kebab<Tail>}`
  : S;
type Own<E> = Omit<E, keyof HTMLElement>;
/** An element's options, under their property and their attribute names. */
type Options<E> = { [K in keyof Own<E> as K | Kebab<K & string>]?: Own<E>[K] };
type Listener<E, Ev extends Event> = (event: Ev & { readonly currentTarget: E }) => void;

type ReactProps<E> = Options<E> &
  Omit<HTMLAttributes<E>, keyof Options<E>> &
  ClassAttributes<E> & {
    // oxlint-disable-next-line typescript/no-explicit-any -- each event has a detail of its own
    [event: `on${string}-${string}`]: Listener<E, CustomEvent<any>> | undefined;
    'defer-hydration'?: boolean;
    onchange?: Listener<E, Event>;
    // `sb-callout` fires it: the one event of an element without a hyphen (ADR-0041 §5).
    ondismiss?: Listener<E, CustomEvent<null>>;
    oninput?: Listener<E, Event>;
  };
type ReactElements = { [T in Tag]: ReactProps<HTMLElementTagNameMap[T]> };

declare module 'react' {
  namespace JSX {
    // oxlint-disable-next-line typescript/no-empty-object-type -- module augmentation
    interface IntrinsicElements extends ReactElements {}
  }
}

type SolidElements = {
  [T in Tag]: Options<HTMLElementTagNameMap[T]> &
    import('solid-js').JSX.HTMLAttributes<HTMLElementTagNameMap[T]>;
};

declare module 'solid-js' {
  namespace JSX {
    // oxlint-disable-next-line typescript/no-empty-object-type -- module augmentation
    interface IntrinsicElements extends SolidElements {}
    interface ExplicitProperties {
      defaultValue: string;
    }
    interface ExplicitAttributes {
      'defer-hydration': string | undefined;
    }
    interface CustomEvents {
      'page-change': CustomEvent<{ page: number }>;
    }
  }
}
