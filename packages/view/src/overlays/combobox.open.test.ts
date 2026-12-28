// Opening the list by pointer and keys: the field, its label and its toggle button, and which options
// an unedited filled field shows. Real input, because a press moves focus by the engine's own rules.
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { userEvent } from 'vitest/browser';
import { ComboboxElement, type ComboboxOption } from './combobox.js';

beforeAll(() => {
  if (!customElements.get('sb-combobox')) customElements.define('sb-combobox', ComboboxElement);
});
afterEach(() => document.body.replaceChildren());

const CITIES = [
  { label: 'Amsterdam', value: 'ams' },
  { label: 'Berlin', value: 'ber' },
  { label: 'Madrid', value: 'mad' },
];

function mount(extra: Partial<ComboboxElement> = {}) {
  const el = document.createElement('sb-combobox') as ComboboxElement;
  const before = document.createElement('button');
  before.textContent = 'Before';
  // A field: WebKit leaves buttons out of the Tab order.
  const after = document.createElement('input');
  Object.assign(el, { label: 'City', options: CITIES, ...extra });
  document.body.append(before, el, after);
  return {
    after,
    before,
    el,
    input: el.querySelector<HTMLInputElement>('[data-combobox-input]')!,
    label: el.querySelector('label')!,
    toggle: el.querySelector<HTMLButtonElement>('[data-combobox-toggle]')!,
  };
}

const shown = (el: ComboboxElement): string[] =>
  Array.from(el.querySelectorAll('[role="option"]'), (option) => option.textContent!.trim());

const highlighted = (el: ComboboxElement): string | null =>
  el.querySelector('[role="option"][data-highlighted]')?.textContent?.trim() ?? null;

const expanded = (...controls: Element[]): (string | null)[] =>
  controls.map((control) => control.getAttribute('aria-expanded'));

describe('ComboboxElement: opening by pointer', () => {
  it('opens on a click on the field and stays open on another', async () => {
    const { el, input, toggle } = mount();
    await userEvent.click(input);
    expect(expanded(input, toggle)).toEqual(['true', 'true']);
    expect(document.activeElement).toBe(input);
    expect(shown(el)).toEqual(['Amsterdam', 'Berlin', 'Madrid']);
    expect(highlighted(el)).toBeNull();
    await userEvent.click(input);
    expect(expanded(input)).toEqual(['true']);
  });

  it('does not open on focus alone', async () => {
    const { before, input } = mount({ value: 'ber' });
    before.focus();
    await userEvent.tab();
    expect(document.activeElement).toBe(input);
    expect(expanded(input)).toEqual(['false']);
  });

  it('opens on a click on the label', async () => {
    const { el, input, label } = mount({ value: 'ber' });
    await userEvent.click(label);
    expect(document.activeElement).toBe(input);
    expect(expanded(input)).toEqual(['true']);
    expect(highlighted(el)).toBe('Berlin');
  });

  it('has a named button outside the Tab order, with no popup claim', async () => {
    const { after, input, toggle } = mount();
    expect(toggle.getAttribute('aria-label')).toBe('City');
    expect(toggle.getAttribute('aria-controls')).toBe(input.getAttribute('aria-controls'));
    expect(toggle.hasAttribute('aria-haspopup')).toBe(false);
    expect(toggle.type).toBe('button');
    input.focus();
    await userEvent.tab();
    expect(document.activeElement).toBe(after);
  });

  it('opens and closes from the button, with focus and the arrow keys on the field', async () => {
    const { el, input, toggle } = mount({ value: 'ber' });
    input.focus();
    await userEvent.click(toggle);
    expect(document.activeElement).toBe(input);
    expect(expanded(input, toggle)).toEqual(['true', 'true']);
    await userEvent.keyboard('{ArrowDown}');
    expect(highlighted(el)).toBe('Madrid');
    await userEvent.click(toggle);
    expect(document.activeElement).toBe(input);
    expect(expanded(input, toggle)).toEqual(['false', 'false']);
  });

  it('moves focus to the field when the button is pressed from elsewhere', async () => {
    const { before, input, toggle } = mount();
    before.focus();
    await userEvent.click(toggle);
    expect(document.activeElement).toBe(input);
    expect(expanded(input)).toEqual(['true']);
  });

  it('stays closed when disabled', async () => {
    const { input, label, toggle } = mount({ disabled: true, value: 'ber' });
    expect(toggle.disabled).toBe(true);
    label.click();
    toggle.click();
    input.click();
    expect(expanded(input, toggle)).toEqual(['false', 'false']);
  });
});

describe('ComboboxElement: leaving an open list', () => {
  it('closes on Tab when the list scrolls', async () => {
    // Some engines make a scrolling box a Tab stop of its own.
    const style = document.createElement('style');
    style.textContent = '[role="listbox"] { max-height: 40px; overflow: auto; }';
    const { after, el, input } = mount({ value: 'ber' });
    el.append(style);
    input.focus();
    await userEvent.keyboard('{ArrowDown}');
    await userEvent.tab();
    expect(document.activeElement).toBe(after);
    expect(expanded(input)).toEqual(['false']);
  });

  it('closes when focus leaves from the button', () => {
    const { after, input, toggle } = mount();
    input.click();
    toggle.focus();
    expect(expanded(input)).toEqual(['true']);
    after.focus();
    expect(expanded(input)).toEqual(['false']);
  });

  it('closes when focus leaves from the list', () => {
    const { after, el, input } = mount();
    input.click();
    el.querySelector<HTMLElement>('[role="listbox"]')!.focus();
    expect(expanded(input)).toEqual(['true']);
    after.focus();
    expect(expanded(input)).toEqual(['false']);
  });

  it('can be dismissed and reopened while the list has focus', () => {
    const { after, el, input } = mount();
    input.click();
    el.querySelector<HTMLElement>('[role="listbox"]')!.focus();
    after.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    expect(el.querySelector('[role="listbox"]')).toBeNull();
    input.click();
    expect(shown(el)).toHaveLength(3);
  });
});

describe('ComboboxElement: options assigned while the list is open', () => {
  const [ams, ber, mad] = CITIES as [
    (typeof CITIES)[number],
    (typeof CITIES)[number],
    (typeof CITIES)[number],
  ];
  const aachen = { label: 'Aachen', value: 'aac' };
  const filler = Array.from({ length: 100 }, (_, i) => ({ label: `City ${i}`, value: `c${i}` }));

  /** Opens on a filled field, assigns `options`, and reports the highlight and what Enter commits. */
  async function swap(options: readonly ComboboxOption[], typed = '') {
    const committed: string[] = [];
    const { el, input } = mount({ value: 'ber' });
    el.addEventListener('change', () => committed.push(el.value));
    input.focus();
    if (typed === '') await userEvent.keyboard('{ArrowDown}');
    else await userEvent.keyboard(`{ControlOrMeta>}a{/ControlOrMeta}${typed}`);
    el.options = options;
    await el.updateComplete;
    const mark = highlighted(el);
    expect(input.getAttribute('aria-activedescendant')).toBe(
      el.querySelector('[data-highlighted]')?.id ?? null
    );
    await userEvent.keyboard('{Enter}');
    return { committed, mark };
  }

  it.each([
    ['prepended', [aachen, ...CITIES]],
    ['reordered', [mad, ber, ams]],
  ])('keeps the highlight on its option when one is %s', async (_, options) => {
    expect(await swap(options)).toEqual({ committed: [], mark: 'Berlin' });
  });

  it.each([
    ['removed', [ams, mad]],
    ['moved past the rendered options', [...filler, ber]],
  ])('highlights nothing when its option is %s', async (_, options) => {
    expect(await swap(options)).toEqual({ committed: [], mark: null });
  });

  it('keeps the highlight on its option in an edited field', async () => {
    // Typing "m" highlights Amsterdam, the first of the two matches.
    expect(await swap([mad, ...CITIES.slice(0, 2)], 'm')).toEqual({
      committed: ['ams'],
      mark: 'Amsterdam',
    });
  });

  it('highlights nothing when the edited query no longer matches its option', async () => {
    const renamed = [{ label: 'Utrecht', value: 'ams' }, ber, mad];
    expect(await swap(renamed, 'm')).toEqual({ committed: [], mark: null });
  });
});

describe('ComboboxElement: an unedited filled field', () => {
  it.each(['field', 'button', 'ArrowDown', 'ArrowUp'])(
    'shows every option with the current one highlighted: %s',
    async (how) => {
      const { el, input, toggle } = mount({ value: 'ber' });
      input.focus();
      if (how === 'field') await userEvent.click(input);
      else if (how === 'button') await userEvent.click(toggle);
      else await userEvent.keyboard(`{${how}}`);
      expect(shown(el)).toEqual(['Amsterdam', 'Berlin', 'Madrid']);
      expect(highlighted(el)).toBe('Berlin');
      expect(input.getAttribute('aria-activedescendant')).toBe(
        el.querySelector('[data-highlighted]')!.id
      );
    }
  );

  it('highlights nothing when the current option is not rendered', async () => {
    const options = Array.from({ length: 150 }, (_, i) => ({ label: `City ${i}`, value: `c${i}` }));
    const { el, input, toggle } = mount({ options, value: 'c120' });
    await userEvent.click(toggle);
    expect(shown(el)).toHaveLength(100);
    expect(highlighted(el)).toBeNull();
    expect(input.hasAttribute('aria-activedescendant')).toBe(false);
    await userEvent.keyboard('{Escape}{ArrowUp}');
    expect(highlighted(el)).toBeNull();
    await userEvent.keyboard('{ArrowDown}');
    expect(highlighted(el)).toBe('City 0');
  });

  it('shows every option again after one is selected', async () => {
    const { el, input } = mount();
    input.focus();
    await userEvent.keyboard('mad{Enter}');
    expect(input.value).toBe('Madrid');
    await userEvent.keyboard('{ArrowDown}');
    expect(shown(el)).toHaveLength(3);
    expect(highlighted(el)).toBe('Madrid');
  });

  it('shows every option again after leaving an edited field', async () => {
    const { before, el, input } = mount({ value: 'ber' });
    input.focus();
    await userEvent.keyboard('{ControlOrMeta>}a{/ControlOrMeta}zz');
    before.focus();
    await userEvent.click(input);
    expect(input.value).toBe('Berlin');
    expect(shown(el)).toHaveLength(3);
  });

  it('shows new options in an open list, and closes it for a new value', async () => {
    const { el, input } = mount({ value: 'ber' });
    input.click();
    el.options = [...CITIES, { label: 'Oslo', value: 'osl' }];
    await el.updateComplete;
    expect(shown(el)).toEqual(['Amsterdam', 'Berlin', 'Madrid', 'Oslo']);
    expect(highlighted(el)).toBe('Berlin');
    el.value = 'osl';
    await el.updateComplete;
    expect(input.value).toBe('Oslo');
    expect(shown(el)).toEqual([]);
    input.click();
    expect(highlighted(el)).toBe('Oslo');
  });
});

describe('ComboboxElement: an empty or edited field', () => {
  it('opens an empty field from the keys on the first or last option', async () => {
    const { el, input } = mount();
    input.focus();
    await userEvent.keyboard('{ArrowDown}');
    expect(highlighted(el)).toBe('Amsterdam');
    await userEvent.keyboard('{Escape}{ArrowUp}');
    expect(highlighted(el)).toBe('Madrid');
  });

  it('keeps filtering by the edited text after Escape, for a click and for the keys', async () => {
    const { el, input, toggle } = mount({ value: 'ber' });
    input.focus();
    await userEvent.keyboard('{ControlOrMeta>}a{/ControlOrMeta}m{Escape}');
    await userEvent.click(input);
    expect(shown(el)).toEqual(['Amsterdam', 'Madrid']);
    expect(highlighted(el)).toBeNull();
    await userEvent.click(toggle);
    await userEvent.keyboard('{ArrowUp}');
    expect(shown(el)).toEqual(['Amsterdam', 'Madrid']);
    expect(highlighted(el)).toBe('Madrid');
  });
});
