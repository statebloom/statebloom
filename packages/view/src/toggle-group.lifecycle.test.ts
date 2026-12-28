// Lifecycle coverage for the Toggle/ToggleGroup: re-insertion keeps user state, and a re-keyed
// grouped toggle re-syncs against the group value.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { defineToggleGroup, ToggleElement, ToggleGroupElement } from './toggle-group.js';

beforeAll(() => {
  defineToggleGroup('zz');
});
afterEach(() => document.body.replaceChildren());

describe('re-insertion', () => {
  it('keeps a selection the user cleared', () => {
    const el = document.createElement('zz-toggle-group') as ToggleGroupElement;
    el.setAttribute('type', 'single');
    el.setAttribute('value', 'left');
    el.innerHTML = '<zz-toggle value="left">L</zz-toggle><zz-toggle value="right">R</zz-toggle>';
    const changes: string[] = [];
    el.addEventListener('change', (e) => changes.push((e.target as ToggleGroupElement).value));
    document.body.append(el);
    const left = el.querySelector<HTMLElement>('zz-toggle[value="left"]')!;
    expect(left.getAttribute('aria-pressed')).toBe('true'); // first connect honours it
    left.click();
    expect(el.value).toBe('');
    expect(changes).toEqual(['']);

    const other = document.createElement('div');
    document.body.append(other);
    other.append(el);

    expect(el.value).toBe('');
    expect(left.getAttribute('aria-pressed')).toBe('false');
    expect(changes).toEqual(['']);
  });

  it('a later setAttribute still wins', () => {
    const el = document.createElement('zz-toggle-group') as ToggleGroupElement;
    el.setAttribute('value', 'left');
    el.innerHTML = '<zz-toggle value="left">L</zz-toggle><zz-toggle value="right">R</zz-toggle>';
    document.body.append(el);
    el.querySelector<HTMLElement>('zz-toggle[value="left"]')!.click();
    el.setAttribute('value', 'right');
    expect(el.value).toBe('right');
    expect(
      el.querySelector<HTMLElement>('zz-toggle[value="right"]')!.getAttribute('aria-pressed')
    ).toBe('true');
  });
});

describe('a grouped toggle whose `value` attribute changes', () => {
  it('re-syncs aria-pressed and moves the tab stop', () => {
    const el = document.createElement('zz-toggle-group') as ToggleGroupElement;
    el.setAttribute('value', 'bold');
    el.innerHTML = '<zz-toggle value="bold">B</zz-toggle><zz-toggle value="italic">I</zz-toggle>';
    document.body.append(el);
    const [first, second] = [...el.querySelectorAll<HTMLElement>('zz-toggle')];
    expect(first!.getAttribute('aria-pressed')).toBe('true');
    expect(second!.getAttribute('aria-pressed')).toBe('false');

    first!.setAttribute('value', 'underline');
    second!.setAttribute('value', 'bold');

    expect(first!.getAttribute('aria-pressed')).toBe('false');
    expect(second!.getAttribute('aria-pressed')).toBe('true');
    expect(second!.getAttribute('tabindex')).toBe('0');
    expect(first!.getAttribute('tabindex')).toBe('-1');
  });
});

// A property set on the tag before its definition exists is an own data property that would shadow
// the prototype accessor after the in-place upgrade. One constructor can back only one tag and the
// `zz-*` tags are already defined, so each case registers fresh subclasses under a fresh prefix, in
// `defineToggleGroup`'s order.
describe('a property assigned before the tag is defined', () => {
  let prefixCount = 0;
  const freshPrefix = (): string => `zz-upgrade-${(prefixCount += 1)}`;
  function defineFresh(prefix: string): void {
    customElements.define(`${prefix}-toggle-group`, class extends ToggleGroupElement {});
    customElements.define(`${prefix}-toggle`, class extends ToggleElement {});
  }
  const pressed = (el: HTMLElement, prefix: string): Array<string | null> =>
    [...el.querySelectorAll(`${prefix}-toggle`)].map((t) => t.getAttribute('aria-pressed'));

  // Narrow cast at the upgrade boundary: the element is a plain `HTMLElement` until `define`.
  function createGroup(prefix: string, attrs: Record<string, string>): ToggleGroupElement {
    const el = document.createElement(`${prefix}-toggle-group`) as ToggleGroupElement;
    for (const [name, value] of Object.entries(attrs)) el.setAttribute(name, value);
    el.innerHTML = `<${prefix}-toggle value="left">L</${prefix}-toggle><${prefix}-toggle value="right">R</${prefix}-toggle>`;
    return el;
  }

  it('a property assigned before the tag is defined takes effect after upgrade and later assignments still work (`value`)', () => {
    const prefix = freshPrefix();
    const el = createGroup(prefix, { value: 'left' });
    document.body.append(el);
    const onChange = vi.fn();
    el.addEventListener('change', onChange);
    el.value = 'right';

    defineFresh(prefix); // upgrades `el` in place

    expect(Object.hasOwn(el, 'value')).toBe(false);
    expect(el.value).toBe('right'); // wins over the `value` attribute
    expect(pressed(el, prefix)).toEqual(['false', 'true']);
    el.value = 'left';
    expect(pressed(el, prefix)).toEqual(['true', 'false']);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('a property assigned before the tag is defined takes effect after upgrade and later assignments still work (`values`)', () => {
    const prefix = freshPrefix();
    const el = createGroup(prefix, { type: 'multiple', value: 'left' });
    document.body.append(el);
    const onChange = vi.fn();
    el.addEventListener('change', onChange);
    el.values = ['left', 'right'];

    defineFresh(prefix);

    expect(Object.hasOwn(el, 'values')).toBe(false);
    expect(el.values).toEqual(['left', 'right']);
    expect(pressed(el, prefix)).toEqual(['true', 'true']);
    el.values = ['right'];
    expect(pressed(el, prefix)).toEqual(['false', 'true']);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('a group upgraded while detached takes the property on its first connect', () => {
    const prefix = freshPrefix();
    const el = createGroup(prefix, { value: 'left' });
    el.value = 'right';
    defineFresh(prefix);
    customElements.upgrade(el);

    document.body.append(el);

    expect(Object.hasOwn(el, 'value')).toBe(false);
    expect(pressed(el, prefix)).toEqual(['false', 'true']);
    el.value = 'left';
    expect(pressed(el, prefix)).toEqual(['true', 'false']);
  });

  it('a property assigned before the tag is defined takes effect after upgrade and later assignments still work (standalone `ToggleElement.pressed`)', () => {
    const prefix = freshPrefix();
    const el = document.createElement(`${prefix}-toggle`) as ToggleElement;
    document.body.append(el);
    const onChange = vi.fn();
    el.addEventListener('change', onChange);
    el.pressed = true;

    defineFresh(prefix);

    expect(Object.hasOwn(el, 'pressed')).toBe(false);
    expect(el.pressed).toBe(true); // wins over the absent `pressed` attribute
    expect(el.getAttribute('aria-pressed')).toBe('true');
    el.pressed = false;
    expect(el.getAttribute('aria-pressed')).toBe('false');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('a grouped toggle drops a pre-definition `pressed` and reads through to the group', () => {
    const prefix = freshPrefix();
    const group = createGroup(prefix, { value: 'left' });
    document.body.append(group);
    const right = group.querySelector(`${prefix}-toggle[value="right"]`) as ToggleElement;
    right.pressed = true;

    defineFresh(prefix);

    // Grouped, `pressed` is a read-through onto the group's membership and its setter is a no-op.
    expect(Object.hasOwn(right, 'pressed')).toBe(false);
    expect(right.pressed).toBe(false);
    expect(pressed(group, prefix)).toEqual(['true', 'false']);
    group.value = 'right';
    expect(right.pressed).toBe(true);
    expect(pressed(group, prefix)).toEqual(['false', 'true']);
  });
});

describe('a standalone toggle', () => {
  const make = (attrs: Record<string, string> = {}): ToggleElement => {
    const el = document.createElement('zz-toggle') as ToggleElement;
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    return el;
  };

  it('keeps its pressed state across re-insertion', () => {
    const el = make();
    const onChange = vi.fn();
    el.addEventListener('change', onChange);
    document.body.append(el);
    el.click();
    expect(el.getAttribute('aria-pressed')).toBe('true');
    expect(onChange).toHaveBeenCalledTimes(1);

    const other = document.createElement('div');
    document.body.append(other);
    other.append(el);

    expect(el.pressed).toBe(true);
    expect(el.getAttribute('aria-pressed')).toBe('true');
    expect(onChange).toHaveBeenCalledTimes(1);

    // A later attribute write still flows through.
    el.setAttribute('pressed', '');
    el.removeAttribute('pressed');
    expect(el.getAttribute('aria-pressed')).toBe('false');
  });

  it('keeps a pressed state cleared by the user over a `pressed` attribute across re-insertion', () => {
    const el = make({ pressed: '' });
    document.body.append(el);
    expect(el.pressed).toBe(true);
    el.click();
    const other = document.createElement('div');
    document.body.append(other);
    other.append(el);
    expect(el.pressed).toBe(false);
    expect(el.getAttribute('aria-pressed')).toBe('false');
  });

  it('`.pressed = true` before first connect is honoured', () => {
    const el = make();
    const onChange = vi.fn();
    el.addEventListener('change', onChange);
    el.pressed = true;
    document.body.append(el);
    expect(el.pressed).toBe(true);
    expect(el.getAttribute('aria-pressed')).toBe('true');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('`.pressed = false` before first connect wins over a `pressed` attribute', () => {
    const el = make({ pressed: '' });
    el.pressed = false;
    document.body.append(el);
    expect(el.pressed).toBe(false);
    expect(el.getAttribute('aria-pressed')).toBe('false');
  });

  it('seeds from the `pressed` attribute on first connect without emitting change', () => {
    const el = make({ pressed: '' });
    const onChange = vi.fn();
    el.addEventListener('change', onChange);
    document.body.append(el);
    expect(el.getAttribute('aria-pressed')).toBe('true');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('leaves `disabled` unaffected by re-insertion', () => {
    const el = make({ disabled: '', pressed: '' });
    document.body.append(el);
    const other = document.createElement('div');
    document.body.append(other);
    other.append(el);
    expect(el.getAttribute('tabindex')).toBe('-1');
    expect(el.getAttribute('aria-pressed')).toBe('true');
    el.click();
    expect(el.getAttribute('aria-pressed')).toBe('true');
  });

  it('a toggle moved from a group to standalone seeds from the attribute', () => {
    const group = document.createElement('zz-toggle-group') as ToggleGroupElement;
    group.setAttribute('value', 'a');
    group.innerHTML = '<zz-toggle value="a">A</zz-toggle>';
    document.body.append(group);
    const el = group.querySelector<ToggleElement>('zz-toggle')!;
    expect(el.pressed).toBe(true); // grouped: from the group
    expect(el.hasAttribute('pressed')).toBe(false);

    const onChange = vi.fn();
    el.addEventListener('change', onChange);
    document.body.append(el); // leaves the group, now standalone

    expect(el.pressed).toBe(false);
    expect(el.getAttribute('aria-pressed')).toBe('false');
    expect(onChange).not.toHaveBeenCalled();
  });
});
