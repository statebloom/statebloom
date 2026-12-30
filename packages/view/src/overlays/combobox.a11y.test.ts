// a11y coverage for ComboboxElement, with plain DOM assertions: ARIA combobox wiring, type-to-filter,
// aria-activedescendant / data-highlighted roving, selection, no-match row, Escape/outside close,
// scroll-into-view, and blur reconciliation.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ComboboxElement } from './combobox.js';

beforeAll(() => {
  if (!customElements.get('sb-combobox')) {
    customElements.define('sb-combobox', ComboboxElement);
  }
});

afterEach(() => {
  document.body.replaceChildren();
});

const OPTIONS = [
  { label: 'Ada Lovelace', value: 'ada' },
  { label: 'Alan Turing', value: 'alan' },
  { label: 'Grace Hopper', value: 'grace' },
];

interface Mounted {
  el: ComboboxElement;
  input: HTMLInputElement;
  onChange: ReturnType<typeof vi.fn>;
}

function mount(overrides: Partial<ComboboxElement> = {}): Mounted {
  const el = document.createElement('sb-combobox') as ComboboxElement;
  Object.assign(el, { label: 'Assignee', options: OPTIONS, ...overrides });
  document.body.append(el);
  const onChange = vi.fn();
  el.addEventListener('change', () => onChange(el.value));
  const input = el.querySelector<HTMLInputElement>('[data-combobox-input]');
  if (!input) throw new Error('combobox input not rendered');
  return { el, input, onChange };
}

const key = (input: HTMLElement, k: string): void =>
  void input.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: k }));

const listbox = (el: ComboboxElement): HTMLElement | null =>
  el.querySelector('[data-combobox-listbox]');

const options = (el: ComboboxElement): HTMLElement[] =>
  Array.from(el.querySelectorAll<HTMLElement>('[role="option"]'));

describe('ComboboxElement a11y', () => {
  it('renders an ARIA combobox that owns focus and starts collapsed', () => {
    const { el, input } = mount();
    expect(input.getAttribute('role')).toBe('combobox');
    expect(input.getAttribute('aria-autocomplete')).toBe('list');
    expect(input.getAttribute('aria-expanded')).toBe('false');
    expect(input.getAttribute('aria-controls')).toBe(`${input.id}-listbox`);
    expect(listbox(el)).toBeNull();
  });

  it('filters options as the user types and opens the listbox', () => {
    const { el, input } = mount();
    input.value = 'gr';
    input.dispatchEvent(new Event('input'));

    expect(input.getAttribute('aria-expanded')).toBe('true');
    const opts = options(el);
    expect(opts).toHaveLength(1);
    expect(opts[0]!.textContent).toContain('Grace Hopper');
    expect(listbox(el)!.getAttribute('data-state')).toBe('open');
  });

  it('tracks the active option with aria-activedescendant / data-highlighted via arrow keys', () => {
    const { el, input } = mount();
    key(input, 'ArrowDown'); // opens, highlights index 0
    expect(input.getAttribute('aria-activedescendant')).toBe(`${input.id}-option-0`);
    expect(options(el)[0]!.hasAttribute('data-highlighted')).toBe(true);

    key(input, 'ArrowDown'); // highlights index 1
    expect(input.getAttribute('aria-activedescendant')).toBe(`${input.id}-option-1`);
    expect(options(el)[1]!.hasAttribute('data-highlighted')).toBe(true);

    key(input, 'ArrowUp');
    expect(input.getAttribute('aria-activedescendant')).toBe(`${input.id}-option-0`);
  });

  it('selects the active option on Enter — commits value, closes, notifies onChange', () => {
    const { el, input, onChange } = mount();
    key(input, 'ArrowDown');
    key(input, 'ArrowDown'); // Alan Turing
    key(input, 'Enter');

    expect(onChange).toHaveBeenCalledWith('alan');
    expect(input.getAttribute('aria-expanded')).toBe('false');
    expect(listbox(el)).toBeNull();
    expect(input.value).toBe('Alan Turing');
  });

  it('selects an option on pointer click', () => {
    const { el, input, onChange } = mount();
    input.focus();
    // Open the list first.
    key(input, 'ArrowDown');
    const grace = options(el).find((li) => li.textContent?.includes('Grace'));
    grace?.click();
    expect(onChange).toHaveBeenCalledWith('grace');
  });

  // Mouse-selecting an option right after typing depends on the listbox's `mousedown` handler. Option
  // `<li>`s are non-focusable, so a real `mousedown` on one would blur the focused input with
  // `relatedTarget: null`; `#onBlur` treats that as a genuine focus-out and synchronously closes the
  // list + reconciles the query, tearing the `<ul>` (and the option's `@click` handler) out of the DOM
  // before `mouseup`/`click` fires, so `#selectOption` would never run. jsdom has no real
  // focus/mousedown-default-action model, so this test can't reproduce the blur itself; it asserts
  // the mechanism that prevents it in a real browser: `event.preventDefault()` on the listbox's
  // `mousedown`, which stops the browser from moving focus away from the input, so no blur fires.
  // The full type-then-pointer-select flow needs a real browser with a real focus model; no
  // automated check in this repository covers it.
  it('prevents the default action on mousedown inside the listbox (keeps focus in the input)', () => {
    const { el, input } = mount();
    input.value = 'gr';
    input.dispatchEvent(new Event('input'));
    const grace = options(el).find((li) => li.textContent?.includes('Grace'));
    if (!grace) throw new Error('expected a Grace Hopper option');

    const mousedown = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    grace.dispatchEvent(mousedown);

    expect(mousedown.defaultPrevented).toBe(true);
  });

  // The mousedown `preventDefault()` must not weaken genuine focus-out handling: a real focus-out
  // (relatedTarget outside the element, e.g. Tab-ing to another control or clicking an unrelated part
  // of the page) must still close the list and reconcile the query via `#onBlur` / `#reconcileQuery`.
  // This exercises that path after the list was opened by typing (the same setup as the test above),
  // distinct from the unmatched-query-blur coverage below.
  it('still closes and reconciles on a genuine focus-out after typing', () => {
    const { el, input, onChange } = mount({ value: 'ada' });
    input.value = 'gr';
    input.dispatchEvent(new Event('input'));
    expect(listbox(el)).not.toBeNull();

    input.dispatchEvent(new FocusEvent('blur', { relatedTarget: document.body }));

    expect(listbox(el)).toBeNull();
    expect(input.value).toBe('Ada Lovelace');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('marks the controlled selection with aria-selected + data-selected', () => {
    const { el, input } = mount({ value: 'ada' });
    key(input, 'ArrowDown'); // open
    const selected = el.querySelector<HTMLElement>('[role="option"][aria-selected="true"]');
    expect(selected).not.toBeNull();
    expect(selected!.hasAttribute('data-selected')).toBe(true);
    expect(selected!.textContent).toContain('Ada Lovelace');
  });

  // In a text field Home and End move the caret, and the list is open whenever the user types, so
  // the combobox must leave both keys to the input (#124).
  it('leaves Home and End to the text caret while the list is open', () => {
    const { el, input } = mount();
    key(input, 'ArrowDown');
    key(input, 'ArrowDown'); // highlight index 1
    for (const k of ['Home', 'End']) {
      const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: k });
      input.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(false);
    }
    expect(input.getAttribute('aria-activedescendant')).toBe(`${input.id}-option-1`);
    expect(options(el)[1]!.hasAttribute('data-highlighted')).toBe(true);
  });

  it('never points aria-activedescendant at an option that is not rendered', () => {
    const { el, input } = mount();
    input.value = 'zzz';
    input.dispatchEvent(new Event('input'));
    expect(options(el)).toHaveLength(0);
    expect(input.hasAttribute('aria-activedescendant')).toBe(false);
    // ArrowUp steps the empty list's index from -1 to 0, which names no rendered option.
    key(input, 'ArrowUp');
    key(input, 'ArrowDown');
    key(input, 'ArrowUp');
    expect(input.hasAttribute('aria-activedescendant')).toBe(false);
  });

  describe('result count live region (#49)', () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    const status = (el: ComboboxElement): HTMLElement => {
      const node = el.querySelector<HTMLElement>('[data-combobox-status]');
      if (!node) throw new Error('status region not rendered');
      return node;
    };
    const typeText = (input: HTMLInputElement, value: string): void => {
      input.value = value;
      input.dispatchEvent(new Event('input'));
    };

    it('renders a polite status region before anything is typed, empty, and names the listbox', () => {
      const { el, input } = mount();
      expect(status(el).getAttribute('role')).toBe('status');
      expect(status(el).getAttribute('aria-live')).toBe('polite');
      expect(status(el).className).toContain('sb:sr-only');
      expect(status(el).textContent?.trim()).toBe('');
      key(input, 'ArrowDown');
      expect(listbox(el)!.getAttribute('aria-label')).toBe('Assignee');
    });

    it('speaks the count once after typing pauses, not on every keystroke', () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      const { el, input } = mount();
      typeText(input, 'a');
      typeText(input, 'al');
      typeText(input, 'ala');
      vi.advanceTimersByTime(300);
      expect(status(el).textContent?.trim()).toBe('');
      vi.advanceTimersByTime(200);
      expect(status(el).textContent?.trim()).toBe('1 result');
    });

    it('speaks the count when the list opens from the keyboard', () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      const { el, input } = mount();
      key(input, 'ArrowDown');
      vi.advanceTimersByTime(500);
      expect(status(el).textContent?.trim()).toBe('3 results');
    });

    it('speaks the no-match label for zero', () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      const { el, input } = mount({ emptyLabel: 'Nobody here' });
      typeText(input, 'zzz');
      vi.advanceTimersByTime(500);
      expect(status(el).textContent?.trim()).toBe('Nobody here');
    });

    it('uses the results message for the copy', () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      const { el, input } = mount();
      el.messages = { results: (n) => `${n} Treffer` };
      typeText(input, 'gr');
      vi.advanceTimersByTime(500);
      expect(status(el).textContent?.trim()).toBe('1 Treffer');
    });

    it('clears when the list closes and does not speak a stale count afterwards', () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      const { el, input } = mount();
      typeText(input, 'gr');
      vi.advanceTimersByTime(500);
      expect(status(el).textContent?.trim()).toBe('1 result');
      key(input, 'Escape');
      expect(status(el).textContent?.trim()).toBe('');

      typeText(input, 'gr');
      key(input, 'Escape'); // closed before the debounce fires
      vi.advanceTimersByTime(500);
      expect(status(el).textContent?.trim()).toBe('');
    });
  });

  describe('large option sets (#91)', () => {
    const many = (count: number): { label: string; value: string }[] =>
      Array.from({ length: count }, (_, i) => ({ label: `Option ${i}`, value: `v${i}` }));
    const moreRow = (el: ComboboxElement): HTMLElement | null =>
      el.querySelector<HTMLElement>('[data-combobox-more]');

    it('renders 100 options and an "N more" row that is not an option', () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      try {
        const { el, input } = mount({ options: many(250) });
        key(input, 'ArrowDown');
        expect(options(el)).toHaveLength(100);
        const row = moreRow(el);
        expect(row?.textContent?.trim()).toBe('150 more');
        expect(row?.getAttribute('role')).toBe('presentation');
        expect(row?.closest('[role="listbox"]')).not.toBeNull();
        // The announced count is every match, not the rendered ones.
        vi.advanceTimersByTime(500);
        expect(el.querySelector('[data-combobox-status]')?.textContent?.trim()).toBe('250 results');
        // A capped listbox tells assistive technology the true set size.
        expect(options(el)[99]!.getAttribute('aria-setsize')).toBe('250');
        expect(options(el)[99]!.getAttribute('aria-posinset')).toBe('100');
      } finally {
        vi.useRealTimers();
      }
    });

    it('has no "N more" row and no set size at or below the cap, and honours its message', () => {
      const small = mount({ options: many(100) });
      key(small.input, 'ArrowDown');
      expect(moreRow(small.el)).toBeNull();
      expect(options(small.el)[0]!.hasAttribute('aria-setsize')).toBe(false);

      const custom = mount({ options: many(103) });
      custom.el.messages = { more: (n) => `${n} weitere` };
      key(custom.input, 'ArrowDown');
      expect(moreRow(custom.el)?.textContent?.trim()).toBe('3 weitere');
    });

    it('keeps keyboard navigation inside the rendered options', () => {
      const { el, input, onChange } = mount({ options: many(250) });
      key(input, 'ArrowDown');
      for (let i = 0; i < 300; i += 1) key(input, 'ArrowDown');
      expect(input.getAttribute('aria-activedescendant')).toBe(`${input.id}-option-99`);
      key(input, 'Enter');
      expect(onChange).toHaveBeenCalledWith('v99');
      expect(options(el)).toHaveLength(0); // closed
    });

    it('opens on ArrowUp at the last rendered option', () => {
      const { input } = mount({ options: many(250) });
      key(input, 'ArrowUp');
      expect(input.getAttribute('aria-activedescendant')).toBe(`${input.id}-option-99`);
    });

    it('narrowing the query reaches options beyond the cap', () => {
      const { el, input } = mount({ options: many(250) });
      input.value = 'Option 24';
      input.dispatchEvent(new Event('input'));
      expect(options(el).map((o) => o.textContent?.trim())).toHaveLength(11);
      expect(moreRow(el)).toBeNull();
    });

    it('selects on a click inside an option from one handler on the listbox, and ignores other clicks', () => {
      const { el, input, onChange } = mount({ options: many(150) });
      key(input, 'ArrowDown');
      moreRow(el)!.click();
      listbox(el)!.click();
      expect(onChange).not.toHaveBeenCalled();
      options(el)[7]!.click();
      expect(onChange).toHaveBeenCalledWith('v7');
    });

    it('does not take a data-index on an ancestor of the listbox for an option', () => {
      const { el, input, onChange } = mount({ options: many(5) });
      key(input, 'ArrowDown');
      const wrapper = document.createElement('div');
      wrapper.dataset.index = '2';
      el.replaceWith(wrapper);
      wrapper.append(el);
      key(input, 'ArrowDown');
      listbox(el)!.click();
      expect(onChange).not.toHaveBeenCalled();
    });

    it('reads each label once per options array, not once per key and render', () => {
      let reads = 0;
      const counted = Array.from({ length: 400 }, (_, i) => ({
        get label(): string {
          reads += 1;
          return `Option ${i}`;
        },
        value: `v${i}`,
      }));
      const { input } = mount({ options: counted });
      input.value = 'op';
      input.dispatchEvent(new Event('input'));
      reads = 0;
      key(input, 'ArrowDown');
      key(input, 'ArrowUp');
      // Only the 100 rendered rows read their label, once per render; refiltering would read all 400.
      expect(reads).toBeLessThanOrEqual(200);
      input.value = 'opt';
      input.dispatchEvent(new Event('input'));
      reads = 0;
      key(input, 'ArrowDown');
      expect(reads).toBeLessThanOrEqual(100);
    });
  });

  it('shows a no-match row when nothing matches', () => {
    const { el, input } = mount({ emptyLabel: 'Nobody here' });
    input.value = 'zzz';
    input.dispatchEvent(new Event('input'));
    expect(options(el)).toHaveLength(0);
    expect(listbox(el)?.textContent).toContain('Nobody here');
  });

  it('closes on Escape', () => {
    const { el, input } = mount();
    key(input, 'ArrowDown');
    expect(listbox(el)).not.toBeNull();
    key(input, 'Escape');
    expect(input.getAttribute('aria-expanded')).toBe('false');
    expect(listbox(el)).toBeNull();
  });

  it('closes on an outside pointer press', () => {
    const { el, input } = mount();
    const outside = document.createElement('button');
    document.body.append(outside);
    key(input, 'ArrowDown');
    expect(listbox(el)).not.toBeNull();
    outside.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(listbox(el)).toBeNull();
  });

  // A disconnect while open (a lit-html reorder is a disconnect+reconnect) must not leave the list
  // open without outside dismissal. Like the menus, the combobox comes back closed, and a fresh open
  // dismisses on an outside press again.
  it('comes back closed after a disconnect while open, with outside dismissal intact', () => {
    const { el, input } = mount();
    const outside = document.createElement('button');
    document.body.append(outside);
    key(input, 'ArrowDown');
    expect(listbox(el)).not.toBeNull();

    el.remove();
    document.body.append(el);
    outside.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(listbox(el)).toBeNull();
    expect(input.getAttribute('aria-expanded')).toBe('false');

    key(input, 'ArrowDown');
    expect(listbox(el)).not.toBeNull();
    outside.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(listbox(el)).toBeNull();
  });

  // Keyboard nav scrolls the highlighted option into view (jsdom leaves scrollIntoView undefined, so
  // we install a spy for the assertion).
  it('scrolls the active option into view on keyboard navigation', () => {
    const spy = vi.fn();
    const original = HTMLElement.prototype.scrollIntoView;
    HTMLElement.prototype.scrollIntoView = spy;
    try {
      const { input } = mount();
      key(input, 'ArrowDown'); // opens + highlights index 0
      key(input, 'ArrowDown'); // moves to index 1
      expect(spy).toHaveBeenCalledWith({ block: 'nearest' });
    } finally {
      HTMLElement.prototype.scrollIntoView = original;
    }
  });

  // Blurring away with an unmatched query reconciles the input back to a valid state.
  it('restores the selected label when blurred with an unmatched query', () => {
    const { el, input, onChange } = mount({ value: 'ada' });
    // Controlled value 'ada' seeds the query with "Ada Lovelace"; overwrite it with garbage.
    input.value = 'zzz';
    input.dispatchEvent(new Event('input'));
    expect(input.value).toBe('zzz');

    const outside = document.createElement('button');
    document.body.append(outside);
    input.dispatchEvent(new FocusEvent('blur', { relatedTarget: outside }));

    expect(input.value).toBe('Ada Lovelace');
    expect(listbox(el)).toBeNull();
    expect(onChange).not.toHaveBeenCalled(); // reconciliation is not a selection
  });

  it('clears an unmatched query on blur when nothing is selected', () => {
    const { input } = mount();
    input.value = 'zzz';
    input.dispatchEvent(new Event('input'));

    const outside = document.createElement('button');
    document.body.append(outside);
    input.dispatchEvent(new FocusEvent('blur', { relatedTarget: outside }));

    expect(input.value).toBe('');
  });

  it('does not reconcile on a blur that keeps focus inside the element', () => {
    const { el, input } = mount();
    input.value = 'gr';
    input.dispatchEvent(new Event('input'));
    // relatedTarget inside the component (e.g. listbox interaction) is not a real focus-out.
    input.dispatchEvent(new FocusEvent('blur', { relatedTarget: input }));
    expect(input.value).toBe('gr');
    expect(listbox(el)).not.toBeNull();
  });

  describe('disabled options', () => {
    const DISABLED = [{ ...OPTIONS[0]!, disabled: true }, OPTIONS[1]!];

    it('announces them and lets the arrow keys highlight them', () => {
      const { el, input } = mount({ options: DISABLED });
      key(input, 'ArrowDown');
      const [first, second] = options(el);
      expect(first!.getAttribute('aria-disabled')).toBe('true');
      expect(first!.hasAttribute('data-disabled')).toBe(true);
      expect(second!.hasAttribute('aria-disabled')).toBe(false);
      expect(second!.hasAttribute('data-disabled')).toBe(false);
      expect(input.getAttribute('aria-activedescendant')).toBe(first!.id);
      key(input, 'ArrowDown');
      key(input, 'ArrowUp');
      expect(input.getAttribute('aria-activedescendant')).toBe(first!.id);
    });

    it.each(['Enter', 'click'])('%s on one selects nothing and keeps the list open', (how) => {
      const { el, input, onChange } = mount({ name: 'who', options: DISABLED });
      key(input, 'ArrowDown');
      if (how === 'click') options(el)[0]!.click();
      else key(input, 'Enter');
      expect(listbox(el)).not.toBeNull();
      expect(input.value).toBe('');
      expect(el.value).toBe('');
      expect(onChange).not.toHaveBeenCalled();
    });

    it('Alt+ArrowUp on one closes the list without selecting it', () => {
      const { el, input, onChange } = mount({ options: DISABLED });
      key(input, 'ArrowDown');
      input.dispatchEvent(
        new KeyboardEvent('keydown', { altKey: true, bubbles: true, key: 'ArrowUp' })
      );
      expect(listbox(el)).toBeNull();
      expect(input.value).toBe('');
      expect(onChange).not.toHaveBeenCalled();
    });

    it('Tab away from one closes the list without selecting it', () => {
      const { el, input, onChange } = mount({ options: DISABLED });
      key(input, 'ArrowDown');
      key(input, 'Tab');
      input.dispatchEvent(new FocusEvent('blur'));
      expect(listbox(el)).toBeNull();
      expect(onChange).not.toHaveBeenCalled();
    });

    it('an all-disabled list can be walked and selects nothing', () => {
      const { el, input, onChange } = mount({
        options: OPTIONS.map((option) => ({ ...option, disabled: true })),
      });
      key(input, 'ArrowDown');
      key(input, 'ArrowDown');
      expect(input.getAttribute('aria-activedescendant')).toBe(options(el)[1]!.id);
      key(input, 'Enter');
      expect(listbox(el)).not.toBeNull();
      expect(onChange).not.toHaveBeenCalled();
    });

    it('refuses an option disabled while highlighted', async () => {
      const { el, input, onChange } = mount();
      key(input, 'ArrowDown');
      el.options = DISABLED;
      await el.updateComplete;
      expect(options(el)[0]!.getAttribute('aria-disabled')).toBe('true');
      key(input, 'Enter');
      expect(onChange).not.toHaveBeenCalled();
    });

    it('still displays and submits a controlled value that names a disabled option', () => {
      const { el, input } = mount({ name: 'who', options: DISABLED, value: 'ada' });
      expect(input.value).toBe('Ada Lovelace');
      expect(el.value).toBe('ada');
    });
  });

  describe('a value written by the host', () => {
    it('clearing it clears the label without blur or change', async () => {
      const { el, input, onChange } = mount({ value: 'ada' });
      expect(input.value).toBe('Ada Lovelace');
      el.value = '';
      await el.updateComplete;
      expect(input.value).toBe('');
      expect(onChange).not.toHaveBeenCalled();
    });

    it('changing it updates the label; a removed or unmatched one keeps no stale label', async () => {
      const { el, input } = mount({ value: 'ada' });
      for (const [value, label] of [
        ['grace', 'Grace Hopper'],
        ['missing', ''],
        ['alan', 'Alan Turing'],
      ] as const) {
        el.value = value;
        await el.updateComplete;
        expect(input.value).toBe(label);
      }
      el.options = OPTIONS.filter((option) => option.value !== 'alan');
      await el.updateComplete;
      expect(input.value).toBe('');
      expect(el.value).toBe('alan');
    });

    it('is shown once its option arrives', async () => {
      const { el, input } = mount({ options: [], value: 'ada' });
      expect(input.value).toBe('');
      el.options = OPTIONS;
      await el.updateComplete;
      expect(input.value).toBe('Ada Lovelace');
    });

    it('leaves the text being typed alone when something else is written, or the same value', async () => {
      const { el, input } = mount({ value: 'ada' });
      input.value = 'gr';
      input.dispatchEvent(new Event('input'));
      el.label = 'Assignee 2';
      el.value = 'ada';
      await el.updateComplete;
      expect(input.value).toBe('gr');
      expect(listbox(el)).not.toBeNull();
    });
  });

  describe('the name of the field, its button and its list', () => {
    const names = (el: ComboboxElement, attribute: string): Array<string | null> =>
      ['[data-combobox-input]', '[data-combobox-toggle]', '[data-combobox-listbox]'].map((part) =>
        el.querySelector(part)!.getAttribute(attribute)
      );

    it('comes from labelledby', () => {
      const { el, input } = mount({ describedby: 'help', label: undefined, labelledby: 'heading' });
      key(input, 'ArrowDown');
      expect(names(el, 'aria-labelledby')).toEqual(['heading', 'heading', 'heading']);
      expect(names(el, 'aria-label')).toEqual([null, null, null]);
      expect(input.getAttribute('aria-describedby')).toBe('help');
      expect(el.querySelector('label')).toBeNull();
    });

    it('comes from a label outside, whose click opens the list', () => {
      document.body.innerHTML =
        '<label for="who">Reviewer</label><sb-combobox id="who"></sb-combobox>';
      const el = document.querySelector('sb-combobox')!;
      el.options = OPTIONS;
      el.focus();
      document.querySelector('label')!.click();
      expect(document.activeElement).toBe(el.querySelector('input'));
      expect(names(el, 'aria-label')).toEqual(['Reviewer', 'Reviewer', 'Reviewer']);
    });
  });
});
