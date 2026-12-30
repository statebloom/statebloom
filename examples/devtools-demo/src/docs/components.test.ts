// @vitest-environment happy-dom
// What the "Defining components" page says each of its samples (./components.ts) does.
import { type ElementOf, html } from '@statebloom/view';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { InvoiceRow, Panel, reportRenderErrors, showMemberCard } from './components.js';

afterEach(() => {
  document.body.replaceChildren();
});

describe('the Defining components page samples', () => {
  it('takes an attribute, rich properties and renderable content, and emits its declared event', () => {
    const selected: string[] = [];
    const card = showMemberCard(document.body, (name) => selected.push(name));
    expect(card.querySelector('h3')?.textContent).toBe('Owner: Ada');
    expect(card.querySelector('p')?.textContent).toBe('admin, billing');
    expect(card.hasAttribute('member')).toBe(false);

    card.footer = html`<small>Joined 2024</small>`;
    expect(card.querySelector('small')?.textContent).toBe('Joined 2024');

    card.querySelector('button')!.click();
    expect(selected).toEqual(['Ada']);
  });

  it('moves the children written between its tags into the template, once', () => {
    expect(customElements.get('docs-panel')).toBe(Panel);
    const panel = document.createElement('docs-panel') as ElementOf<typeof Panel>;
    panel.setAttribute('heading', 'Profile');
    const edit = document.createElement('button');
    edit.textContent = 'Edit';
    panel.append(edit);
    document.body.append(panel);

    expect(panel.querySelector('section > h3')?.textContent).toBe('Profile');
    expect(panel.querySelector('section > button')).toBe(edit);

    panel.append(document.createElement('hr'));
    panel.setAttribute('heading', 'Account');
    expect(panel.querySelector('section > h3')?.textContent).toBe('Account');
    expect(panel.querySelector('section hr')).toBeNull();
  });

  it('shows the fallback while the template throws, and reports the error with the tag', () => {
    const print = vi.spyOn(console, 'error').mockImplementation(() => {});
    const reported: string[] = [];
    const stop = reportRenderErrors((_error, tag) => reported.push(tag));
    onTestFinished(() => {
      stop();
      print.mockRestore();
    });
    const row = new InvoiceRow();
    document.body.append(row);
    expect(row.textContent).toBe('This invoice cannot be shown.');
    expect(reported).toEqual(['docs-invoice-row']);

    row.invoice = { customer: { name: 'Ada' } };
    expect(row.textContent).toBe('Ada');
  });
});
