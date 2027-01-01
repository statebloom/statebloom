// @vitest-environment happy-dom
// What the Templates page says each of its samples (./templates.ts) does.
import type { ElementOf } from '@statebloom/view';
import { afterEach, describe, expect, it } from 'vitest';
import { NameField, QuoteList, RowEditor, SaveButton, TagList } from './templates.js';

afterEach(() => {
  document.body.replaceChildren();
});

function mount<T extends Element>(tag: string): T {
  const el = document.createElement(tag) as unknown as T;
  document.body.append(el);
  return el;
}

describe('the Templates page samples', () => {
  it('binds text, a property, a boolean attribute and an event', () => {
    expect(customElements.get('docs-name-field')).toBe(NameField);
    const el = mount<HTMLElement>('docs-name-field');
    const button = () => el.querySelector('button')!;
    expect(button().disabled).toBe(true);
    const input = el.querySelector('input')!;
    input.value = 'Ada';
    input.dispatchEvent(new Event('input'));
    expect(button().disabled).toBe(false);
    button().click();
    expect(el.querySelector('p')?.textContent).toBe('Saved Ada');
  });

  it('renders a static list with map()', () => {
    const el = mount<ElementOf<typeof TagList>>('docs-tag-list');
    el.tags = ['a', 'b'];
    expect([...el.querySelectorAll('li')].map((li) => li.textContent)).toEqual(['a', 'b']);
  });

  it('keeps each row element with its key when the rows are reordered', () => {
    const el = mount<ElementOf<typeof RowEditor>>('docs-row-editor');
    const renamed: string[] = [];
    el.onRename = (id, title) => renamed.push(`${id}=${title}`);
    el.rows = [
      { id: 'a', title: 'First' },
      { id: 'b', title: 'Second' },
    ];
    const second = el.querySelectorAll('input')[1]!;
    el.rows = [
      { id: 'b', title: 'Second' },
      { id: 'a', title: 'First' },
    ];
    expect(el.querySelectorAll('input')[0]).toBe(second);
    second.value = 'Renamed';
    second.dispatchEvent(new Event('input'));
    expect(renamed).toEqual(['b=Renamed']);
  });

  it('updates the slots of the rows that change, and no other', () => {
    expect(customElements.get('docs-quote-list')).toBe(QuoteList);
    const el = mount<HTMLElement>('docs-quote-list');
    const rows = () => [...el.querySelectorAll('li')].map((li) => li.className);
    const [first, second] = el.querySelectorAll('button');
    first!.click();
    expect(rows()).toEqual(['selected', '']);
    second!.click();
    expect(rows()).toEqual(['', 'selected']);
  });

  it('composes the class attribute with cx', () => {
    const el = mount<ElementOf<typeof SaveButton>>('docs-save-button');
    expect(el.querySelector('button')?.className).toBe('btn');
    el.setAttribute('active', '');
    el.setAttribute('size', 'lg');
    expect(el.querySelector('button')?.className).toBe('btn btn--active btn--lg');
  });
});
