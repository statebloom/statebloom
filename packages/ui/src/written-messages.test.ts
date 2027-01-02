// `sb-callout`, `sb-empty-state`, `sb-error-state` and `sb-item` around lines the author wrote
// (ADR-0041 §4, #1181): the lines stay where they are, and the tag is the box.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { defineCallout } from './callout.js';
import { defineEmptyState } from './empty-state.js';
import { defineErrorState } from './error-state.js';
import { defineItem } from './item.js';

beforeAll(() => {
  defineCallout('zw-callout');
  defineEmptyState('zw-empty-state');
  defineErrorState('zw-error-state');
  defineItem('zw-item');
});
afterEach(() => document.body.replaceChildren());

/** Write `markup` and wait for the renders it causes. */
async function write(markup: string): Promise<HTMLElement> {
  document.body.innerHTML = markup;
  await new Promise((done) => setTimeout(done));
  return document.body.firstElementChild as HTMLElement;
}

const heading = (name: string): string => `<h3 data-${name}-heading>Offline</h3>`;

describe.each([
  ['zw-callout', heading('callout')],
  ['zw-empty-state', heading('empty-state')],
  ['zw-error-state', '<p data-error-state-message>Offline</p>'],
  ['zw-item', heading('item')],
])('<%s> around written lines', (tag, line) => {
  it('keeps the line, shows its text once and styles the tag as the box', async () => {
    const element = await write(`<${tag}>${line}</${tag}>`);
    const written = element.querySelector('h3, p')!;
    expect(written.parentElement).toBe(element);
    expect(element.textContent.match(/Offline/g)).toHaveLength(1);
    expect(element.className).toContain('sb:[&:not([hidden])]:');
  });

  it('has no use for the text on the tag, and says so', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const attribute = tag === 'zw-error-state' ? 'message' : 'heading';
    const element = await write(`<${tag} ${attribute}="Other">${line}</${tag}>`);
    expect(element.textContent).not.toContain('Other');
    expect(warn.mock.calls.flat().join()).toContain(`has "${attribute}" set on the tag`);
    warn.mockRestore();
  });
});

describe('a written callout', () => {
  it('puts its spoken word before the lines and closes with its own button', async () => {
    const element = await write(
      `<zw-callout tone="warning" dismissible>${heading('callout')}</zw-callout>`
    );
    expect(element.firstElementChild!.textContent.trim()).toBe('Warning');
    element.querySelector('button')!.click();
    expect(element.hidden).toBe(true);
  });
});

describe('a written error state', () => {
  it('is the alert', async () => {
    const element = await write(
      '<zw-error-state><p data-error-state-message>Offline</p></zw-error-state>'
    );
    expect(element.getAttribute('role')).toBe('alert');
  });
});
