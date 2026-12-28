// The cost of a highlight move and of a pick in a multiple select with many selected options, and the
// trigger label it must keep right.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { defineSelect, type SelectElement } from './select.js';
import { shownText } from './select.test.support.js';

beforeAll(() => {
  defineSelect();
});

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

function press(target: Element, key: string): void {
  target.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key }));
}

interface Mounted {
  readonly el: SelectElement;
  readonly options: HTMLElement[];
  readonly trigger: HTMLElement;
}

function mount(markup: string): Mounted {
  document.body.innerHTML = markup;
  return parts(document.querySelector<SelectElement>('sb-select')!);
}

function parts(el: SelectElement): Mounted {
  return {
    el,
    options: [...el.querySelectorAll<HTMLElement>('sb-select-item')],
    trigger: el.querySelector<HTMLElement>('sb-select-trigger')!,
  };
}

describe('a multiple select with many selected options', () => {
  function mountMany(count: number): Mounted {
    const items = Array.from(
      { length: count },
      (_, i) => `<sb-select-item value="v${i}">Option ${i}</sb-select-item>`
    ).join('');
    const mounted = mount(
      `<sb-select multiple><sb-select-trigger>Choose</sb-select-trigger><sb-select-content>${items}</sb-select-content></sb-select>`
    );
    mounted.el.values = mounted.options.map((_, i) => `v${i}`);
    press(mounted.trigger, 'ArrowDown');
    return mounted;
  }

  /** Reads of an option's `textContent`, which is what resolving its label costs. */
  function countLabelReads(options: readonly HTMLElement[]): () => number {
    const get = Object.getOwnPropertyDescriptor(Node.prototype, 'textContent')!.get!;
    let reads = 0;
    for (const option of options) {
      Object.defineProperty(option, 'textContent', {
        configurable: true,
        get(this: Node): string {
          reads += 1;
          return get.call(this) as string;
        },
      });
    }
    return () => reads;
  }

  it('does not resolve the trigger label again when the highlight moves', () => {
    const { options, trigger } = mountMany(20);
    const reads = countLabelReads(options);
    press(trigger, 'ArrowDown');
    options[5]!.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, movementX: 1 }));
    expect(options[5]!.hasAttribute('data-highlighted')).toBe(true);
    expect(reads()).toBe(0);
  });

  it('does work linear in the options on a pick', () => {
    const count = 60;
    const { options, trigger } = mountMany(count);
    const labelReads = countLabelReads(options);
    const valueReads = vi.spyOn(Element.prototype, 'getAttribute');
    const includes = vi.spyOn(Array.prototype, 'includes');
    options[0]!.click();
    expect(labelReads()).toBe(count - 1);
    expect(valueReads.mock.calls.length).toBeLessThan(count * 10);
    expect(includes.mock.calls.length).toBeLessThan(count);
    vi.restoreAllMocks();
    expect(options[0]!.getAttribute('aria-selected')).toBe('false');
    expect(options[1]!.getAttribute('aria-selected')).toBe('true');
    expect(shownText(trigger).startsWith('Option 1, Option 2,')).toBe(true);
  });

  it('shows the label of an option that registers late or changes its value in place', () => {
    const { el, options, trigger } = mountMany(2);
    el.values = ['late'];
    expect(shownText(trigger)).toBe('Choose');
    const late = document.createElement('sb-select-item');
    late.setAttribute('value', 'late');
    late.textContent = 'Late';
    options[1]!.after(late);
    expect(shownText(trigger)).toBe('Late');
    late.setAttribute('value', 'other');
    options[0]!.setAttribute('value', 'late');
    expect(shownText(trigger)).toBe('Option 0');
    expect(options[0]!.getAttribute('aria-selected')).toBe('true');
    expect(late.getAttribute('aria-selected')).toBe('false');
  });

  it('falls back to the other option when two share a value and one leaves', async () => {
    const { el, trigger } = mount(
      '<sb-select value="a"><sb-select-trigger>Choose</sb-select-trigger><sb-select-content><sb-select-item value="a">First</sb-select-item><sb-select-item value="a">Second</sb-select-item></sb-select-content></sb-select>'
    );
    expect(shownText(trigger)).toBe('First');
    el.querySelector('sb-select-item')!.remove();
    expect(shownText(trigger)).toBe('Second');
    await Promise.resolve();
    expect(el.value).toBe('a');
  });
});
