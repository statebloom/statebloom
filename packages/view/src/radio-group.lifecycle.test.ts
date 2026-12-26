// RadioGroupElement lifecycle: the authored `value` seeds the first connect only, so a re-insertion
// keeps a selection cleared with `value = ''`.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { defineRadioGroup, RadioElement, RadioGroupElement } from './radio-group.js';

beforeAll(() => {
  defineRadioGroup('zr');
});
afterEach(() => document.body.replaceChildren());

describe('radio-group re-insertion', () => {
  it('keeps a cleared selection and still honours the first authored value', () => {
    const el = document.createElement('zr-radio-group') as RadioGroupElement;
    el.setAttribute('value', 'a');
    el.innerHTML = '<zr-radio value="a">A</zr-radio><zr-radio value="b">B</zr-radio>';
    document.body.append(el);
    expect(el.value).toBe('a');
    el.value = '';
    expect(el.value).toBe('');

    const other = document.createElement('div');
    document.body.append(other);
    other.append(el);

    expect(el.value).toBe('');
    el.setAttribute('value', 'b');
    expect(el.value).toBe('b');
  });
});

// What `form.reset()` restores is the authored default. Moving the group must not replace it with
// the current choice, least of all when that default is "nothing selected".
describe('form.reset() after a re-insertion', () => {
  function mount(prepare?: (el: RadioGroupElement) => void) {
    const form = document.createElement('form');
    document.body.append(form);
    const el = document.createElement('zr-radio-group') as RadioGroupElement;
    el.setAttribute('name', 'plan');
    el.innerHTML = '<zr-radio value="a">A</zr-radio><zr-radio value="b">B</zr-radio>';
    prepare?.(el);
    form.append(el);
    const onChange = vi.fn();
    el.addEventListener('change', onChange);
    const radios = [...el.querySelectorAll<HTMLElement>('zr-radio')];
    return {
      el,
      form,
      move: () => form.append(el),
      onChange,
      pick: (index: number) => {
        radios[index]!.click();
        onChange.mockClear();
      },
      state: () => ({
        checked: radios.map((radio) => radio.getAttribute('aria-checked')),
        submitted: new FormData(form).getAll('plan'),
        tabStops: radios.map((radio) => radio.tabIndex),
        value: el.value,
      }),
    };
  }
  const none = { checked: ['false', 'false'], submitted: [], tabStops: [0, -1], value: '' };
  const a = { checked: ['true', 'false'], submitted: ['a'], tabStops: [0, -1], value: 'a' };
  const b = { checked: ['false', 'true'], submitted: ['b'], tabStops: [-1, 0], value: 'b' };

  it('clears a group that started empty, however often it moved', () => {
    const { form, move, onChange, pick, state } = mount();
    pick(1);
    move();
    move();
    expect(state()).toEqual(b);
    form.reset();
    expect(state()).toEqual(none);
    pick(0);
    move();
    form.reset();
    expect(state()).toEqual(none);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('ignores a value written after the first connect', () => {
    const { el, form, move, state } = mount();
    el.value = 'b';
    move();
    form.reset();
    expect(state()).toEqual(none);
  });

  it.each<[string, (el: RadioGroupElement) => void]>([
    ['a property set before the first connect', (el) => (el.value = 'a')],
    ['the authored attribute', (el) => el.setAttribute('value', 'a')],
  ])('restores %s', (_, prepare) => {
    const { form, move, pick, state } = mount(prepare);
    pick(1);
    move();
    form.reset();
    expect(state()).toEqual(a);
  });

  it('clears the group once the attribute was removed', () => {
    const { el, form, move, pick, state } = mount((it) => it.setAttribute('value', 'a'));
    el.removeAttribute('value');
    pick(1);
    move();
    form.reset();
    expect(state()).toEqual(none);
  });

  it('keeps the choice when the reset is cancelled', () => {
    const { form, move, pick, state } = mount();
    pick(1);
    move();
    form.addEventListener('reset', (event) => event.preventDefault());
    form.reset();
    expect(state()).toEqual(b);
  });
});

// A property set on the tag before its definition exists is an own data property that would shadow
// the prototype accessor after the in-place upgrade. One constructor can back only one tag and the
// `zr-*` tags are already defined, so each case registers fresh subclasses under a fresh prefix, in
// `defineRadioGroup`'s order.
describe('a property assigned before the tag is defined', () => {
  let prefixCount = 0;
  const freshPrefix = (): string => `zr-upgrade-${(prefixCount += 1)}`;
  function defineFresh(prefix: string): void {
    customElements.define(`${prefix}-radio-group`, class extends RadioGroupElement {});
    customElements.define(`${prefix}-radio`, class extends RadioElement {});
  }
  const checked = (el: HTMLElement, prefix: string): Array<string | null> =>
    [...el.querySelectorAll(`${prefix}-radio`)].map((radio) => radio.getAttribute('aria-checked'));

  // Narrow cast at the upgrade boundary: the element is a plain `HTMLElement` until `define`.
  function create(prefix: string): RadioGroupElement {
    const el = document.createElement(`${prefix}-radio-group`) as RadioGroupElement;
    el.setAttribute('value', 'a');
    el.innerHTML = `<${prefix}-radio value="a">A</${prefix}-radio><${prefix}-radio value="b">B</${prefix}-radio>`;
    return el;
  }

  it('a property assigned before the tag is defined takes effect after upgrade and later assignments still work', () => {
    const prefix = freshPrefix();
    const el = create(prefix);
    document.body.append(el);
    const onChange = vi.fn();
    el.addEventListener('change', onChange);
    el.value = 'b';

    defineFresh(prefix); // upgrades `el` in place

    expect(Object.hasOwn(el, 'value')).toBe(false);
    expect(el.value).toBe('b'); // wins over the `value` attribute
    expect(checked(el, prefix)).toEqual(['false', 'true']);
    el.value = 'a';
    expect(checked(el, prefix)).toEqual(['true', 'false']);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('an element upgraded while detached takes the property on its first connect', () => {
    const prefix = freshPrefix();
    const el = create(prefix);
    el.value = 'b';
    defineFresh(prefix);
    customElements.upgrade(el);

    document.body.append(el);

    expect(Object.hasOwn(el, 'value')).toBe(false);
    expect(checked(el, prefix)).toEqual(['false', 'true']);
    el.value = 'a';
    expect(checked(el, prefix)).toEqual(['true', 'false']);
  });
});
