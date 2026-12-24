// `<sb-item>`, `<sb-data-list>` and `<sb-empty-state>` take DOM elements for their rich regions, so a
// host without lit-html can fill them and keep updating what it passed.
import './test-setup.js';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
import { html } from '@statebloom/view/view';
import { defineDataList } from './data-list.js';
import { mountElement } from './elements.test.support.js';
import { defineEmptyState } from './emptyState.js';
import { defineItem } from './item.js';

beforeAll(() => {
  defineDataList();
  defineEmptyState();
  defineItem();
});
afterEach(() => document.body.replaceChildren());

function actionButton(label: string) {
  const button = document.createElement('button');
  button.textContent = label;
  const onClick = vi.fn();
  button.addEventListener('click', onClick);
  return { button, onClick };
}

describe('<sb-item>', () => {
  it('places the host’s elements and keeps their listeners and focus through an update', async () => {
    const { button, onClick } = actionButton('Edit');
    const heading = document.createElement('h4');
    heading.textContent = 'Report';
    const element = mountElement('sb-item', {
      actions: button,
      description: 'Updated yesterday',
      title: heading,
    });
    await userEvent.click(button);
    expect(onClick).toHaveBeenCalledTimes(1);
    button.focus();
    heading.textContent = 'Quarterly report';
    element.configuration = { actions: button, description: 'Updated now', title: heading };
    expect(document.activeElement).toBe(button);
    expect(element.textContent.replaceAll(/\s+/g, ' ').trim()).toBe(
      'Quarterly report Updated now Edit'
    );
  });

  it('drops a region the new configuration leaves out', () => {
    const { button } = actionButton('Edit');
    const element = mountElement('sb-item', { actions: button, media: 'MO', title: 'Maya' });
    element.configuration = { title: 'Maya' };
    expect(element.textContent.trim()).toBe('Maya');
    expect(button.isConnected).toBe(false);
  });
});

describe('<sb-data-list>', () => {
  it('takes strings, elements and templates as values', () => {
    const link = document.createElement('a');
    link.href = '#maya';
    link.textContent = 'maya@example.com';
    const element = mountElement('sb-data-list', {
      items: [{ term: 'Contact', values: ['+1 555-0100', link, html`<b>preferred</b>`] }],
    });
    const values = [...element.querySelectorAll('dl > dd')];
    expect(values.map((value) => value.textContent)).toEqual([
      '+1 555-0100',
      'maya@example.com',
      'preferred',
    ]);
    expect(values[1]!.firstElementChild).toBe(link);
  });
});

describe('<sb-empty-state>', () => {
  it('shows the host’s action under a heading of the asked level', async () => {
    const { button, onClick } = actionButton('Clear filters');
    const element = mountElement('sb-empty-state', {
      action: button,
      headingLevel: 2,
      title: 'No matches',
    });
    expect(element.querySelector('h2')!.textContent).toBe('No matches');
    await userEvent.click(button);
    expect(onClick).toHaveBeenCalledTimes(1);
  });
});
