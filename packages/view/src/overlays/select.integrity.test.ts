// Select value/option-set integrity, form contribution timing and lifecycle, and per-highlight write
// counts.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import {
  defineSelect,
  SelectContentElement,
  SelectElement,
  SelectItemElement,
  SelectTriggerElement,
} from './select.js';
import { shownText } from './select.test.support.js';

beforeAll(() => defineSelect('zz'));
afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

function mount(value: string | null, n = 3) {
  const el = document.createElement('zz-select') as SelectElement;
  if (value !== null) el.setAttribute('value', value);
  el.setAttribute('name', 'state');
  const trigger = document.createElement('zz-select-trigger');
  trigger.textContent = 'Choose…';
  const content = document.createElement('zz-select-content');
  const labels =
    n === 3
      ? [
          ['a', 'Alpha'],
          ['b', 'Beta'],
          ['c', 'Gamma'],
        ]
      : Array.from({ length: n }, (_, i) => [`v${i}`, `Option ${i}`]);
  for (const [v, l] of labels) {
    const i = document.createElement('zz-select-item');
    i.setAttribute('value', v!);
    i.textContent = l!;
    content.append(i);
  }
  el.append(trigger, content);
  document.body.append(el);
  return { el, trigger, content };
}

const tick = (): Promise<void> => Promise.resolve();

describe('Select value integrity', () => {
  it('removing the selected item leaves formValue and the trigger label in agreement', async () => {
    const { el, trigger, content } = mount('b');
    expect(shownText(trigger)).toBe('Beta');
    content.querySelector('[value="b"]')!.remove();
    await tick();
    expect(shownText(trigger)).toBe('Choose…');
    expect(el.formValue).toBeNull();
    expect(el.value).toBe('');
  });

  it('an item moved (re-inserted) in the same task keeps its selection', async () => {
    const { el, trigger, content } = mount('b');
    const item = content.querySelector('[value="b"]')!;
    content.prepend(item);
    await tick();
    expect(el.value).toBe('b');
    expect(shownText(trigger)).toBe('Beta');
  });

  it('move + el.value = "" shows the authored placeholder and stays empty', () => {
    const { el, trigger } = mount('b');
    expect(shownText(trigger)).toBe('Beta');
    el.value = '';
    expect(shownText(trigger)).toBe('Choose…');
    el.value = 'b';
    const holder = document.createElement('div');
    document.body.append(holder);
    holder.append(el);
    el.value = '';
    expect(shownText(trigger)).toBe('Choose…');
    expect(el.value).toBe('');
  });

  it('clearing then moving the element does not resurrect the value attribute', () => {
    const { el } = mount('b');
    el.value = '';
    const holder = document.createElement('div');
    document.body.append(holder);
    holder.append(el);
    expect(el.value).toBe('');
  });

  it('changing an item value attribute updates id and aria-selected in the same tick', () => {
    const { el, content } = mount('b');
    const item = content.querySelector<HTMLElement>('[value="b"]')!;
    const oldId = item.id;
    expect(item.getAttribute('aria-selected')).toBe('true');
    item.setAttribute('value', 'zzz');
    expect(el.value).toBe('b');
    expect(item.getAttribute('aria-selected')).toBe('false');
    expect(item.id).not.toBe(oldId);
    item.setAttribute('value', 'b');
    expect(item.getAttribute('aria-selected')).toBe('true');
    expect(item.id).toBe(oldId);
  });
});

describe('Select per-highlight work', () => {
  it('one highlight move on N=300 writes aria-selected / data-highlighted on <= 2 rows', () => {
    const { trigger } = mount(null, 300);
    trigger.click();
    const setAttr = vi.spyOn(Element.prototype, 'setAttribute');
    const toggle = vi.spyOn(Element.prototype, 'toggleAttribute');
    trigger.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowDown' }));
    const ariaSelectedWrites = setAttr.mock.calls.filter(([n]) => n === 'aria-selected').length;
    expect(ariaSelectedWrites).toBeLessThanOrEqual(2);
    expect(toggle.mock.calls.length).toBeLessThanOrEqual(2);
  });

  it('the trigger label is not written again while it is the same', () => {
    const { trigger } = mount('v1', 30);
    trigger.click();
    const textWrites = vi.spyOn(CharacterData.prototype, 'data', 'set');
    const assigned = vi.spyOn(HTMLSlotElement.prototype, 'assign');
    trigger.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowDown' }));
    expect(textWrites).not.toHaveBeenCalled();
    expect(assigned).not.toHaveBeenCalled();
  });
});

/** `select` in a `<form>` in the document; every `change` and the `submit` a change handler requests
 * record what `FormData` holds at that instant. */
function inForm(select: SelectElement) {
  const form = document.createElement('form');
  const changed: string[][] = [];
  const submitted: string[][] = [];
  const read = (): string[] => new FormData(form).getAll('state').map(String);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    submitted.push(read());
  });
  form.addEventListener('change', () => {
    changed.push(read());
    form.requestSubmit();
  });
  form.append(select);
  document.body.append(form);
  return { changed, form, read, submitted };
}

type Activate = (trigger: HTMLElement, content: HTMLElement, value: string) => Promise<void>;

const activations: readonly (readonly [string, Activate])[] = [
  [
    'pointer',
    async (trigger, content, value) => {
      if (content.hidden) await userEvent.click(trigger);
      await userEvent.click(content.querySelector(`[value="${value}"]`)!);
    },
  ],
  [
    'keyboard',
    async (trigger, content, value) => {
      trigger.focus();
      if (content.hidden) await userEvent.keyboard('{ArrowDown}');
      const index = [...content.children].findIndex((i) => i.getAttribute('value') === value);
      await userEvent.keyboard(`{Home}${'{ArrowDown}'.repeat(index)}{Enter}`);
    },
  ],
];

describe.each(activations)('Select form value inside change (%s)', (_name, activate) => {
  it('single: change and a submit made there carry the new choice', async () => {
    const { el, trigger, content } = mount('a');
    const { changed, submitted } = inForm(el);
    await activate(trigger, content, 'b');
    expect(changed).toEqual([['b']]);
    expect(submitted).toEqual([['b']]);
    expect(content.hidden).toBe(true);
    expect(document.activeElement).toBe(trigger);
    await activate(trigger, content, 'b');
    expect(changed).toEqual([['b']]);
  });

  it('multiple: adding, removing and removing the last value are submitted at once', async () => {
    const { el, trigger, content } = mount(null);
    el.multiple = true;
    el.values = ['a'];
    const stored = vi.spyOn(ElementInternals.prototype, 'setFormValue');
    const { changed, submitted, form } = inForm(el);
    const restorable: unknown[] = [];
    form.addEventListener('change', () =>
      // Without the mark that says whose state it is.
      restorable.push(String(stored.mock.lastCall?.[1]).split('\u001f').at(-1))
    );
    await activate(trigger, content, 'b');
    await activate(trigger, content, 'a');
    await activate(trigger, content, 'b');
    expect(changed).toEqual([['a', 'b'], ['b'], []]);
    expect(submitted).toEqual(changed);
    expect(restorable).toEqual(['["a","b"]', '["b"]', '[]']);
    expect(content.hidden).toBe(false);
  });

  it.each([false, true])(
    'a selection a change handler writes is kept (multiple: %s)',
    async (multiple) => {
      const { el, trigger, content } = mount(null);
      el.multiple = multiple;
      const { changed, read, form } = inForm(el);
      form.addEventListener('change', () => {
        el.values = ['c'];
      });
      await activate(trigger, content, 'b');
      expect(changed).toEqual([['b']]);
      expect(el.values).toEqual(['c']);
      expect(read()).toEqual(['c']);
    }
  );
});

let lateCount = 0;

/** Parts authored under a tag prefix nothing has defined yet, and `define()` to register them. */
function undefinedSelect() {
  const prefix = `zz-late${(lateCount += 1)}`;
  const el = document.createElement(`${prefix}-select`) as SelectElement;
  el.setAttribute('name', 'state');
  const trigger = document.createElement(`${prefix}-select-trigger`);
  const content = document.createElement(`${prefix}-select-content`);
  for (const value of ['a', 'b', 'c']) {
    const item = document.createElement(`${prefix}-select-item`);
    item.setAttribute('value', value);
    item.textContent = value;
    content.append(item);
  }
  el.append(trigger, content);
  const define = async (): Promise<void> => {
    customElements.define(`${prefix}-select`, class extends SelectElement {});
    customElements.define(`${prefix}-select-trigger`, class extends SelectTriggerElement {});
    customElements.define(`${prefix}-select-content`, class extends SelectContentElement {});
    customElements.define(`${prefix}-select-item`, class extends SelectItemElement {});
    await tick();
  };
  return { content, define, el, trigger };
}

function move(el: SelectElement): () => string[] {
  const form = document.createElement('form');
  document.body.append(form);
  form.append(el);
  return () => new FormData(form).getAll('state').map(String);
}

describe('Select keeps property writes across connection and definition', () => {
  it('multiple/values written to a detached select survive connection and moves', async () => {
    const el = document.createElement('zz-select') as SelectElement;
    el.setAttribute('name', 'state');
    el.multiple = true;
    el.values = ['a', 'b'];
    const content = document.createElement('zz-select-content');
    el.append(content);
    const changes = vi.fn();
    el.addEventListener('change', changes);
    const { read, form } = inForm(el);
    // Items register after the root connected.
    for (const value of ['a', 'b']) {
      const item = document.createElement('zz-select-item');
      item.setAttribute('value', value);
      content.append(item);
    }
    expect(read()).toEqual(['a', 'b']);
    expect(content.getAttribute('aria-multiselectable')).toBe('true');
    const moved = move(el);
    expect(el.multiple).toBe(true);
    expect(moved()).toEqual(['a', 'b']);
    form.reset();
    expect(changes).not.toHaveBeenCalled();
  });

  it('multiple/values written before definition reach the accessors', async () => {
    const { el, content, trigger, define } = undefinedSelect();
    el.multiple = true;
    el.values = ['a', 'b'];
    const changes = vi.fn();
    el.addEventListener('change', changes);
    const { form, read } = inForm(el);
    content.children[1]!.setAttribute('disabled', '');
    await define();
    // A disabled value stays selected and is not submitted.
    expect(el.values).toEqual(['a', 'b']);
    expect(read()).toEqual(['a']);
    expect(content.getAttribute('aria-multiselectable')).toBe('true');
    content.children[1]!.removeAttribute('disabled');
    expect(read()).toEqual(['a', 'b']);
    const moved = move(el);
    expect(moved()).toEqual(['a', 'b']);
    expect(changes).not.toHaveBeenCalled();

    trigger.click();
    (content.children[2] as HTMLElement).click();
    expect(moved()).toEqual(['a', 'b', 'c']);
    // Native reset restores the selection held at first connection.
    (el.closest('form') as HTMLFormElement).reset();
    expect(moved()).toEqual(['a', 'b']);
    el.formStateRestoreCallback('["c"]', 'restore');
    expect(moved()).toEqual(['c']);
    expect(form.isConnected).toBe(true);
    // The upgraded properties are accessors: later writes reach the form.
    el.values = ['b'];
    expect(moved()).toEqual(['b']);
  });

  it.each(['value', 'values'] as const)(
    'a single `%s` written before definition is submitted and is the reset default',
    async (property) => {
      const { el, define } = undefinedSelect();
      if (property === 'value') el.value = 'b';
      else el.values = ['b'];
      const { form, read } = inForm(el);
      await define();
      expect(read()).toEqual(['b']);
      el.value = 'c';
      expect(read()).toEqual(['c']);
      form.reset();
      expect(read()).toEqual(['b']);
    }
  );

  it('a property written before definition overrides the attribute, which stays the default', async () => {
    const { el, content, define } = undefinedSelect();
    el.setAttribute('multiple', '');
    el.setAttribute('value', 'a');
    el.multiple = false;
    el.value = 'b';
    const { form, read } = inForm(el);
    await define();
    expect(el.multiple).toBe(false);
    expect(read()).toEqual(['b']);
    expect(content.hasAttribute('aria-multiselectable')).toBe(false);
    form.reset();
    expect(read()).toEqual(['a']);
  });

  it('later `multiple` attribute toggles override the property and update the listbox', () => {
    const { el, content } = mount(null);
    const { read } = inForm(el);
    el.multiple = true;
    el.values = ['a', 'b'];
    expect(content.getAttribute('aria-multiselectable')).toBe('true');
    el.setAttribute('multiple', '');
    el.removeAttribute('multiple');
    expect(el.multiple).toBe(false);
    expect(read()).toEqual(['a']);
    expect(content.hasAttribute('aria-multiselectable')).toBe(false);
    el.setAttribute('multiple', '');
    expect(read()).toEqual(['a', 'b']);
    expect(content.getAttribute('aria-multiselectable')).toBe('true');
  });
});
