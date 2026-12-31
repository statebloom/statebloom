// The five variants of the element-cost scenario. Each renders one `<span>` with its text per item.
// The three element variants are driven through the DOM, as an element is: create it, set its
// property, insert it, and change it through the same property. The template function and React own
// their list, so a change goes through the list.
import { defineView, html, keyedRepeat, signal } from '@statebloom/view';
import { LitElement, html as litHtml } from 'lit';
import { createElement, memo } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';

export interface Item {
  readonly id: number;
  readonly label: string;
}

export interface Variant {
  /** The element whose children are the items. */
  readonly list: Element;
  mount(items: readonly Item[]): unknown;
  remove(): unknown;
  update(index: number, label: string): unknown;
}

type LabelElement = HTMLElement & { label: string };

/** A list of one element per item. `settled` is what says that an element has rendered. */
function elementPerItem<E extends LabelElement>(
  container: HTMLElement,
  create: () => E,
  settled: (element: E) => unknown
): Variant {
  let elements: E[] = [];
  return {
    list: container,
    mount(items) {
      const fragment = document.createDocumentFragment();
      elements = items.map((item) => {
        const element = create();
        element.label = item.label;
        fragment.append(element);
        return element;
      });
      container.append(fragment);
      // Elements render in the order they were connected, so the last one is done last.
      return settled(elements.at(-1) as E);
    },
    update(index, label) {
      const element = elements[index] as E;
      element.label = label;
      return settled(element);
    },
    remove() {
      elements = [];
      container.replaceChildren();
    },
  };
}

function defineViewVariant(container: HTMLElement): Variant {
  const View = defineView({
    tag: 'sb-cost-view',
    props: { label: '' },
    state: () => ({}),
    template: (_state, { label }) => html`<span>${label()}</span>`,
  });
  return elementPerItem(
    container,
    () => new View(),
    () => undefined
  );
}

class PlainItem extends HTMLElement {
  #label = '';
  #span: HTMLSpanElement | undefined;

  get label(): string {
    return this.#label;
  }

  set label(label: string) {
    this.#label = label;
    if (this.#span) this.#span.textContent = label;
  }

  connectedCallback(): void {
    if (this.#span) return;
    this.#span = document.createElement('span');
    this.#span.textContent = this.#label;
    this.append(this.#span);
  }
}

function htmlElementVariant(container: HTMLElement): Variant {
  customElements.define('sb-cost-plain', PlainItem);
  return elementPerItem(
    container,
    () => document.createElement('sb-cost-plain') as PlainItem,
    () => undefined
  );
}

const row = (item: Item) => html`<span>${item.label}</span>`;

function keyedRepeatVariant(container: HTMLElement): Variant {
  const items = signal<readonly Item[]>([]);
  const List = defineView({
    tag: 'sb-cost-list',
    state: () => ({}),
    template: () => html`${keyedRepeat(items(), (item) => item.id, row)}`,
  });
  const list = new List();
  list.className = 'items';
  container.append(list);
  return {
    list,
    mount: (next) => items.set(next),
    update(index, label) {
      const current = items.peek();
      items.set(current.with(index, { id: (current[index] as Item).id, label }));
    },
    remove: () => items.set([]),
  };
}

/** Lit's default, a shadow root per element. */
class LitItem extends LitElement {
  static override properties = { label: {} };
  declare label: string;

  override render() {
    return litHtml`<span>${this.label}</span>`;
  }
}

function litVariant(container: HTMLElement): Variant {
  customElements.define('sb-cost-lit', LitItem);
  return elementPerItem(
    container,
    () => document.createElement('sb-cost-lit') as LitItem,
    (element) => element.updateComplete
  );
}

const ReactItem = memo(function ReactItem({ label }: { label: string }) {
  return createElement('span', null, label);
});

function reactVariant(container: HTMLElement): Variant {
  const root = createRoot(container);
  let items: readonly Item[] = [];
  const render = (next: readonly Item[]) => {
    items = next;
    flushSync(() =>
      root.render(next.map(({ id, label }) => createElement(ReactItem, { key: id, label })))
    );
  };
  return {
    list: container,
    mount: render,
    update: (index, label) => render(items.with(index, { id: (items[index] as Item).id, label })),
    remove: () => render([]),
  };
}

/** By the names of `VARIANTS` (../config.mjs). Each call sets up one variant in `container`. */
export const variants: Record<string, (container: HTMLElement) => Variant> = {
  'define-view': defineViewVariant,
  'html-element': htmlElementVariant,
  'keyed-repeat': keyedRepeatVariant,
  lit: litVariant,
  react: reactVariant,
};
