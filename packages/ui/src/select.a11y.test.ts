// Integration coverage: mounts the unmodified Select parts from `@statebloom/view/overlays` with the
// `select.ts` class functions applied through `class`, and checks that the composition leaves the
// primitive's roles, ARIA, custom states and keyboard untouched, and that every hook the class
// strings select off is present where they expect it. The module is styling only (see `select.ts`'s
// file header); `packages/view/src/overlays/select.a11y.test.ts` covers the primitive itself.
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { CompoundHostElement } from '@statebloom/view/primitives';
import { defineSelect, type SelectElement } from '@statebloom/view/overlays';
import { selectClass, selectContentClass, selectItemClass, selectTriggerClass } from './select.js';

beforeAll(() => {
  // Distinct prefix from the view package's own 'sb' registration.
  defineSelect('sb-styled');
});

afterEach(() => {
  document.body.replaceChildren();
});

interface Option {
  readonly disabled?: boolean;
  readonly label: string;
  readonly value: string;
}

const OPTIONS: readonly Option[] = [
  { label: 'Apple', value: 'apple' },
  { label: 'Pear', value: 'pear' },
  { disabled: true, label: 'Quince', value: 'quince' },
];

interface Mounted {
  readonly content: CompoundHostElement;
  readonly items: CompoundHostElement[];
  readonly root: SelectElement;
  readonly trigger: CompoundHostElement;
}

function mount(attributes: Readonly<Record<string, string>> = {}, styled = true): Mounted {
  const root = document.createElement('sb-styled-select') as SelectElement;
  if (styled) root.className = selectClass();
  for (const [name, value] of Object.entries(attributes)) root.setAttribute(name, value);
  const trigger = document.createElement('sb-styled-select-trigger') as CompoundHostElement;
  if (styled) trigger.className = selectTriggerClass();
  trigger.setAttribute('aria-label', 'Fruit');
  trigger.textContent = 'Choose a fruit';
  const content = document.createElement('sb-styled-select-content') as CompoundHostElement;
  if (styled) content.className = selectContentClass();
  content.setAttribute('aria-label', 'Fruit');
  for (const option of OPTIONS) {
    const item = document.createElement('sb-styled-select-item');
    if (styled) item.className = selectItemClass();
    item.setAttribute('value', option.value);
    if (option.disabled) item.setAttribute('disabled', '');
    item.textContent = option.label;
    content.append(item);
  }
  root.append(trigger, content);
  document.body.append(root);
  const items = Array.from(content.querySelectorAll<CompoundHostElement>('[role="option"]'));
  return { content, items, root, trigger };
}

const key = (target: HTMLElement, name: string): void =>
  void target.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: name }));

describe('select styling: roles, ARIA and custom states match the plain primitive', () => {
  it('a styled and a plain select expose the same attributes and states; only class differs', () => {
    const styled = mount({ value: 'pear' });
    const plain = mount({ value: 'pear' }, false);
    styled.trigger.click();
    plain.trigger.click();
    const pairs: ReadonlyArray<readonly [CompoundHostElement, CompoundHostElement]> = [
      [styled.trigger, plain.trigger],
      [styled.content, plain.content],
      ...styled.items.map((item, i) => [item, plain.items[i]!] as const),
    ];
    for (const [a, b] of pairs) {
      for (const attr of [
        'role',
        'aria-expanded',
        'aria-disabled',
        'aria-selected',
        'aria-multiselectable',
        'tabindex',
        'hidden',
        'data-highlighted',
      ]) {
        expect(a.getAttribute(attr)).toBe(b.getAttribute(attr));
      }
      for (const state of ['open', 'selected', 'disabled', 'placeholder']) {
        expect(a.hasCustomState(state)).toBe(b.hasCustomState(state));
      }
      expect(a.className).not.toBe('');
      expect(b.className).toBe('');
    }
  });

  it('open is :state(open) on the trigger and the content, which the ring and chevron select', () => {
    const { content, trigger } = mount();
    expect(trigger.hasCustomState('open')).toBe(false);
    expect(content.hidden).toBe(true);
    trigger.click();
    expect(trigger.hasCustomState('open')).toBe(true);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(content.hasCustomState('open')).toBe(true);
    expect(content.hidden).toBe(false);
    expect(trigger.className).toContain('sb:state-open:after:rotate-[225deg]');
  });

  it('the selected item carries :state(selected), which draws the check mark', () => {
    const { items } = mount({ value: 'pear' });
    expect(items[1]!.hasCustomState('selected')).toBe(true);
    expect(items[1]!.getAttribute('aria-selected')).toBe('true');
    expect(items[0]!.hasCustomState('selected')).toBe(false);
    expect(items[1]!.className).toContain('sb:state-selected:before:border-r-2');
  });

  it('the keyboard highlight is the data-highlighted attribute the item mirrors', () => {
    const { items, trigger } = mount();
    trigger.focus();
    key(trigger, 'ArrowDown');
    const highlighted = items.filter((item) => item.hasAttribute('data-highlighted'));
    expect(highlighted).toHaveLength(1);
    expect(trigger.getAttribute('aria-activedescendant')).toBe(highlighted[0]!.id);
    expect(highlighted[0]!.className).toContain('sb:data-[highlighted]:bg-accent-soft');
  });

  it('a highlighted disabled item carries both :state(disabled) and data-highlighted', () => {
    const { items, trigger } = mount();
    expect(items[2]!.hasCustomState('disabled')).toBe(true);
    trigger.focus();
    key(trigger, 'ArrowDown');
    key(trigger, 'End');
    expect(items[2]!.hasAttribute('data-highlighted')).toBe(true);
  });

  it('a disabled Root or fieldset is :state(disabled) on the trigger', () => {
    const { trigger } = mount({ disabled: '' });
    expect(trigger.hasCustomState('disabled')).toBe(true);
    expect(trigger.className).toContain('sb:state-disabled:text-text-muted');
    const fieldset = document.createElement('fieldset');
    fieldset.disabled = true;
    document.body.append(fieldset);
    const other = mount();
    fieldset.append(other.root);
    expect(other.trigger.hasCustomState('disabled')).toBe(true);
  });

  it('an unselected trigger is :state(placeholder), which takes the soft colour', () => {
    const { items, trigger } = mount();
    expect(trigger.hasCustomState('placeholder')).toBe(true);
    expect(trigger.className).toContain('sb:state-placeholder:text-text-soft');
    trigger.click();
    items[0]!.click();
    expect(trigger.hasCustomState('placeholder')).toBe(false);
  });
});

describe('select styling: behaviour is the primitive’s', () => {
  it('adds no focusable element: the trigger is the only focusable node of the select', () => {
    const { root, trigger } = mount();
    const focusable = root.querySelectorAll('button, input, a[href], [tabindex]');
    expect(Array.from(focusable)).toEqual([trigger]);
    expect(trigger.className).toContain('sb:focus-visible:ring-focus');
  });

  it('single: clicking an item selects it and closes', () => {
    const { content, items, root, trigger } = mount();
    trigger.click();
    items[1]!.click();
    expect(root.value).toBe('pear');
    expect(content.hidden).toBe(true);
  });

  it('multiple: items toggle and the list stays open', () => {
    const { content, items, root, trigger } = mount({ multiple: '' });
    trigger.click();
    items[0]!.click();
    items[1]!.click();
    expect(root.values).toEqual(['apple', 'pear']);
    expect(content.hidden).toBe(false);
  });

  it('a disabled item rejects selection', () => {
    const { items, root, trigger } = mount();
    trigger.click();
    items[2]!.click();
    expect(root.value).toBe('');
  });

  it('Escape closes the open list', () => {
    const { content, trigger } = mount();
    trigger.click();
    key(trigger, 'Escape');
    expect(content.hidden).toBe(true);
  });
});
