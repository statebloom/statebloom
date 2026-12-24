import { html, LitElement, nothing, type TemplateResult } from 'lit';
import { repeat } from 'lit/directives/repeat.js';
import {
  attributesOf,
  type ComponentHandle,
  type ComponentInputs,
  type ComponentMountOptions,
  type ElementNode,
  fill,
  type HostNode,
} from '../types.js';

const HOST_TAG = 'sb-lit-component-host';

/** The bindings of one start tag: `name=${v}`, `.name=${v}` and `@name=${fn}`, whose names are data here
 * and literal text in an adopter's template. */
type Bindings = ReadonlyArray<readonly [name: string, value: unknown]>;

/**
 * `<tag name=${v} …>${content}</tag>`. Lit identifies a template by its strings array, so one is made
 * per tag and list of names, and reused by every render. An element without children gets no hole for
 * them: what is inside it is then its own, and Lit would clear a hole.
 */
const templates = new Map<string, TemplateStringsArray>();
function element(tag: string, bindings: Bindings, content: readonly unknown[]): TemplateResult {
  const empty = content.length === 0;
  const key = [empty, tag, ...bindings.map(([name]) => name)].join(' ');
  let strings = templates.get(key);
  if (strings === undefined) {
    const names = bindings.map(([name]) => ` ${name}=`);
    const raw = [...names, ...(empty ? [`></${tag}>`] : ['>', `</${tag}>`])];
    raw[0] = `<${tag}${raw[0]}`;
    strings = Object.assign([...raw], { raw });
    templates.set(key, strings);
  }
  return html(strings, ...bindings.map(([, value]) => value), ...(empty ? [] : [content]));
}

const attributeBindings = (attributes: Readonly<Record<string, string | true>>): Bindings =>
  Object.entries(attributes).map(([name, value]) => [name, value === true ? '' : value]);

class LitComponentHost extends LitElement {
  static override properties = { inputs: { state: true } };

  // `declare`, for the reason in ../../hosts/lit-host.ts.
  declare inputs: ComponentInputs;
  options!: ComponentMountOptions;

  protected override createRenderRoot(): HTMLElement {
    return this;
  }

  protected override render(): TemplateResult {
    const { children, events, onEvent, tag } = this.options;
    const { attributes, properties } = this.inputs;
    return element(
      tag,
      [
        ...attributeBindings(attributes),
        ...Object.entries(properties).map(([name, value]) => [`.${name}`, value] as const),
        ...events.map((name) => [`@${name}`, onEvent] as const),
      ],
      this.#all(children, '')
    );
  }

  #all(nodes: readonly HostNode[], item: string): unknown[] {
    return nodes.map((node) =>
      'each' in node
        ? repeat(
            this.inputs.items,
            (each) => each,
            (each) => this.#one(node.each, each)
          )
        : this.#one(node, item)
    );
  }

  #one(node: ElementNode, item: string): TemplateResult {
    return element(node.tag, attributeBindings(attributesOf(node, item)), [
      node.text === undefined ? nothing : fill(node.text, item),
      ...this.#all(node.children ?? [], item),
    ]);
  }
}

export async function mountLitComponent(
  container: HTMLElement,
  options: ComponentMountOptions
): Promise<ComponentHandle> {
  if (customElements.get(HOST_TAG) === undefined) customElements.define(HOST_TAG, LitComponentHost);
  const host = document.createElement(HOST_TAG) as LitComponentHost;
  host.options = options;
  host.inputs = options.initial;
  container.append(host);
  const drive = async (action: () => Promise<void> | void): Promise<void> => {
    await action();
    await host.updateComplete;
  };
  await host.updateComplete;
  return {
    element: () => host.firstElementChild as HTMLElement | null,
    interact: drive,
    unmount: () => drive(() => host.remove()),
    update: (inputs) =>
      drive(() => {
        host.inputs = inputs;
      }),
  };
}
