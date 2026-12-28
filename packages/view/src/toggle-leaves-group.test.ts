// A toggle moved out of its group must stop driving that group and work standalone.
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { defineToggleGroup, ToggleGroupElement } from './toggle-group.js';

beforeAll(() => defineToggleGroup('zw'));
afterEach(() => document.body.replaceChildren());

describe('a toggle moved out of its group', () => {
  it('stops driving the group it left and works standalone', () => {
    const group = document.createElement('zw-toggle-group') as ToggleGroupElement;
    group.setAttribute('type', 'multiple');
    group.innerHTML =
      '<zw-toggle value="bold">B</zw-toggle><zw-toggle value="italic">I</zw-toggle>';
    const groupChanges: unknown[] = [];
    group.addEventListener('change', (e) => {
      if (e.target === group) groupChanges.push(group.values);
    });
    document.body.append(group);
    const bold = group.querySelector<HTMLElement>('zw-toggle[value="bold"]')!;

    document.body.append(bold);
    bold.click();

    expect(group.values).toEqual([]);
    expect(groupChanges).toEqual([]);
    expect(bold.getAttribute('aria-pressed')).toBe('true');
    expect(bold.hasAttribute('data-toggle-item')).toBe(false);
  });
});
