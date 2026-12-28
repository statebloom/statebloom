// What a declaration gives an element: options as attributes and properties, one render per task, the
// two forms around an author's control, and the coded diagnostics. The elements are in
// `declared-element.test.support.ts`.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { html } from 'lit-html';
import { declaredElement } from './declared-element.js';
import {
  field,
  FieldElement,
  fieldDeclaration,
  RangeElement,
  setLocale,
} from './declared-element.test.support.js';
import { defineElement } from './define-element.js';
import { capture, type DiagnosticEvent } from './diagnostics.js';
import { declareElement, type ElementOptions, type FactoryOptions } from './element-declaration.js';
import { render } from './render.js';

/** The end of this task, when every microtask and mutation observer has run. No clock is involved. */
function task(): Promise<void> {
  const { promise, resolve } = Promise.withResolvers<void>();
  setTimeout(resolve, 0);
  return promise;
}
const early = document.createElement('zz-field') as FieldElement;

let diagnostics: { readonly events: readonly DiagnosticEvent[]; stop(): void };
const codes = (): string[] => diagnostics.events.map((event) => event.code);

beforeAll(() => {
  // As a framework writes them while the module is still loading.
  early.setAttribute('size', 'sm');
  early.setAttribute('label', 'Markup');
  Object.assign(early, { disabled: true, label: 'Script', rows: 5 });
  document.body.append(early);
  defineElement('zz-field', FieldElement);
  defineElement('zz-range', RangeElement);
});
beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  diagnostics = capture();
});
afterEach(() => {
  diagnostics.stop();
  vi.restoreAllMocks();
  document.body.replaceChildren();
  setLocale({ missing: 'Fill this in.' });
});

function mount<E extends HTMLElement = FieldElement>(markup: string): E {
  const host = document.createElement('div');
  host.innerHTML = markup;
  document.body.append(host);
  return host.querySelector<E>('zz-field, zz-range')!;
}
const input = (element: Element): HTMLInputElement => element.querySelector('input')!;

describe('options', () => {
  it('replays properties written before the upgrade over the older attributes', () => {
    document.body.append(early);
    expect([early.label, early.size, early.rows]).toEqual(['Script', 'sm', 5]);
    expect(early.hasAttribute('disabled')).toBe(true);
    early.label = 'Later';
    expect(early.label).toBe('Later');
  });

  it('leaves an attribute alone that the host wrote after a property from before the upgrade', () => {
    const template = document.createElement('template');
    template.innerHTML = '<zz-field defer-hydration></zz-field>';
    const element = template.content.firstElementChild as FieldElement; // not upgraded in there
    element.disabled = true;
    document.body.append(element);
    element.setAttribute('disabled', 'disabled');
    element.removeAttribute('defer-hydration');
    expect([element.renders, element.getAttribute('disabled')]).toEqual([1, 'disabled']);
  });

  it('keeps an empty number apart from one that was never set', () => {
    const element = mount('<zz-field amount="5"></zz-field>');
    expect([element.amount, element.defaultAmount]).toEqual([5, 5]);
    element.amount = null;
    expect([element.amount, element.defaultAmount]).toEqual([null, 5]);
    element.amount = undefined as never;
    expect(element.amount).toBe(5);
    Object.assign(element, { amount: '' });
    expect(element.amount).toBeNull();
    element.formResetCallback();
    expect(element.amount).toBe(5);
    expect(mount('<zz-field amount=""></zz-field>').amount).toBeNull();
  });

  it.each(['', '  '])('reads an empty number (%j) as an absent attribute', async (empty) => {
    const element = mount(`<zz-field label="A" rows="${empty}" maxlength="${empty}"></zz-field>`);
    await task();
    expect([element.rows, element.maxLength]).toEqual([3, undefined]);
    expect(input(element).hasAttribute('maxlength')).toBe(false);
    element.setAttribute('rows', '0');
    expect(element.rows).toBe(0);
    expect(codes()).toEqual([]);
  });

  it('is typed from the declaration', () => {
    type Equals<A, B> =
      (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
    type Options = ElementOptions<typeof fieldDeclaration>;
    const types: [
      Equals<Options['size'], 'md' | 'sm'>,
      Equals<Options['align'], 'end' | 'start' | undefined>,
      Equals<Options['maxLength'], number | undefined>,
      Equals<Options['defaultValue'], string>,
      Equals<Options['amount'], number | null>,
      Equals<FieldElement['items'], readonly string[]>,
    ] = [true, true, true, true, true, true];
    const options: FactoryOptions<typeof fieldDeclaration> = {
      class: 'mine',
      onInput: (value) => value.toUpperCase(),
      onItemPick: ({ item }) => item.toUpperCase(),
    };
    // @ts-expect-error -- not one of the choices
    const wrong: FactoryOptions<typeof fieldDeclaration> = { size: 'lg' };
    expect([types, options, wrong]).toHaveLength(3);
  });

  it('reads each kind of attribute, and the default when it goes', () => {
    const element = mount(
      '<zz-field size="sm" rows="7" maxlength="4" inputmode="numeric" invalid>'
    );
    expect([element.size, element.rows, element.maxLength]).toEqual(['sm', 7, 4]);
    expect([element.inputMode, element.invalid, element.align]).toEqual([
      'numeric',
      true,
      undefined,
    ]);
    for (const name of ['size', 'rows', 'maxlength', 'invalid']) element.removeAttribute(name);
    expect([element.size, element.rows, element.maxLength, element.invalid]).toEqual([
      'md',
      3,
      undefined,
      false,
    ]);
  });

  it('gives the default and a diagnostic for a value it cannot hold', () => {
    const element = mount('<zz-field size="huge" rows="many" align="middle" label="A">');
    expect([element.size, element.rows, element.align]).toEqual(['md', 3, undefined]);
    expect(codes()).toEqual(['SB302', 'SB302', 'SB302']);
    expect(diagnostics.events[0]!.message).toContain('expected "sm", "md"');
    (element as { size: unknown }).size = 'huge';
    expect(element.size).toBe('md');
    expect(codes()).toHaveLength(4);
  });

  it('takes from a property what the attribute would have given, and clears on null', () => {
    const element = mount('<zz-field label="A">');
    Object.assign(element, { maxLength: '12', rows: '9' });
    expect([element.maxLength, element.rows]).toEqual([12, 9]);
    Object.assign(element, { label: null, maxLength: null, size: '' });
    expect([element.label, element.maxLength, element.size]).toEqual([undefined, undefined, 'md']);
    expect(codes()).toEqual([]);
  });

  it('reflects only what the declaration says', () => {
    const element = mount('<zz-field label="A">');
    element.name = 'city';
    element.disabled = true;
    element.size = 'sm';
    expect(element.getAttributeNames().sort()).toEqual(['class', 'disabled', 'label', 'name']);
    element.name = undefined;
    element.disabled = false;
    expect(element.getAttributeNames().sort()).toEqual(['class', 'label']);
    expect(element.name).toBeUndefined();
  });

  it('takes rich content through the property of a text option', async () => {
    const element = mount('<zz-field label="A" hint="Plain">');
    expect(element.querySelector('i')!.textContent).toBe('Plain');
    element.hint = html`<em>Rich</em>`;
    await element.updateComplete;
    expect(element.querySelector('i > em')!.textContent).toBe('Rich');
  });

  it('rejects a declaration that contradicts itself', () => {
    const build = (declaration: Parameters<typeof declareElement>[0]) => () =>
      declaredElement(declareElement(declaration));
    expect(build({ properties: { a: 1 }, props: { a: '' } })).toThrow('[SB305]');
    expect(build({ props: { a: '', b: { attribute: 'a', default: '' } } })).toThrow('[SB304]');
    expect(build({ props: { title: '' } })).toThrow('"title" is a member of HTMLElement');
    expect(build({ props: { a: { attribute: 'b' } } })).toThrow('needs a `default` or a `type`');
  });
});

describe('rendering', () => {
  it('renders at once on connect, then once per task, and reads back in between', async () => {
    const element = mount('<zz-field label="A">');
    expect(element.renders).toBe(1);
    expect(input(element)).not.toBeNull();
    element.size = 'sm';
    element.label = 'B';
    element.setAttribute('rows', '4');
    expect([element.size, element.label, element.rows]).toEqual(['sm', 'B', 4]);
    expect(element.changes.slice(-3)).toEqual(['size', 'label', 'rows']);
    expect(element.renders).toBe(1);
    await element.updateComplete;
    expect(element.renders).toBe(2);
    expect(element.querySelector('b')!.textContent).toBe('B');
    element.label = 'B';
    await element.updateComplete;
    expect(element.renders).toBe(2);
  });

  it('renders what is pending before it takes focus', () => {
    const element = mount('<zz-field label="A" disabled>');
    element.disabled = false;
    element.focus();
    expect(document.activeElement).toBe(input(element));
  });

  it('keeps its nodes over a move, and applies what was set while it was out', () => {
    const element = mount('<zz-field label="A">');
    const control = input(element);
    element.remove();
    element.label = 'B';
    document.body.append(element);
    expect(input(element)).toBe(control);
    expect(element.querySelector('b')!.textContent).toBe('B');
  });

  it('uses its messages: the source, a change of it, and an override', async () => {
    const element = mount('<zz-field label="A">');
    expect(input(element).placeholder).toBe('Fill this in.');
    setLocale({ missing: 'Ausfüllen.' });
    await element.updateComplete;
    expect(input(element).placeholder).toBe('Ausfüllen.');
    element.messages = { missing: 'City?' };
    await element.updateComplete;
    expect(input(element).placeholder).toBe('City?');
  });

  it('passes on the class, the test id and the attributes of the tag it names', async () => {
    const element = mount('<zz-field label="A" root-class="wide" test-id="t" form="f">');
    const control = input(element);
    expect([control.className, control.dataset['testid'], control.getAttribute('form')]).toEqual([
      'field field-md wide',
      't',
      'f',
    ]);
    element.setAttribute('form', 'g');
    await element.updateComplete;
    expect(control.getAttribute('form')).toBe('g');
  });

  it('adds its display to the classes of the host, unless the tag is hidden', () => {
    const element = mount('<zz-field label="A" class="mine">');
    expect(element.className).toBe('mine contents');
    element.className = 'other';
    expect(element.className).toBe('other contents');
    element.hidden = true;
    expect(element.className).toBe('other');
    element.hidden = false;
    expect(element.className).toBe('other contents');
  });

  it('does nothing until `defer-hydration` goes', () => {
    const element = mount('<zz-field label="A" defer-hydration><input class="mine"></zz-field>');
    element.size = 'sm';
    expect(element.outerHTML).toBe(
      '<zz-field label="A" defer-hydration=""><input class="mine"></zz-field>'
    );
    element.removeAttribute('defer-hydration');
    expect(input(element).className).toBe('mine field field-sm');
  });
});

describe('a current value and its default', () => {
  it('shows the default until the value is written, and again after a reset', async () => {
    const element = mount('<form><zz-field name="n" label="A" value="first"></zz-field></form>');
    const form = element.closest('form')!;
    expect([element.value, element.defaultValue]).toEqual(['first', 'first']);
    element.defaultValue = 'second';
    expect(element.value).toBe('second');
    element.value = 'typed';
    element.setAttribute('value', 'third');
    expect([element.value, element.defaultValue]).toEqual(['typed', 'third']);
    await element.updateComplete;
    expect(new FormData(form).get('n')).toBe('typed');
    form.reset();
    expect(element.value).toBe('third');
    await element.updateComplete;
    expect(input(element).value).toBe('third');
  });

  it('constrains a value when it is read, whatever the order of the writes', () => {
    const element = mount<RangeElement>('<zz-range value="250">');
    expect(element.value).toBe(100);
    element.max = 300;
    expect(element.value).toBe(250);
  });

  it('takes a pair from two attributes, and the default when the pair does not fit', () => {
    const element = mount<RangeElement>(
      '<zz-range mode="range" value-lower="5" value-upper="250">'
    );
    expect([element.value, element.defaultValue]).toEqual([
      [5, 100],
      [5, 250],
    ]);
    element.removeAttribute('value-upper');
    expect(element.value).toBe(0);
    element.value = [1, 2];
    element.mode = 'single';
    expect(element.value).toBe(0);
  });
});

describe('required options', () => {
  it('renders nothing and reports the names once', async () => {
    const element = mount<RangeElement>('<zz-range>');
    expect(element.textContent).toBe('');
    await task();
    element.max = 5;
    await task();
    expect(codes()).toEqual(['SB309']);
    expect(diagnostics.events[0]!.message).toContain('"heading" is required');
    element.heading = 'Load';
    await element.updateComplete;
    expect(element.querySelector('h2')!.textContent).toBe('Load');
    element.heading = undefined;
    await task();
    expect(element.textContent).toBe('');
    expect(codes()).toEqual(['SB309']);
  });

  it('reports nothing when the host sets them in the task that added the element', async () => {
    const element = mount<RangeElement>('<zz-range>');
    element.heading = 'Load';
    await task();
    expect(codes()).toEqual([]);
  });
});

describe('an authored control', () => {
  const authored = '<label>City <input class="mine" aria-describedby="note"></label>';

  it('gets its additions beside what the author wrote', () => {
    const element = mount(`<zz-field hint="Help" invalid>${authored}</zz-field>`);
    const control = input(element);
    expect(control.className).toBe('mine field field-md');
    expect(control.getAttribute('aria-describedby')).toBe('note hint');
    expect(control.getAttribute('role')).toBe('searchbox');
    expect(control.getAttribute('aria-invalid')).toBe('true');
    expect(control.hasAttribute('data-invalid')).toBe(true);
    expect(element.querySelector('label')!.className).toBe('field-label');
    expect(element.lastElementChild!.id).toBe('hint');
  });

  it('puts them back when the host rewrites the attributes, and takes back only its own', async () => {
    const element = mount(`<zz-field hint="Help">${authored}</zz-field>`);
    const control = input(element);
    control.className = 'yours';
    control.setAttribute('aria-describedby', 'other');
    await task();
    expect(control.className).toBe('yours field field-md');
    expect(control.getAttribute('aria-describedby')).toBe('other hint');
    element.size = 'sm';
    element.hint = undefined;
    await element.updateComplete;
    expect(control.className).toBe('yours field field-sm');
    expect(control.getAttribute('aria-describedby')).toBe('other');
    expect(element.querySelector('#hint')).toBeNull();
  });

  it('lets the author win on any other attribute, also later', async () => {
    const element = mount('<zz-field invalid><input aria-invalid="false"></zz-field>');
    const control = input(element);
    expect(control.getAttribute('aria-invalid')).toBe('false');
    expect(control.hasAttribute('data-invalid')).toBe(false);
    control.removeAttribute('aria-invalid');
    await task();
    expect(control.getAttribute('aria-invalid')).toBe('true');
    control.setAttribute('aria-invalid', 'true'); // now the author's
    await task();
    element.invalid = false;
    await element.updateComplete;
    expect(control.getAttribute('aria-invalid')).toBe('true');
    expect(control.hasAttribute('data-invalid')).toBe(true);
  });

  it('keeps its own nodes last and never touches the children of the host', async () => {
    const element = mount(`<zz-field hint="Help">${authored}</zz-field>`);
    const label = element.querySelector('label')!;
    const late = document.createElement('small');
    element.append(late);
    await task();
    expect([...element.children].map((node) => node.localName)).toEqual(['label', 'small', 'p']);
    late.remove();
    label.firstChild!.nodeValue = 'Town ';
    await task();
    expect(element.firstElementChild).toBe(label);
    expect(label.textContent).toBe('Town ');
  });

  it('sets up a replaced control and leaves the old one as it was written', async () => {
    const element = mount('<zz-field><input class="mine"></zz-field>');
    const old = input(element);
    const next = document.createElement('input');
    old.replaceWith(next);
    await task();
    expect(next.className).toBe('field field-md');
    expect(old.outerHTML).toBe('<input class="mine">');
  });

  it('takes over from the attribute form when the control arrives later, and gives back', async () => {
    const element = mount('<zz-field label="A">');
    const own = input(element);
    const control = document.createElement('input');
    element.append(control);
    await task();
    expect(own.isConnected).toBe(false);
    expect(control.className).toBe('field field-md');
    control.remove();
    await task();
    expect(input(element)).not.toBeNull();
    expect(control.className).toBe('');
  });

  it('reads and writes the value of the control, and submits nothing itself', async () => {
    const element = mount(
      '<form><zz-field name="tag"><input name="own" value="first"></zz-field></form>'
    );
    const control = input(element);
    expect([element.value, element.defaultValue]).toEqual(['first', 'first']);
    await userEvent.fill(control, 'typed');
    expect(element.value).toBe('typed');
    element.value = 'written';
    expect(control.value).toBe('written');
    expect([...new FormData(element.closest('form')!)]).toEqual([['own', 'written']]);
  });

  it('hands over a value the host wrote before the control was there', async () => {
    const element = document.createElement('zz-field') as FieldElement;
    element.defaultValue = 'start';
    element.append(document.createElement('input'));
    document.body.append(element);
    expect(input(element).value).toBe('start');
  });

  it('reads and writes the other options of the control on it too', async () => {
    const element = document.createElement('zz-field') as FieldElement;
    element.name = 'early';
    document.body.append(element);
    element.disabled = true;
    const control = document.createElement('input');
    element.append(control);
    await task();
    expect([control.name, control.disabled]).toEqual(['early', true]);
    expect(element.hasAttribute('disabled')).toBe(false);
    element.disabled = false;
    control.name = 'late';
    expect([element.name, element.disabled, control.disabled]).toEqual(['late', false, false]);
    expect(codes()).toEqual([]);
  });

  it.each(['', 'disabled', 'true'])(
    'leaves a boolean attribute of the tag as the host wrote it (%j) (#861)',
    async (text) => {
      const element = mount(`<zz-field disabled="${text}"><input aria-label="City"></zz-field>`);
      await task();
      expect([element.getAttribute('disabled'), input(element).disabled]).toEqual([text, false]);
      expect(codes()).toEqual(['SB311']);

      const rendered = mount(`<zz-field disabled="${text}" label="L"></zz-field>`);
      expect([rendered.getAttribute('disabled'), rendered.disabled]).toEqual([text, true]);
      document.body.append(rendered); // a move
      expect([rendered.getAttribute('disabled'), rendered.disabled]).toEqual([text, true]);
    }
  );

  it('is found at the end of a shadow tree once a node follows the host, while the page loads', async () => {
    vi.spyOn(document, 'readyState', 'get').mockReturnValue('loading');
    const host = document.createElement('div');
    document.body.append(host);
    const element = document.createElement('zz-field') as FieldElement;
    host.attachShadow({ mode: 'open' }).append(element);
    const control = document.createElement('input');
    control.setAttribute('aria-label', 'City');
    element.append(control);
    expect(element.renders).toBe(0); // the parser may still be in the host
    document.body.append(document.createElement('p'));
    await Promise.resolve();
    expect([element.renders, control.className]).toEqual([1, 'field field-md']);
  });

  it('stays inactive with a `defer-hydration` it gained while waiting for the parser', async () => {
    vi.spyOn(document, 'readyState', 'get').mockReturnValue('loading');
    const element = document.createElement('zz-field') as FieldElement;
    document.body.append(element);
    element.setAttribute('defer-hydration', '');
    document.body.append(document.createElement('p'));
    await Promise.resolve();
    expect(element.renders).toBe(0);
    element.removeAttribute('defer-hydration');
    expect(element.renders).toBe(1);
  });

  it('reports options that belong to the control, and a role it cannot work with', async () => {
    mount('<zz-field name="n" value="v"><input role="textbox" aria-label="City"></zz-field>');
    await task();
    expect(codes()).toEqual(['SB311', 'SB406']);
    expect(diagnostics.events[0]!.message).toContain('"name", "value"');
  });
});

describe('children it cannot use', () => {
  it('stay in place and are reported with both forms', async () => {
    const element = mount('<zz-field label="A">City</zz-field>');
    expect(element.firstChild!.nodeValue).toBe('City');
    await task();
    expect(codes()).toEqual(['SB310']);
    expect(diagnostics.events[0]!.message).toContain(
      '<zz-field><label>City <input /></label></zz-field> or <zz-field label="City"></zz-field>'
    );
  });

  it('are not reported when a control follows in the same task', async () => {
    const element = mount('<zz-field>');
    const input = document.createElement('input');
    input.setAttribute('aria-label', 'City');
    element.append('City ', input);
    await task();
    expect(codes()).toEqual([]);
  });

  it('survive the element rendering nothing, wherever they are', async () => {
    const element = mount<RangeElement>('<zz-range>before</zz-range>');
    element.heading = 'Load';
    await element.updateComplete;
    element.append('after');
    element.heading = undefined;
    await element.updateComplete;
    expect(element.textContent).toBe('beforeafter');
  });
});

describe('a label outside the element', () => {
  it('names the control and passes on its click, once', async () => {
    const element = mount('<label for="city">City</label><zz-field id="city"></zz-field>');
    const control = input(element);
    await task();
    expect(control.getAttribute('aria-label')).toBe('City');
    const heard = vi.fn();
    element.addEventListener('click', heard);
    await userEvent.click(document.querySelector('label')!);
    expect(document.activeElement).toBe(control);
    expect(heard).toHaveBeenCalledTimes(1);
    document.querySelector('label')!.firstChild!.nodeValue = 'Town';
    await task();
    expect(control.getAttribute('aria-label')).toBe('Town');
  });

  it('is referred to by its id, and may come later or wrap the element', async () => {
    const element = mount('<zz-field id="city"></zz-field>');
    const label = document.createElement('label');
    label.htmlFor = 'city';
    label.id = 'city-label';
    element.after(label);
    await task();
    expect(input(element).getAttribute('aria-labelledby')).toBe('city-label');
    const wrapped = mount('<label>Road <zz-field hint="Help"></zz-field></label>');
    expect(input(wrapped).getAttribute('aria-label')).toBe('Road');
  });
});

describe('elementFactory()', () => {
  it('renders the tag, reports with the value, and drops options that are gone', async () => {
    const host = document.createElement('div');
    document.body.append(host);
    const onInput = vi.fn();
    const onItemPick = vi.fn();
    render(field({ class: 'wide', label: 'A', onInput, onItemPick, size: 'sm' }), host);
    const element = host.querySelector<FieldElement>('zz-field')!;
    expect(input(element).className).toBe('field field-sm wide');
    await userEvent.fill(input(element), 'x');
    element.pick('one');
    expect(onInput).toHaveBeenCalledExactlyOnceWith('x', expect.any(Event));
    expect(onItemPick).toHaveBeenCalledExactlyOnceWith({ item: 'one' }, expect.any(CustomEvent));
    render(field({ label: 'B' }), host);
    expect(host.querySelector('zz-field')).toBe(element);
    expect([element.label, element.size, element.rootClass]).toEqual(['B', 'md', undefined]);
    await element.updateComplete;
    await userEvent.fill(input(element), 'xy');
    expect(onInput).toHaveBeenCalledTimes(1);
  });

  it('writes a given value on every render, and leaves an edit alone without one', () => {
    const host = document.createElement('div');
    document.body.append(host);
    render(field({ label: 'A', value: 'kept' }), host);
    const element = host.querySelector<FieldElement>('zz-field')!;
    element.type('edit');
    render(field({ label: 'A', value: 'kept' }), host);
    expect(element.value).toBe('kept');
    render(field({ defaultValue: 'start', label: 'A' }), host);
    expect(element.value).toBe('start');
    element.type('edit');
    render(field({ defaultValue: 'start', label: 'A' }), host);
    expect(element.value).toBe('edit');
  });
});
