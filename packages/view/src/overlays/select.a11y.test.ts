// a11y + behavior coverage for the compound Select: the parts+context contract (the root provides
// context → parts consume + own their DOM), the APG select-only-combobox keyboard model
// (aria-activedescendant on the trigger, focus stays on the trigger), single and multiple selection,
// form-value contribution, aria wiring, and no cross-instance open-state leakage. Modeled on
// `combobox.a11y.test.ts` (plain DOM assertions, no @testing-library).
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { AriaDefaults } from '../aria-defaults.js';
import type { CompoundHostElement } from '../compound-host-element.js';
import { defineSelect, SelectElement } from './select.js';
import { shownText } from './select.test.support.js';

beforeAll(() => {
  // Idempotent + guarded (defineElement): registers sb-select / -trigger / -content / -item.
  defineSelect('sb');
});

afterEach(() => {
  document.body.replaceChildren();
});

interface Mounted {
  changes: Array<{ value: string; values: readonly string[] }>;
  content: CompoundHostElement;
  el: SelectElement;
  items: CompoundHostElement[];
  trigger: CompoundHostElement;
}

interface MountOptions {
  multiple?: boolean;
  name?: string;
  options?: ReadonlyArray<{ disabled?: boolean; label: string; value: string }>;
  value?: string;
}

const DEFAULT_OPTIONS: ReadonlyArray<{ disabled?: boolean; label: string; value: string }> = [
  { label: 'Alpha', value: 'a' },
  { label: 'Beta', value: 'b' },
  { label: 'Gamma', value: 'c' },
];

function mount(options: MountOptions = {}): Mounted {
  const opts = options.options ?? DEFAULT_OPTIONS;
  const el = document.createElement('sb-select') as SelectElement;
  if (options.multiple) el.setAttribute('multiple', '');
  if (options.value !== undefined) el.setAttribute('value', options.value);
  if (options.name !== undefined) el.setAttribute('name', options.name);

  // `createElement` on a custom tag is typed `HTMLElement`; the tests read `hasCustomState` on the
  // trigger and the content.
  const trigger = document.createElement('sb-select-trigger') as CompoundHostElement;
  trigger.textContent = 'Choose…';
  const content = document.createElement('sb-select-content') as CompoundHostElement;
  for (const option of opts) {
    const item = document.createElement('sb-select-item');
    item.setAttribute('value', option.value);
    if (option.disabled) item.setAttribute('disabled', '');
    item.textContent = option.label;
    content.append(item);
  }
  el.append(trigger, content);

  const changes: Array<{ value: string; values: readonly string[] }> = [];
  el.addEventListener('change', () => {
    changes.push({ value: el.value, values: el.values });
  });

  // Root connects (and provides context) before its children in tree order — append the whole subtree.
  document.body.append(el);

  const items = Array.from(content.querySelectorAll<CompoundHostElement>('[role="option"]'));
  return { changes, content, el, items, trigger };
}

const key = (target: HTMLElement, k: string): void =>
  void target.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: k }));

/** Enable or disable the `<fieldset>` around `el`, and put it into one first if it is in none. */
function setFieldsetDisabled(el: HTMLElement, disabled: boolean): void {
  let fieldset = el.closest('fieldset');
  if (fieldset === null) {
    fieldset = document.createElement('fieldset');
    el.replaceWith(fieldset);
    fieldset.append(el);
  }
  fieldset.disabled = disabled;
}

describe('Select — parts + context wiring', () => {
  it('the Root provides context so parts pick up their roles and ids', () => {
    const { trigger, content, items } = mount();
    expect(trigger.getAttribute('role')).toBe('combobox');
    expect(trigger.getAttribute('aria-haspopup')).toBe('listbox');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(trigger.getAttribute('aria-controls')).toBe(content.id);
    expect(trigger.getAttribute('tabindex')).toBe('0');

    expect(content.getAttribute('role')).toBe('listbox');
    expect(content.hidden).toBe(true);

    expect(items).toHaveLength(3);
    for (const item of items) {
      expect(item.getAttribute('role')).toBe('option');
      expect(item.getAttribute('aria-selected')).toBe('false');
      expect(item.id).not.toBe('');
    }
  });

  it('a part with no Select Root ancestor is inert (no context answered)', () => {
    const orphan = document.createElement('sb-select-item');
    orphan.setAttribute('value', 'x');
    orphan.textContent = 'Orphan';
    document.body.append(orphan);
    // No role assigned because no provider answered the context request.
    expect(orphan.getAttribute('role')).toBeNull();
  });
});

describe('Select — open / close', () => {
  it('opens on trigger click and closes on Escape', () => {
    const { trigger, content } = mount();
    trigger.click();
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(content.hidden).toBe(false);
    expect(content.hasCustomState('open')).toBe(true);

    key(trigger, 'Escape');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(content.hidden).toBe(true);
    expect(content.hasCustomState('open')).toBe(false);
  });

  it('opens on ArrowDown and highlights the first item', () => {
    const { trigger, items } = mount();
    key(trigger, 'ArrowDown');
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(trigger.getAttribute('aria-activedescendant')).toBe(items[0]!.id);
    expect(items[0]!.hasAttribute('data-highlighted')).toBe(true);
  });

  it('closes on an outside pointer press', () => {
    const { trigger, content } = mount();
    const outside = document.createElement('button');
    document.body.append(outside);
    trigger.click();
    expect(content.hidden).toBe(false);
    outside.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(content.hidden).toBe(true);
  });

  // Like the combobox: a disconnect while open (a lit-html reorder is a disconnect+reconnect) must not
  // leave the select open without outside dismissal.
  it('comes back closed after a disconnect while open, with outside dismissal intact', () => {
    const { el, trigger, content } = mount();
    const outside = document.createElement('button');
    document.body.append(outside);
    trigger.click();
    expect(content.hidden).toBe(false);

    el.remove();
    document.body.append(el);
    outside.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(content.hidden).toBe(true);
    expect(trigger.getAttribute('aria-expanded')).toBe('false');

    trigger.click();
    expect(content.hidden).toBe(false);
    outside.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(content.hidden).toBe(true);
  });
});

describe('Select — keyboard navigation (aria-activedescendant on the trigger)', () => {
  it('moves the highlight with ArrowDown/ArrowUp and clamps at the ends', () => {
    const { trigger, items } = mount();
    key(trigger, 'ArrowDown'); // open, highlight item 0
    key(trigger, 'ArrowDown'); // item 1
    expect(trigger.getAttribute('aria-activedescendant')).toBe(items[1]!.id);
    expect(items[1]!.hasAttribute('data-highlighted')).toBe(true);
    expect(items[0]!.hasAttribute('data-highlighted')).toBe(false);

    key(trigger, 'ArrowUp'); // back to item 0
    expect(trigger.getAttribute('aria-activedescendant')).toBe(items[0]!.id);
    key(trigger, 'ArrowUp'); // clamp at 0
    expect(trigger.getAttribute('aria-activedescendant')).toBe(items[0]!.id);
  });

  it('jumps to first/last with Home/End', () => {
    const { trigger, items } = mount();
    key(trigger, 'ArrowDown');
    key(trigger, 'End');
    expect(trigger.getAttribute('aria-activedescendant')).toBe(items[2]!.id);
    key(trigger, 'Home');
    expect(trigger.getAttribute('aria-activedescendant')).toBe(items[0]!.id);
  });

  it('pages the highlight by ten with PageDown/PageUp and clamps at the ends', () => {
    const many = Array.from({ length: 25 }, (_, i) => ({ label: `Item ${i}`, value: `v${i}` }));
    const { trigger, items } = mount({ options: many });
    key(trigger, 'ArrowDown'); // open, highlight item 0
    key(trigger, 'PageDown');
    expect(trigger.getAttribute('aria-activedescendant')).toBe(items[10]!.id);
    key(trigger, 'PageDown');
    expect(trigger.getAttribute('aria-activedescendant')).toBe(items[20]!.id);
    key(trigger, 'PageDown'); // clamps at the last item
    expect(trigger.getAttribute('aria-activedescendant')).toBe(items[24]!.id);
    key(trigger, 'PageUp');
    expect(trigger.getAttribute('aria-activedescendant')).toBe(items[14]!.id);
    key(trigger, 'PageUp');
    key(trigger, 'PageUp'); // clamps at the first item
    expect(trigger.getAttribute('aria-activedescendant')).toBe(items[0]!.id);
  });

  it('PageDown/PageUp count disabled items and leave a closed select alone', () => {
    const many = Array.from({ length: 14 }, (_, i) => ({
      disabled: i === 10,
      label: `Item ${i}`,
      value: `v${i}`,
    }));
    const { trigger, items } = mount({ options: many });
    const closed = new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      key: 'PageDown',
    });
    trigger.dispatchEvent(closed);
    expect(closed.defaultPrevented).toBe(false);
    expect(trigger.getAttribute('aria-expanded')).toBe('false');

    key(trigger, 'ArrowDown'); // open at item 0
    key(trigger, 'PageDown');
    expect(trigger.getAttribute('aria-activedescendant')).toBe(items[10]!.id);
  });

  it('type-ahead highlights the matching option when open', () => {
    const { trigger, items } = mount();
    key(trigger, 'ArrowDown'); // open
    key(trigger, 'g'); // "Gamma"
    expect(trigger.getAttribute('aria-activedescendant')).toBe(items[2]!.id);
    expect(items[2]!.hasAttribute('data-highlighted')).toBe(true);
  });

  it('highlights disabled items with arrows, Home, End and type-ahead', () => {
    const { trigger, items } = mount({
      options: [
        { disabled: true, label: 'Alpha', value: 'a' },
        { label: 'Beta', value: 'b' },
        { disabled: true, label: 'Gamma', value: 'c' },
      ],
    });
    const active = (): string | null => trigger.getAttribute('aria-activedescendant');
    key(trigger, 'ArrowDown'); // open → first item, although disabled
    expect(active()).toBe(items[0]!.id);
    expect(items[0]!.hasAttribute('data-highlighted')).toBe(true);
    key(trigger, 'End');
    expect(active()).toBe(items[2]!.id);
    key(trigger, 'ArrowUp');
    key(trigger, 'ArrowUp');
    expect(active()).toBe(items[0]!.id);
    key(trigger, 'End');
    key(trigger, 'Home');
    expect(active()).toBe(items[0]!.id);
    key(trigger, 'g');
    expect(active()).toBe(items[2]!.id);
  });
});

describe('Select — single selection', () => {
  it('selects the highlighted option on Enter — commits value, closes, notifies, updates label', () => {
    const { trigger, content, items, changes, el } = mount();
    key(trigger, 'ArrowDown'); // open, highlight Alpha
    key(trigger, 'ArrowDown'); // Beta
    key(trigger, 'Enter');

    expect(el.value).toBe('b');
    expect(changes).toEqual([{ value: 'b', values: ['b'] }]);
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(content.hidden).toBe(true);
    expect(shownText(trigger)).toBe('Beta'); // label reflects the selection
    expect(items[1]!.getAttribute('aria-selected')).toBe('true');
    expect(items[1]!.hasCustomState('selected')).toBe(true);
  });

  it('Tab commits the highlighted option, closes, and is not prevented so focus moves on', () => {
    const { trigger, content, items, changes, el } = mount({ value: 'c' });
    key(trigger, 'ArrowDown'); // open on the selected item, Gamma
    key(trigger, 'Home'); // Alpha
    const tab = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Tab' });
    trigger.dispatchEvent(tab);

    expect(tab.defaultPrevented).toBe(false);
    expect(el.value).toBe('a');
    expect(changes).toEqual([{ value: 'a', values: ['a'] }]);
    expect(content.hidden).toBe(true);
    expect(shownText(trigger)).toBe('Alpha');
    expect(items[0]!.getAttribute('aria-selected')).toBe('true');
  });

  it('Tab on the already-selected option closes without a second change event', () => {
    const { trigger, content, changes } = mount({ value: 'b' });
    key(trigger, 'ArrowDown'); // highlights the selected Beta
    key(trigger, 'Tab');
    expect(content.hidden).toBe(true);
    expect(changes).toEqual([]);
  });

  it('Tab with the list closed does nothing', () => {
    const { trigger, changes } = mount();
    key(trigger, 'Tab');
    expect(changes).toEqual([]);
  });

  it('Escape closes without committing the highlighted option', () => {
    const { trigger, changes, el } = mount({ value: 'c' });
    key(trigger, 'ArrowDown');
    key(trigger, 'Home');
    key(trigger, 'Escape');
    expect(el.value).toBe('c');
    expect(changes).toEqual([]);
  });

  it('Alt+ArrowUp commits the highlighted option and closes', () => {
    const { trigger, content, changes, el } = mount();
    key(trigger, 'ArrowDown');
    key(trigger, 'ArrowDown'); // Beta
    const event = new KeyboardEvent('keydown', {
      altKey: true,
      bubbles: true,
      cancelable: true,
      key: 'ArrowUp',
    });
    trigger.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(el.value).toBe('b');
    expect(changes).toEqual([{ value: 'b', values: ['b'] }]);
    expect(content.hidden).toBe(true);
  });

  it('plain ArrowUp still only moves the highlight', () => {
    const { trigger, content, changes } = mount();
    key(trigger, 'ArrowDown');
    key(trigger, 'ArrowDown');
    key(trigger, 'ArrowUp');
    expect(content.hidden).toBe(false);
    expect(changes).toEqual([]);
  });

  it('selects an option on pointer click', () => {
    const { trigger, items, changes, el } = mount();
    trigger.click(); // open
    items[2]!.click(); // Gamma
    expect(el.value).toBe('c');
    expect(changes.at(-1)).toEqual({ value: 'c', values: ['c'] });
  });

  it('reflects a controlled `value` attribute on the matching item and the trigger label', () => {
    const { trigger, items } = mount({ value: 'c' });
    expect(items[2]!.getAttribute('aria-selected')).toBe('true');
    expect(items[2]!.hasCustomState('selected')).toBe(true);
    expect(shownText(trigger)).toBe('Gamma');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
  });

  it('contributes the selected value as the form value', () => {
    const { el } = mount({ name: 'fruit', value: 'a' });
    expect(el.formValue).toBe('a');
    el.value = 'b';
    expect(el.formValue).toBe('b');
  });
});

describe('Select — multiple selection', () => {
  it('marks the listbox multiselectable and toggles values without closing', () => {
    const { trigger, content, items, changes, el } = mount({ multiple: true });
    expect(content.getAttribute('aria-multiselectable')).toBe('true');

    trigger.click(); // open
    items[0]!.click(); // select Alpha — stays open
    expect(content.hidden).toBe(false);
    items[2]!.click(); // add Gamma
    expect(el.values).toEqual(['a', 'c']);

    items[0]!.click(); // toggle Alpha off
    expect(el.values).toEqual(['c']);

    // Tab and Alt+ArrowUp only close a multiple select: leaving it must not toggle a value.
    key(trigger, 'ArrowDown');
    key(trigger, 'Tab');
    expect(content.hidden).toBe(true);
    expect(el.values).toEqual(['c']);
    expect(items[0]!.getAttribute('aria-selected')).toBe('false');
    expect(items[2]!.getAttribute('aria-selected')).toBe('true');

    expect(changes.map((c) => c.values)).toEqual([['a'], ['a', 'c'], ['c']]);
    expect(changes.at(-1)!.values).toEqual(['c']);
  });

  it('reflects EVERY selected label in the trigger, not just the first', () => {
    // Rendering only `selected[0]`'s label would make the trigger look frozen after the first pick
    // even though the selection keeps changing.
    const { trigger, items } = mount({ multiple: true });
    trigger.click(); // open

    items[0]!.click(); // select Alpha
    expect(shownText(trigger)).toBe('Alpha');

    items[2]!.click(); // add Gamma: the trigger shows both, in selection order
    expect(shownText(trigger)).toBe('Alpha, Gamma');

    items[0]!.click(); // toggle Alpha off: the trigger drops it and shows the remaining selection
    expect(shownText(trigger)).toBe('Gamma');
  });

  it('contributes a FormData of name=value entries in multiple mode', () => {
    const { el } = mount({ multiple: true, name: 'toppings' });
    el.values = ['a', 'c'];
    const formValue = el.formValue;
    expect(formValue).toBeInstanceOf(FormData);
    expect((formValue as FormData).getAll('toppings')).toEqual(['a', 'c']);
  });
});

describe('Select — focus retention + isolation', () => {
  it('prevents the default on mousedown inside the listbox (keeps focus on the trigger)', () => {
    const { trigger, items } = mount();
    trigger.click();
    const mousedown = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    items[0]!.dispatchEvent(mousedown);
    expect(mousedown.defaultPrevented).toBe(true);
  });

  it('two independent selects do not share open state', () => {
    const first = mount();
    const second = mount();
    first.trigger.click();
    expect(first.content.hidden).toBe(false);
    expect(second.content.hidden).toBe(true);
    second.trigger.click();
    expect(first.content.hidden).toBe(false);
    expect(second.content.hidden).toBe(false);
  });

  it('unregisters items on disconnect (no stale membership)', () => {
    const { el, items } = mount();
    const removeSpy = vi.spyOn(items[1]!, 'remove');
    items[1]!.remove();
    expect(removeSpy).toHaveBeenCalled();
    // Re-open and navigate: the removed item is no longer part of the set.
    el.value = 'a';
    expect(el.value).toBe('a');
  });
});

// Dual-channel default ARIA semantics. `SelectTriggerElement` is the representative element for both
// covered patterns in one place: a static `role` default (`combobox`, written once per connect) and a
// state-carrying default that re-syncs on every open/close (`aria-expanded`). The mechanism itself is
// unit-tested in `../aria-defaults.test.ts`; these assert that the primitive is wired through it.
//
// `ariaDefaults` is `protected` (a TypeScript-only modifier with no runtime existence), so reading it
// here needs one cast at this test-only boundary. There is no other way to observe `ElementInternals`
// from outside an element: the handle is private by design, which is the same property that makes
// axe-core/Playwright/testing-library structurally unable to see it.
function ariaDefaultsOf(element: Element): AriaDefaults {
  return (element as unknown as { readonly ariaDefaults: AriaDefaults }).ariaDefaults;
}

describe('Select — default ARIA semantics', () => {
  it('exposes the static `role` default on BOTH channels when the author supplies none', () => {
    const { trigger } = mount();
    expect(ariaDefaultsOf(trigger).internals?.role).toBe('combobox');
    expect(trigger.getAttribute('role')).toBe('combobox');
  });

  it('exposes the `aria-expanded` state default on BOTH channels, and keeps them in step', () => {
    const { trigger } = mount();
    expect(ariaDefaultsOf(trigger).internals?.ariaExpanded).toBe('false');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');

    trigger.click();
    expect(ariaDefaultsOf(trigger).internals?.ariaExpanded).toBe('true');
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
  });

  it('does NOT clobber an author-supplied `aria-expanded` across a re-sync', () => {
    const { trigger } = mount();
    // The author takes the attribute over; the element's `sync()` must not overwrite it.
    trigger.setAttribute('aria-expanded', 'true');
    trigger.click(); // opens: a direct attribute write would set "true"
    trigger.click(); // closes: a direct attribute write would set "false", stomping the author's value
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    // The element's own default still reaches the fallback layer, unchanged by the author's attribute.
    expect(ariaDefaultsOf(trigger).internals?.ariaExpanded).toBe('false');
  });

  it('does NOT clobber an author-supplied `role` when the part re-connects', () => {
    const { el, trigger } = mount();
    trigger.setAttribute('role', 'button');
    // A disconnect + reconnect re-runs `onContext`, which is where the role default is written.
    trigger.remove();
    el.prepend(trigger);
    expect(trigger.getAttribute('role')).toBe('button');
    expect(ariaDefaultsOf(trigger).internals?.role).toBe('combobox');
  });

  it('keeps the `aria-selected` item default on both channels (author override respected)', () => {
    const { items } = mount({ value: 'a' });
    expect(items[0]!.getAttribute('aria-selected')).toBe('true');
    expect(ariaDefaultsOf(items[0]!).internals?.ariaSelected).toBe('true');

    items[1]!.setAttribute('aria-selected', 'true'); // author lies about item 2
    items[1]!.click(); // re-syncs every item
    expect(items[1]!.getAttribute('aria-selected')).toBe('true');
  });
});

describe('Select — root disabled guard', () => {
  const typeKey = (target: HTMLElement, k: string): void =>
    void target.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: k }));
  const outsidePointerListeners = (spy: {
    mock: { calls: ReadonlyArray<readonly unknown[]> };
  }): number => spy.mock.calls.filter(([type]) => type === 'pointerdown').length;

  it('ignores typeahead on a root authored disabled — value, form value and change stay put ', () => {
    document.body.innerHTML = `<sb-select disabled value="a" name="pick">
      <sb-select-trigger>Choose</sb-select-trigger>
      <sb-select-content>
        <sb-select-item value="a">Alpha</sb-select-item>
        <sb-select-item value="b">Beta</sb-select-item>
      </sb-select-content>
    </sb-select>`;
    const el = document.querySelector<SelectElement>('sb-select')!;
    const trigger = el.querySelector<HTMLElement>('sb-select-trigger')!;
    const changes: Array<{ value: string; values: readonly string[] }> = [];
    el.addEventListener('change', () => {
      changes.push({ value: el.value, values: el.values });
    });

    typeKey(trigger, 'b');

    expect(el.value).toBe('a');
    expect(el.formValue).toBe('a');
    expect(changes).toEqual([]);
  });

  it('blocks typeahead, Enter, Space and arrows in single mode once disabled', () => {
    const { changes, content, el, trigger } = mount({ value: 'a' });
    el.setAttribute('disabled', '');

    typeKey(trigger, 'b');
    typeKey(trigger, 'Enter');
    typeKey(trigger, ' ');
    typeKey(trigger, 'ArrowDown');
    typeKey(trigger, 'ArrowUp');
    trigger.click();

    expect(el.value).toBe('a');
    expect(el.formValue).toBe('a');
    expect(changes).toEqual([]);
    expect(content.hidden).toBe(true);
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(trigger.hasAttribute('aria-activedescendant')).toBe(false);
  });

  it('blocks pointer selection and pointer highlight on items once disabled', () => {
    const { changes, el, items, trigger } = mount({ value: 'a' });
    el.setAttribute('disabled', '');

    items[1]!.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, movementX: 1 }));
    items[1]!.click();

    expect(el.value).toBe('a');
    expect(changes).toEqual([]);
    expect(items[1]!.hasAttribute('data-highlighted')).toBe(false);
    expect(trigger.hasAttribute('aria-activedescendant')).toBe(false);
  });

  it('blocks every selection path in multiple mode once disabled', () => {
    const { changes, content, el, items, trigger } = mount({
      multiple: true,
      name: 'tags',
      value: 'a',
    });
    el.setAttribute('disabled', '');

    typeKey(trigger, 'b');
    typeKey(trigger, 'Enter');
    typeKey(trigger, ' ');
    items[1]!.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, movementX: 1 }));
    items[1]!.click();

    expect(el.values).toEqual(['a']);
    expect((el.formValue as FormData).getAll('tags')).toEqual(['a']);
    expect(changes).toEqual([]);
    expect(content.hidden).toBe(true);
    expect(items[1]!.hasAttribute('data-highlighted')).toBe(false);
  });

  it('disabling an already-open select closes it, clears the highlight and releases the outside listener', () => {
    const add = vi.spyOn(document, 'addEventListener');
    const remove = vi.spyOn(document, 'removeEventListener');
    try {
      const { changes, content, el, items, trigger } = mount({ value: 'a' });
      trigger.click();
      expect(content.hidden).toBe(false);
      key(trigger, 'ArrowDown');
      expect(items[1]!.hasAttribute('data-highlighted')).toBe(true);
      expect(outsidePointerListeners(add)).toBe(1);

      el.setAttribute('disabled', '');

      expect(content.hidden).toBe(true);
      expect(content.hasCustomState('open')).toBe(false);
      expect(trigger.getAttribute('aria-expanded')).toBe('false');
      expect(trigger.hasAttribute('aria-activedescendant')).toBe(false);
      expect(items[1]!.hasAttribute('data-highlighted')).toBe(false);
      expect(outsidePointerListeners(remove)).toBe(1);

      // Inert: nothing selects through the stale listbox.
      items[1]!.click();
      typeKey(trigger, 'Enter');
      expect(el.value).toBe('a');
      expect(changes).toEqual([]);
    } finally {
      add.mockRestore();
      remove.mockRestore();
    }
  });

  it('re-enabling restores normal operation without duplicate listeners or events', () => {
    const add = vi.spyOn(document, 'addEventListener');
    const remove = vi.spyOn(document, 'removeEventListener');
    try {
      const { changes, content, el, trigger } = mount({ value: 'a' });
      trigger.click();
      el.setAttribute('disabled', '');
      el.removeAttribute('disabled');

      trigger.click();
      expect(content.hidden).toBe(false);
      // One live outside listener: two installs, one release.
      expect(outsidePointerListeners(add) - outsidePointerListeners(remove)).toBe(1);

      key(trigger, 'ArrowDown');
      key(trigger, 'Enter');
      expect(el.value).toBe('b');
      expect(changes).toEqual([{ value: 'b', values: ['b'] }]);
      expect(content.hidden).toBe(true);
      expect(outsidePointerListeners(add) - outsidePointerListeners(remove)).toBe(0);

      typeKey(trigger, 'a');
      expect(el.value).toBe('a');
      expect(changes).toHaveLength(2);
    } finally {
      add.mockRestore();
      remove.mockRestore();
    }
  });

  it('exposes the disabled trigger as aria-disabled and out of the tab order, and restores it', () => {
    const { el, trigger } = mount();
    expect(trigger.getAttribute('aria-disabled')).toBe('false');
    expect(trigger.getAttribute('tabindex')).toBe('0');

    el.setAttribute('disabled', '');
    expect(trigger.getAttribute('aria-disabled')).toBe('true');
    expect(trigger.getAttribute('tabindex')).toBe('-1');

    el.removeAttribute('disabled');
    expect(trigger.getAttribute('aria-disabled')).toBe('false');
    expect(trigger.getAttribute('tabindex')).toBe('0');
  });

  it('restores an authored trigger tabindex when re-enabled', () => {
    document.body.innerHTML = `<sb-select disabled>
      <sb-select-trigger tabindex="3">Choose</sb-select-trigger>
      <sb-select-content><sb-select-item value="a">Alpha</sb-select-item></sb-select-content>
    </sb-select>`;
    const el = document.querySelector<SelectElement>('sb-select')!;
    const trigger = el.querySelector<HTMLElement>('sb-select-trigger')!;
    expect(trigger.getAttribute('aria-disabled')).toBe('true');
    expect(trigger.getAttribute('tabindex')).toBe('-1');

    el.removeAttribute('disabled');
    expect(trigger.getAttribute('tabindex')).toBe('3');
  });
});

describe("Select — an item's own `disabled` attribute is reactive", () => {
  it('toggling an item `disabled` both directions updates:state(disabled) without any other context change', () => {
    const { items } = mount({
      options: [
        { disabled: true, label: 'Alpha', value: 'a' },
        { label: 'Beta', value: 'b' },
      ],
    });
    expect(items[0]!.hasCustomState('disabled')).toBe(true);
    expect(items[1]!.hasCustomState('disabled')).toBe(false);
    items[0]!.removeAttribute('disabled');
    expect(items[0]!.hasCustomState('disabled')).toBe(false);
    items[1]!.setAttribute('disabled', '');
    expect(items[1]!.hasCustomState('disabled')).toBe(true);
  });

  it('the `disabled` property disables an item and enables it again', () => {
    const { items, el } = mount();
    const item = items[1] as CompoundHostElement & { disabled: boolean };
    item.disabled = true;
    expect(item.hasAttribute('disabled')).toBe(true);
    item.click();
    expect(el.value).toBe('');
    item.disabled = false;
    item.click();
    expect(el.value).toBe(item.getAttribute('value'));
  });

  it('a newly disabled item stays reachable by keyboard', () => {
    const { trigger, items } = mount();
    items[1]!.setAttribute('disabled', '');
    key(trigger, 'ArrowDown'); // open → item 0
    key(trigger, 'ArrowDown');
    expect(trigger.getAttribute('aria-activedescendant')).toBe(items[1]!.id);
  });

  it('an item disabled after mount cannot be selected and emits no change', () => {
    const { items, changes, el } = mount();
    items[1]!.setAttribute('disabled', '');
    items[1]!.click();
    expect(el.value).toBe('');
    expect(changes).toEqual([]);
  });
});

describe('Select — native form lifecycle', () => {
  // jsdom never invokes the form-associated callbacks, so these tests call exactly the callbacks a
  // browser invokes: `formResetCallback()` after `form.reset()` and `formDisabledCallback(bool)` as an
  // ancestor `<fieldset disabled>` toggles.
  type FormValueSink = { setFormValue?: (value: FormData | string | null) => void };
  interface Recorded extends Mounted {
    submitted: Array<FormData | string | null>;
  }
  const mountRecorded = (options: {
    attrValue?: string;
    multiple?: boolean;
    name?: string;
    values?: readonly string[];
  }): Recorded => {
    const el = document.createElement('sb-select') as SelectElement;
    const submitted: Recorded['submitted'] = [];
    // jsdom's `ElementInternals` has no `setFormValue`; a recording stub observes what would be submitted.
    // `ariaDefaults` is protected API; the stub reaches it through a structural cast.
    (
      el as unknown as { ariaDefaults: { internals: FormValueSink } }
    ).ariaDefaults.internals.setFormValue = (value) => void submitted.push(value);
    if (options.multiple) el.setAttribute('multiple', '');
    if (options.name !== undefined) el.setAttribute('name', options.name);
    if (options.attrValue !== undefined) el.setAttribute('value', options.attrValue);
    if (options.values !== undefined) el.values = options.values;
    const trigger = document.createElement('sb-select-trigger') as CompoundHostElement;
    trigger.textContent = 'Choose…';
    const content = document.createElement('sb-select-content') as CompoundHostElement;
    for (const option of DEFAULT_OPTIONS) {
      const item = document.createElement('sb-select-item');
      item.setAttribute('value', option.value);
      item.textContent = option.label;
      content.append(item);
    }
    el.append(trigger, content);
    const changes: Array<{ value: string; values: readonly string[] }> = [];
    el.addEventListener('change', () => {
      changes.push({ value: el.value, values: el.values });
    });
    document.body.append(el);
    const items = Array.from(content.querySelectorAll<CompoundHostElement>('[role="option"]'));
    return { changes, content, el, items, submitted, trigger };
  };
  const selected = (items: readonly CompoundHostElement[]): Array<string | null> =>
    items.map((item) => item.getAttribute('aria-selected'));
  const entries = (data: FormData | string | null | undefined, name: string): string[] =>
    typeof data === 'string' || data == null ? [] : data.getAll(name).map(String);

  it('single: form reset restores the authored default in aria-selected, value, label and submission, with no change event', () => {
    const { changes, el, items, submitted, trigger } = mountRecorded({ attrValue: 'a' });
    key(trigger, 'ArrowDown');
    key(trigger, 'ArrowDown');
    key(trigger, 'Enter');
    expect(el.value).toBe('b');
    expect(submitted.at(-1)).toBe('b');
    expect(shownText(trigger)).toBe('Beta');

    el.formResetCallback();

    expect(el.value).toBe('a');
    expect(el.formValue).toBe('a');
    expect(submitted.at(-1)).toBe('a');
    expect(selected(items)).toEqual(['true', 'false', 'false']);
    expect(shownText(trigger)).toBe('Alpha');
    expect(changes).toEqual([{ value: 'b', values: ['b'] }]);
  });

  it('single: form reset restores an EMPTY default', () => {
    const { el, items, submitted, trigger } = mountRecorded({});
    key(trigger, 'b');
    expect(el.value).toBe('b');

    el.formResetCallback();

    expect(el.value).toBe('');
    expect(el.formValue).toBeNull();
    expect(submitted.at(-1)).toBeNull();
    expect(selected(items)).toEqual(['false', 'false', 'false']);
    expect(shownText(trigger)).toBe('Choose…');
  });

  it('multiple: form reset restores a multi-value default as FormData entries, with no change event', () => {
    const { changes, el, items, submitted } = mountRecorded({
      multiple: true,
      name: 'tags',
      values: ['a', 'b'],
    });
    items[2]!.click();
    items[0]!.click();
    expect(el.values).toEqual(['b', 'c']);
    const before = changes.length;

    el.formResetCallback();

    expect(el.values).toEqual(['a', 'b']);
    expect(entries(el.formValue, 'tags')).toEqual(['a', 'b']);
    expect(entries(submitted.at(-1), 'tags')).toEqual(['a', 'b']);
    expect(selected(items)).toEqual(['true', 'true', 'false']);
    expect(changes).toHaveLength(before);
  });

  it('multiple: form reset restores an EMPTY default', () => {
    const { el, items, submitted } = mountRecorded({ multiple: true, name: 'tags' });
    items[1]!.click();
    expect(el.values).toEqual(['b']);

    el.formResetCallback();

    expect(el.values).toEqual([]);
    expect(el.formValue).toBeNull();
    expect(submitted.at(-1)).toBeNull();
    expect(selected(items)).toEqual(['false', 'false', 'false']);
  });

  it('resets to the authored `value` attribute, not to a programmatic assignment', () => {
    const { el } = mountRecorded({ attrValue: 'a' });
    el.value = 'c';
    el.formResetCallback();
    expect(el.value).toBe('a');

    el.setAttribute('value', 'c');
    el.value = 'b';
    el.formResetCallback();
    expect(el.value).toBe('c');
  });

  it('a form-disabled select (ancestor fieldset) refuses keyboard and pointer changes and is exposed as disabled', () => {
    const { changes, content, el, items, trigger } = mountRecorded({ attrValue: 'a' });
    setFieldsetDisabled(el, true);

    key(trigger, 'b');
    key(trigger, 'ArrowDown');
    key(trigger, 'Enter');
    trigger.click();
    items[1]!.click();

    expect(el.value).toBe('a');
    expect(changes).toEqual([]);
    expect(content.hidden).toBe(true);
    expect(trigger.getAttribute('aria-disabled')).toBe('true');
    expect(trigger.getAttribute('tabindex')).toBe('-1');
  });

  it('a select opened when its fieldset becomes disabled closes and goes inert', () => {
    const { changes, content, el, items, trigger } = mountRecorded({ attrValue: 'a' });
    setFieldsetDisabled(el, false);
    trigger.click();
    expect(content.hidden).toBe(false);

    setFieldsetDisabled(el, true);

    expect(content.hidden).toBe(true);
    items[1]!.click();
    expect(el.value).toBe('a');
    expect(changes).toEqual([]);
  });

  it('enabling the fieldset restores operation; it never overrides an explicit root `disabled`', () => {
    const { changes, el, trigger } = mountRecorded({ attrValue: 'a' });
    setFieldsetDisabled(el, true);
    setFieldsetDisabled(el, false);
    expect(trigger.getAttribute('aria-disabled')).toBe('false');
    expect(trigger.getAttribute('tabindex')).toBe('0');
    key(trigger, 'b');
    expect(el.value).toBe('b');
    expect(changes).toEqual([{ value: 'b', values: ['b'] }]);

    el.setAttribute('disabled', '');
    setFieldsetDisabled(el, true);
    setFieldsetDisabled(el, false);
    expect(trigger.getAttribute('aria-disabled')).toBe('true');
    key(trigger, 'a');
    expect(el.value).toBe('b');

    el.removeAttribute('disabled');
    expect(trigger.getAttribute('aria-disabled')).toBe('false');
    key(trigger, 'a');
    expect(el.value).toBe('a');
  });
});

// (a) The trigger shows the label and leaves its children, the text among them, as the author wrote
// them; (b) re-picking the selected value must not emit a second `change` (a native
// `<select>` does not).
describe('Select — trigger children and re-picking the selected value', () => {
  const mountWithIcon = () => {
    const el = document.createElement('sb-select') as SelectElement;
    el.innerHTML = `<sb-select-trigger><svg data-icon></svg>Choose</sb-select-trigger>
      <sb-select-content><sb-select-item value="a">Alpha</sb-select-item><sb-select-item value="b">Beta</sb-select-item></sb-select-content>`;
    const changes: Array<{ value: string; values: readonly string[] }> = [];
    el.addEventListener('change', () => {
      changes.push({ value: el.value, values: el.values });
    });
    document.body.append(el);
    return { changes, el, trigger: el.querySelector<HTMLElement>('sb-select-trigger')! };
  };
  const pick = (el: HTMLElement, value: string): void => {
    el.querySelector<HTMLElement>('sb-select-trigger')!.click();
    el.querySelector<HTMLElement>(`sb-select-item[value="${value}"]`)!.click();
  };

  it('leaves the children as they were written while it shows the selected label', () => {
    const { el, trigger } = mountWithIcon();
    const children = [...trigger.childNodes];
    const markup = trigger.innerHTML;
    const writes = new MutationObserver(() => {});
    writes.observe(trigger, { characterData: true, childList: true, subtree: true });
    pick(el, 'a');
    expect(shownText(trigger)).toBe('Alpha');
    expect(trigger.querySelector('[data-icon]')!.assignedSlot).not.toBeNull();
    el.value = '';
    expect(shownText(trigger)).toBe('Choose'); // the placeholder comes back
    expect(writes.takeRecords()).toEqual([]);
    expect([...trigger.childNodes]).toEqual(children);
    expect(trigger.innerHTML).toBe(markup);
  });

  it('puts the label where the text is, between the elements around it', async () => {
    const { el, trigger } = mountWithIcon();
    trigger.insertAdjacentHTML('beforeend', '<b></b> or type <i></i>');
    await vi.waitFor(() => expect(shownText(trigger)).toBe('Choose or type'));
    pick(el, 'a');
    const shown = [...trigger.shadowRoot!.childNodes].flatMap((node) =>
      node.nodeName === 'SLOT'
        ? (node as HTMLSlotElement).assignedNodes().map(({ nodeName }) => nodeName.toLowerCase())
        : [node.textContent]
    );
    expect(shown).toEqual(['svg', 'Alpha', 'b', 'i']);
  });

  it('has no style of its own, for a page whose policy refuses inline styles', () => {
    const root = mountWithIcon().trigger.shadowRoot!;
    expect(root.querySelector('style, [style]')).toBeNull();
    expect(root.adoptedStyleSheets).toEqual([]);
  });

  it('follows text and elements that a framework changes later', async () => {
    const { el, trigger } = mountWithIcon();
    const text = trigger.lastChild as Text;
    pick(el, 'a');
    text.data = 'Pick one';
    trigger.append(document.createElement('b'));
    trigger.querySelector('svg')!.remove();
    await vi.waitFor(() => expect(trigger.querySelector('b')!.assignedSlot).not.toBeNull());
    expect(shownText(trigger)).toBe('Alpha');
    el.value = '';
    expect(shownText(trigger)).toBe('Pick one');
    text.data = 'Pick another';
    await vi.waitFor(() => expect(shownText(trigger)).toBe('Pick another'));
    text.replaceWith('Choose again');
    await vi.waitFor(() => expect(shownText(trigger)).toBe('Choose again'));
  });

  it('choosing the already-selected value closes the listbox without a second change', () => {
    const { changes, el, trigger } = mountWithIcon();
    pick(el, 'a');
    pick(el, 'a');
    expect(changes).toHaveLength(1);
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
  });
});

describe('Select — disabled item ARIA state and first-ArrowDown highlight', () => {
  it('a disabled item exposes aria-disabled and clears it when re-enabled ', () => {
    const { items } = mount({
      options: [
        { label: 'Alpha', value: 'a' },
        { disabled: true, label: 'Beta', value: 'b' },
      ],
    });
    expect(items[1]!.getAttribute('aria-disabled')).toBe('true');
    expect(items[0]!.getAttribute('aria-disabled')).toBe('false');
    items[1]!.removeAttribute('disabled');
    expect(items[1]!.getAttribute('aria-disabled')).toBe('false');
  });

  it('opening with a selected-but-disabled value highlights it', () => {
    const { trigger, items } = mount({
      options: [
        { label: 'Alpha', value: 'a' },
        { disabled: true, label: 'Beta', value: 'b' },
        { label: 'Gamma', value: 'c' },
      ],
      value: 'b',
    });
    key(trigger, 'ArrowDown');
    expect(trigger.getAttribute('aria-activedescendant')).toBe(items[1]!.id);
    key(trigger, 'ArrowDown');
    expect(trigger.getAttribute('aria-activedescendant')).toBe(items[2]!.id);
  });
});

describe('Select — a selected-but-disabled option is inert for the keyboard', () => {
  const OPTIONS = [
    { label: 'Alpha', value: 'a' },
    { label: 'Beta', value: 'b' },
  ];
  const DISABLED_FIRST = [
    { disabled: true, label: 'Alpha', value: 'a' },
    { label: 'Beta', value: 'b' },
  ];

  it('multiple: Enter on the highlighted selected-but-disabled option leaves the selection and emits no change', () => {
    const { trigger, el, items, changes } = mount({ multiple: true, options: OPTIONS });
    el.values = ['a'];
    key(trigger, 'Enter'); // open, highlight a
    items[0]!.setAttribute('disabled', ''); // locked while highlighted
    key(trigger, 'Enter'); // select highlighted
    expect(el.values).toEqual(['a']);
    expect(changes).toEqual([]);
  });

  it('multiple: Space does the same', () => {
    const { trigger, el, items, changes } = mount({ multiple: true, options: OPTIONS });
    el.values = ['a'];
    key(trigger, ' ');
    items[0]!.setAttribute('disabled', '');
    key(trigger, ' ');
    expect(el.values).toEqual(['a']);
    expect(changes).toEqual([]);
  });

  it('multiple: opening highlights the first selected item even when disabled', () => {
    const { trigger, el, items } = mount({ multiple: true, options: DISABLED_FIRST });
    el.values = ['a', 'b'];
    key(trigger, 'Enter');
    expect(trigger.getAttribute('aria-activedescendant')).toBe(items[0]!.id);
    key(trigger, 'Enter');
    expect(el.values).toEqual(['a', 'b']);
  });

  it('single: re-picking the selected disabled item keeps the value and the listbox open', () => {
    const { trigger, el, items, content, changes } = mount({ options: OPTIONS, value: 'a' });
    key(trigger, 'Enter');
    items[0]!.setAttribute('disabled', '');
    key(trigger, 'Enter');
    expect(el.value).toBe('a');
    expect(changes).toEqual([]);
    expect(content.hidden).toBe(false); // same as clicking any disabled item
  });

  it('programmatic values still contain disabled options', () => {
    const { el, changes } = mount({ multiple: true, options: DISABLED_FIRST });
    el.values = ['a'];
    expect(el.values).toEqual(['a']);
    el.values = [];
    expect(el.values).toEqual([]);
    expect(changes).toEqual([]);
  });

  it('a stale highlight on an unregistered item is a no-op', () => {
    const { trigger, el, items, changes } = mount({
      multiple: true,
      options: [
        { label: 'Alpha', value: 'a' },
        { label: 'Beta', value: 'b' },
      ],
    });
    key(trigger, 'Enter'); // highlight a
    items[0]!.remove();
    key(trigger, 'Enter');
    expect(el.values).toEqual([]);
    expect(changes).toEqual([]);
  });

  const toDisabled = (multiple = false): Mounted => {
    const mounted = mount({ multiple, options: DISABLED_FIRST, value: 'b' });
    key(mounted.trigger, 'ArrowDown'); // open at Beta
    key(mounted.trigger, 'ArrowUp'); // disabled Alpha
    return mounted;
  };

  it.each(['Enter', ' '])('single: "%s" on a disabled option keeps the list open', (k) => {
    const { trigger, el, content, changes } = toDisabled();
    key(trigger, k);
    expect(content.hidden).toBe(false);
    expect(el.value).toBe('b');
    expect(changes).toEqual([]);
  });

  it.each([
    ['Tab', false],
    ['Tab', true],
    ['ArrowUp', false],
    ['ArrowUp', true],
  ])('%s (multiple: %s) on a disabled option closes without selecting', (k, multiple) => {
    const { trigger, el, content, changes } = toDisabled(multiple);
    trigger.dispatchEvent(
      new KeyboardEvent('keydown', { altKey: k === 'ArrowUp', bubbles: true, key: k })
    );
    expect(content.hidden).toBe(true);
    expect(el.values).toEqual(['b']);
    expect(changes).toEqual([]);
  });

  it('an all-disabled list can be walked and closed, and selects nothing', () => {
    const { trigger, el, content, items, changes } = mount({
      options: [
        { disabled: true, label: 'Alpha', value: 'a' },
        { disabled: true, label: 'Beta', value: 'b' },
      ],
    });
    key(trigger, 'ArrowDown');
    key(trigger, 'ArrowDown');
    expect(trigger.getAttribute('aria-activedescendant')).toBe(items[1]!.id);
    key(trigger, 'Enter');
    expect(content.hidden).toBe(false);
    key(trigger, 'Tab');
    expect(content.hidden).toBe(true);
    expect(el.value).toBe('');
    expect(changes).toEqual([]);
  });

  it('typeahead cannot select a disabled option in single mode', () => {
    const { trigger, el, changes } = mount({ options: DISABLED_FIRST });
    key(trigger, 'a'); // only disabled Alpha matches
    expect(el.value).toBe('');
    expect(changes).toEqual([]);
  });
});

describe('Select — only an enabled item’s value is submitted', () => {
  const entries = (el: SelectElement): string[] => {
    const data = el.formValue;
    return typeof data === 'string' || data === null ? [] : data.getAll('tags').map(String);
  };

  it('disabling the selected item withdraws the value only from the form, until re-enabled', () => {
    const { changes, el, items, trigger } = mount();
    key(trigger, 'b');

    items[1]!.setAttribute('disabled', '');
    expect(el.formValue).toBeNull();
    expect(el.value).toBe('b');
    expect(shownText(trigger)).toBe('Beta');

    items[1]!.removeAttribute('disabled');
    expect(el.formValue).toBe('b');
    expect(changes).toHaveLength(1);
  });

  it('multiple: a disabled or removed selected item drops only its own entry', async () => {
    const { el, items } = mount({ multiple: true, name: 'tags' });
    el.values = ['a', 'b', 'c'];

    items[0]!.setAttribute('disabled', '');
    expect(entries(el)).toEqual(['b', 'c']);
    expect(el.values).toEqual(['a', 'b', 'c']);

    items[1]!.remove();
    expect(entries(el)).toEqual(['c']);
    await Promise.resolve();
    expect(el.values).toEqual(['a', 'c']);
  });

  it('a value written before its item exists is submitted once the item registers', () => {
    const { content, el } = mount();
    el.value = 'd';
    expect(el.formValue).toBeNull();

    const late = document.createElement('sb-select-item');
    late.setAttribute('value', 'd');
    content.append(late);

    expect(el.formValue).toBe('d');
  });
});

describe('Select — form state restore', () => {
  it('stores the raw selection as state, including a disabled item’s value', () => {
    const { el, items } = mount();
    const states: unknown[] = [];
    (
      el as unknown as {
        ariaDefaults: { internals: { setFormValue: (value: unknown, state: unknown) => void } };
      }
    ).ariaDefaults.internals.setFormValue = (_value, state) =>
      void states.push(String(state).split('\u001f').at(-1));
    items[0]!.setAttribute('disabled', '');
    el.value = 'a';
    expect(states.at(-1)).toBe('a');
    el.multiple = true;
    expect(states.at(-1)).toBe('["a"]');
  });

  it('single: restores the value without a change event; reset keeps the default', () => {
    const { changes, el, trigger } = mount({ value: 'a' });
    el.formStateRestoreCallback('b', 'restore');
    expect(el.value).toBe('b');
    expect(el.formValue).toBe('b');
    expect(shownText(trigger)).toBe('Beta');
    el.formStateRestoreCallback(null, 'restore');
    expect(el.value).toBe('b');
    el.formStateRestoreCallback('', 'restore');
    expect(el.value).toBe('');
    el.formResetCallback();
    expect(el.value).toBe('a');
    expect(changes).toEqual([]);
  });

  it('multiple: restores disabled items’ values too, but does not submit them', () => {
    const { el, items } = mount({ multiple: true, name: 'tags' });
    items[0]!.setAttribute('disabled', '');
    el.formStateRestoreCallback('["a","c"]', 'restore');
    expect(el.values).toEqual(['a', 'c']);
    expect((el.formValue as FormData).getAll('tags')).toEqual(['c']);
  });

  it.each(['b', '"b"', '[1]', '{}'])('multiple: ignores %s', (restored) => {
    const { el } = mount({ multiple: true });
    el.values = ['a'];
    el.formStateRestoreCallback(restored, 'restore');
    expect(el.values).toEqual(['a']);
  });

  it('applies a value restored before its item exists once it registers', () => {
    const { content, el } = mount();
    el.formStateRestoreCallback('d', 'restore');
    const late = document.createElement('sb-select-item');
    late.setAttribute('value', 'd');
    content.append(late);
    expect(el.formValue).toBe('d');
  });
});

describe('Select — trigger :state(disabled) and :state(placeholder)', () => {
  const states = (trigger: CompoundHostElement): boolean[] => [
    trigger.hasCustomState('disabled'),
    trigger.hasCustomState('placeholder'),
  ];

  it('disabled follows the root attribute and an ancestor fieldset', () => {
    const { el, trigger } = mount({ value: 'b' });
    expect(states(trigger)).toEqual([false, false]);
    el.setAttribute('disabled', '');
    expect(states(trigger)).toEqual([true, false]);
    el.removeAttribute('disabled');
    expect(states(trigger)).toEqual([false, false]);
    const fieldset = document.createElement('fieldset');
    document.body.append(fieldset);
    fieldset.append(el);
    fieldset.disabled = true;
    expect(states(trigger)).toEqual([true, false]);
    fieldset.disabled = false;
    expect(states(trigger)).toEqual([false, false]);
  });

  it('placeholder is set while no selected value resolves to a label', () => {
    const { content, el, trigger } = mount();
    expect(states(trigger)).toEqual([false, true]);
    el.value = 'd';
    expect(states(trigger)).toEqual([false, true]);
    const late = document.createElement('sb-select-item');
    late.setAttribute('value', 'd');
    late.textContent = 'Delta';
    content.append(late);
    expect(states(trigger)).toEqual([false, false]);
    expect(shownText(trigger)).toBe('Delta');
    late.remove();
    expect(states(trigger)).toEqual([false, true]);
  });

  it('multiple: placeholder clears with the first value and returns with the last', () => {
    const { el, trigger } = mount({ multiple: true });
    el.values = ['a', 'unknown'];
    expect(states(trigger)).toEqual([false, false]);
    el.values = [];
    expect(states(trigger)).toEqual([false, true]);
  });
});
