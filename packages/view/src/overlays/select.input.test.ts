// `<sb-select>` driven by real input: where focus ends up, what a held key does, type-ahead, and the
// highlight while the set of options changes.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { defineSelect, SelectElement } from './select.js';
import { toast } from './toast.js';
import { ToasterElement } from './toaster-element.js';

beforeAll(() => {
  defineSelect('sb');
  if (!customElements.get('sb-toaster')) customElements.define('sb-toaster', ToasterElement);
});

afterEach(() => {
  document.body.replaceChildren();
});

function mount(items: string, attributes = '') {
  document.body.innerHTML = `<input id="other" /><div id="to"></div><sb-select ${attributes}>
    <sb-select-trigger>Choose</sb-select-trigger>
    <sb-select-content>${items}</sb-select-content>
  </sb-select>`;
  const select = document.querySelector<SelectElement>('sb-select')!;
  const trigger = select.querySelector<HTMLElement>('sb-select-trigger')!;
  const content = select.querySelector<HTMLElement>('sb-select-content')!;
  const changes: string[] = [];
  select.addEventListener('change', () => changes.push(select.values.join(',')));
  return { changes, content, select, trigger };
}

const item = (value: string, label = value, attributes = ''): string =>
  `<sb-select-item value="${value}" ${attributes}>${label}</sb-select-item>`;

const LETTERS = item('a', 'Alpha') + item('b', 'Beta') + item('c', 'Bravo');

const highlighted = (trigger: Element): string | null => {
  const id = trigger.getAttribute('aria-activedescendant');
  return id === null ? null : (document.getElementById(id)?.getAttribute('value') ?? `gone:${id}`);
};

describe('Select: closing because focus left does not take it back', () => {
  it('leaves focus where a script moves it', async () => {
    const { content, trigger } = mount(LETTERS);
    await userEvent.click(trigger);
    const other = document.getElementById('other')!;
    other.focus();
    expect(content.hidden).toBe(true);
    expect(document.activeElement).toBe(other);
  });

  it('lets F6 reach a toast', async () => {
    const toaster = document.createElement('sb-toaster');
    const { content, trigger } = mount(LETTERS);
    document.body.append(toaster);
    toast.error('Failed');
    await userEvent.click(trigger);
    await userEvent.keyboard('{F6}');
    expect(content.hidden).toBe(true);
    expect(toaster.contains(document.activeElement)).toBe(true);
    await userEvent.click(toaster.querySelector('button')!);
  });

  it('returns focus to the trigger on Escape', async () => {
    const { trigger } = mount(LETTERS);
    await userEvent.click(trigger);
    await userEvent.keyboard('{Escape}');
    expect(document.activeElement).toBe(trigger);
  });
});

describe('Select: a held key acts once', () => {
  it.each(['{Enter>4/}', '[Space>4/]', '{Alt>}{ArrowUp>4/}{/Alt}'])(
    '%s on a closed empty select opens the list and chooses nothing',
    async (keys) => {
      const { changes, content, select, trigger } = mount(LETTERS);
      trigger.focus();
      await userEvent.keyboard(keys);
      expect(content.hidden).toBe(false);
      expect(select.value).toBe('');
      expect(changes).toEqual([]);
    }
  );

  it.each(['{Enter>4/}', '[Space>4/]'])(
    '%s in an open multiple select toggles the highlighted option once',
    async (keys) => {
      const { changes, trigger } = mount(LETTERS, 'multiple');
      trigger.focus();
      await userEvent.keyboard('{ArrowDown}');
      await userEvent.keyboard(keys);
      expect(changes).toEqual(['a']);
    }
  );
});

describe('Select: the trigger tab stop', () => {
  it.each([
    ['', '0'],
    ['tabindex="3"', '3'],
  ])('a select moved while disabled is a Tab stop once enabled (%s)', (authored, expected) => {
    document.body.innerHTML = `<div id="to"></div><sb-select disabled>
      <sb-select-trigger ${authored}>Choose</sb-select-trigger>
      <sb-select-content>${LETTERS}</sb-select-content>
    </sb-select>`;
    const select = document.querySelector<SelectElement>('sb-select')!;
    document.getElementById('to')!.append(select);
    select.removeAttribute('disabled');
    expect(select.querySelector('sb-select-trigger')!.getAttribute('tabindex')).toBe(expected);
  });
});

describe('Select: the highlighted option is removed', () => {
  it('stops naming it in aria-activedescendant', async () => {
    const { select, trigger } = mount(LETTERS, 'value="b"');
    await userEvent.click(trigger);
    select.querySelector('sb-select-item[value="b"]')!.remove();
    await Promise.resolve();
    expect(highlighted(trigger)).toBeNull();
    await userEvent.keyboard('{ArrowDown}');
    expect(highlighted(trigger)).toBe('a');
  });

  it('keeps the highlight of an option that a reorder moves', async () => {
    const { content, trigger } = mount(LETTERS, 'value="b"');
    await userEvent.click(trigger);
    content.prepend(content.querySelector('sb-select-item[value="b"]')!);
    await Promise.resolve();
    expect(highlighted(trigger)).toBe('b');
  });
});

describe('Select: type-ahead', () => {
  it('cycles through the matches when a letter repeats', async () => {
    const { select, trigger } = mount(LETTERS);
    trigger.focus();
    await userEvent.keyboard('b');
    expect(select.value).toBe('b');
    await userEvent.keyboard('b');
    expect(select.value).toBe('c');
    await userEvent.keyboard('b');
    expect(select.value).toBe('b');
  });

  it('cycles the highlight of an open list', async () => {
    const { trigger } = mount(LETTERS);
    await userEvent.click(trigger);
    await userEvent.keyboard('bb');
    expect(highlighted(trigger)).toBe('c');
  });

  it('finds an option by its name, not by hidden decoration', async () => {
    const { select, trigger } = mount(
      item('a', 'Alpha') +
        item('b', '<span aria-hidden="true">* </span>Beta') +
        item('g', 'G', 'aria-label="Gamma"')
    );
    trigger.focus();
    await userEvent.keyboard('b');
    expect(select.value).toBe('b');
    // A new select forgets the typed letter.
    document.getElementById('to')!.append(select);
    trigger.focus();
    await userEvent.keyboard('gam');
    expect(select.value).toBe('g');
  });

  it('opens on Space after the select was moved during a search', async () => {
    const { content, select, trigger } = mount(LETTERS);
    trigger.focus();
    await userEvent.keyboard('b');
    document.getElementById('to')!.append(select);
    trigger.focus();
    await userEvent.keyboard(' ');
    expect(content.hidden).toBe(false);
  });
});

describe('Select: option order', () => {
  it('is not sorted again while the options stay the same', async () => {
    const { content, trigger } = mount(LETTERS);
    await userEvent.click(trigger);
    const compare = vi.spyOn(Node.prototype, 'compareDocumentPosition');
    try {
      await userEvent.keyboard('{ArrowDown}{ArrowDown}{ArrowUp}{End}{Home}{PageDown}b');
      expect(highlighted(trigger)).toBe('b');
      expect(compare).not.toHaveBeenCalled();
    } finally {
      compare.mockRestore();
    }
    // An option added at the top is the first one from then on.
    content.insertAdjacentHTML('afterbegin', item('z', 'Zulu'));
    await userEvent.keyboard('{Home}');
    expect(highlighted(trigger)).toBe('z');
  });
});
