// `<sb-card>` and `<sb-badge>` style their own tag; the children are the host's.
import './test-setup.js';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { defineBadge } from './badge.js';
import { defineCard } from './card.js';
import { mountElement } from './elements.test.support.js';

beforeAll(() => {
  defineBadge();
  defineCard();
});
afterEach(() => document.body.replaceChildren());

describe.each(['sb-card', 'sb-badge'] as const)('<%s> children', (tag) => {
  it('leaves them alone while the host adds, changes and removes them', () => {
    const element = mountElement(tag, { tone: 'info' });
    const kept = document.createElement('b');
    element.append('text', kept);
    element.configuration = { tone: 'success' };
    expect([...element.childNodes].at(-1)).toBe(kept);
    element.textContent = 'replaced';
    element.configuration = { tone: 'warning' };
    expect(element.innerHTML).toBe('replaced');
    element.replaceChildren();
    element.configuration = {};
    expect(element.childNodes).toHaveLength(0);
  });
});

describe('<sb-card>', () => {
  it('is a card before it is configured, and swaps only its own classes', () => {
    const element = document.createElement('sb-card');
    element.className = 'p-6 mine';
    document.body.append(element);
    expect(element).toHaveClass('block', 'p-4', 'bg-surface', 'p-6', 'mine');
    element.configuration = { class: 'flex', size: 'sm', tone: 'info' };
    expect(element).toHaveClass('flex', 'p-3', 'bg-info-soft', 'p-6', 'mine');
    expect(element).not.toHaveClass('block');
    expect(element).not.toHaveClass('p-4');
    expect(element).not.toHaveClass('bg-surface');
  });
});

describe('<sb-badge>', () => {
  it('takes back the role and name it wrote, and never the host’s own', () => {
    const element = mountElement('sb-badge', { ariaLabel: '3 unread' });
    expect(element).toHaveAttribute('role', 'img');
    element.configuration = {};
    expect(element).not.toHaveAttribute('role');
    expect(element).not.toHaveAttribute('aria-label');
    element.setAttribute('role', 'note');
    element.configuration = { tone: 'info' };
    expect(element).toHaveAttribute('role', 'note');
  });
});
