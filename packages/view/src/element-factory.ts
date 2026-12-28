// `elementFactory()`: the typed lit factory of a declared element (ADR-0041 §5), named after its tag.
// It returns the tag with the options set as properties and a listener per callback.
import { html, noChange, type ElementPart, type TemplateResult } from 'lit-html';
import { Directive, directive } from 'lit-html/directive.js';
import type { DeclaredElementClass } from './declared-element.js';
import { registeredTag } from './define-element.js';
import {
  resolveDeclaration,
  type AnyElementDeclaration,
  type ElementOptions,
  type FactoryOptions,
  type ResolvedDeclaration,
} from './element-declaration.js';
import { batch } from './signals.js';

type Callback = (...args: readonly unknown[]) => void;
type Options = Readonly<Record<string, unknown>>;

/** One event of one element: keeps its listener while the callback changes from render to render. */
class CallbackListener {
  callback: Callback | undefined;
  readonly #declaration: AnyElementDeclaration;
  readonly #element: Element;

  constructor(element: Element, declaration: AnyElementDeclaration) {
    this.#element = element;
    this.#declaration = declaration;
  }

  handleEvent(event: Event): void {
    const { callback } = this;
    if (callback === undefined) return;
    const { events, formValue } = this.#declaration;
    const isValue = event.type === 'input' || event.type === 'change';
    if (!isValue && events?.[event.type] === 'native') {
      batch(() => callback(event));
      return;
    }
    // The element fires these itself. One from an element inside it bubbles through it too.
    if (event.target !== this.#element) return;
    const argument = isValue
      ? Reflect.get(this.#element, formValue ?? 'value')
      : (event as CustomEvent<unknown>).detail;
    batch(() => callback(argument, event));
  }
}

class OptionsDirective extends Directive {
  readonly #listeners = new Map<string, CallbackListener>();
  #previous: Options = {};

  render(_definition: ResolvedDeclaration, _options: Options): typeof noChange {
    return noChange;
  }

  override update(
    { element }: ElementPart,
    [definition, options]: [ResolvedDeclaration, Options]
  ): typeof noChange {
    const previous = this.#previous;
    this.#previous = options;
    for (const name of Object.keys(previous)) {
      if (!(name in options)) this.#set(element, definition, name, undefined);
    }
    for (const [name, value] of Object.entries(options)) {
      // A current value is written on every render, which undoes an edit the host did not accept.
      const current =
        value !== undefined &&
        (definition.byName.get(name)?.fallback !== undefined ||
          definition.declaration.current?.includes(name) === true);
      if (current || !Object.is(previous[name], value)) this.#set(element, definition, name, value);
    }
    return noChange;
  }

  #set(element: Element, definition: ResolvedDeclaration, name: string, value: unknown): void {
    const event = definition.callbacks.get(name);
    if (event === undefined) {
      Reflect.set(element, name === 'class' ? 'rootClass' : name, value);
      return;
    }
    let listener = this.#listeners.get(event);
    if (listener === undefined) {
      listener = new CallbackListener(element, definition.declaration);
      this.#listeners.set(event, listener);
      element.addEventListener(event, listener);
    }
    listener.callback = value as Callback | undefined;
  }
}

const applyOptions = directive(OptionsDirective);

/** `<tag ${…}></tag>` per tag, or `<tag ${…}>${…}</tag>` where the children are the element's content.
 * Lit identifies a template by this array, so it is made once. */
const templates = new Map<string, TemplateStringsArray>();

function stringsFor(tag: string, content: boolean): TemplateStringsArray {
  let strings = templates.get(tag);
  if (strings === undefined) {
    const raw = `<${tag} |>${content ? '|' : ''}</${tag}>`.split('|');
    strings = Object.assign([...raw], { raw });
    templates.set(tag, strings);
  }
  return strings;
}

/**
 * The factory of a declared element: one options object in, a template of the tag out. The first call
 * registers the element as `tag(name)` unless it already has a tag.
 *
 * ```ts
 * export const meter = elementFactory(MeterElement, 'meter');
 * // meter({ label: 'Disk', value: 40, onChange: (value) => save(value) })
 * ```
 *
 * What follows the options is rendered inside the tag, for an element whose declaration says
 * `children: 'content'`. Any other element ignores it.
 */
export function elementFactory<D extends AnyElementDeclaration>(
  element: Pick<DeclaredElementClass<D>, 'declaration'> &
    (new () => HTMLElement & ElementOptions<D>),
  name: string
): (options: FactoryOptions<D>, ...children: readonly unknown[]) => TemplateResult {
  let definition: ResolvedDeclaration | undefined;
  return (options, ...children) => {
    definition ??= resolveDeclaration(element.declaration);
    const content = definition.declaration.children === 'content';
    return html(
      stringsFor(registeredTag(element, name), content),
      applyOptions(definition, options as Options),
      ...(content ? [children] : [])
    );
  };
}
