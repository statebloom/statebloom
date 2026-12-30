// `<sb-card>` and `<sb-badge>` style their own tag; the children are the host's.
import './test-setup.js';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { defineBadge } from './badge.js';
import { defineCard } from './card.js';
import { mountElement, update } from './elements.test.support.js';

beforeAll(() => {
  defineBadge();
  defineCard();
});
afterEach(() => document.body.replaceChildren());

describe.each(['sb-card', 'sb-badge'] as const)('<%s> children', (tag) => {
  it('leaves them alone while the host adds, changes and removes them', async () => {
    const element = mountElement(tag, { tone: 'info' });
    const kept = document.createElement('b');
    element.append('text', kept);
    await update(element, { tone: 'success' });
    expect([...element.childNodes].at(-1)).toBe(kept);
    element.textContent = 'replaced';
    await update(element, { tone: 'warning' });
    expect(element.innerHTML).toBe('replaced');
    element.replaceChildren();
    await update(element, { tone: 'neutral' });
    expect(element.childNodes).toHaveLength(0);
  });
});

describe('<sb-card>', () => {
  it('is a card from the start, and swaps only its own classes', async () => {
    const element = document.createElement('sb-card');
    element.className = 'p-6 mine';
    document.body.append(element);
    expect(element).toHaveClass('sb:block', 'sb:p-4', 'sb:bg-surface', 'p-6', 'mine');
    element.setAttribute('size', 'sm');
    element.setAttribute('tone', 'info');
    await element.updateComplete;
    expect(element).toHaveClass('sb:block', 'sb:p-3', 'sb:bg-info-soft', 'p-6', 'mine');
    expect(element).not.toHaveClass('sb:p-4');
    expect(element).not.toHaveClass('sb:bg-surface');
  });
});

describe('<sb-badge>', () => {
  it('takes back the role and name it wrote, and never the host’s own', async () => {
    const element = mountElement('sb-badge', { label: '3 unread' });
    expect(element).toHaveAttribute('role', 'img');
    await update(element, { label: undefined });
    expect(element).not.toHaveAttribute('role');
    expect(element).not.toHaveAttribute('aria-label');
    element.setAttribute('role', 'note');
    await update(element, { tone: 'info' });
    expect(element).toHaveAttribute('role', 'note');
  });
});
