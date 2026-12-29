// What the docs say about a view with a shadow root and this package: the tokens of the page reach its
// template by themselves, the utility classes once it is given the stylesheet, and the samples of the
// "Shadow root and slots" page behave as the page says.
import './test-setup.js';
import { defineView, html, type ElementOf } from '@statebloom/view';
import { shadowRoot } from '@statebloom/view/shadow';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';

const file = await fetch(new URL('../styles.css', import.meta.url), {
  headers: { accept: 'text/css' },
});
const sheet = await file.text();

/** The samples. Vite resolves the glob: an import would put the example in this package's TypeScript
 * project. */
declare global {
  interface ImportMeta {
    glob(pattern: string, options: { readonly eager: true }): Readonly<Record<string, unknown>>;
  }
}
import.meta.glob('../../../examples/devtools-demo/src/docs/shadow-{field,view}.ts', {
  eager: true,
});

const page = new CSSStyleSheet();
beforeEach(() => {
  page.replaceSync(sheet);
  document.adoptedStyleSheets = [page];
});
afterEach(() => {
  document.adoptedStyleSheets = [];
  document.documentElement.removeAttribute('data-theme');
  document.body.replaceChildren();
});

const CLASSES =
  'sb:bg-accent-strong sb:text-accent-contrast sb:rounded-control sb:shadow-overlay sb:text-sm';
const define = (tag: `${string}-${string}`, styles: string) =>
  defineView({
    tag,
    shadow: shadowRoot({ styles }),
    state: () => ({}),
    template: () => html`<div class=${CLASSES}>Text</div>`,
  });
const Styled = define('styled-by-sheet', sheet);
const Bare = define('styled-by-nothing', 'div { color: var(--sb-accent-strong) }');

function lookOf(el: Element): Record<string, string> {
  const { backgroundColor, borderRadius, boxShadow, color, fontSize } = getComputedStyle(el);
  return { backgroundColor, borderRadius, boxShadow, color, fontSize };
}
const partOf = (el: ElementOf<typeof Styled>): Element => el.shadowRoot!.querySelector('div')!;

describe('a view with a shadow root', () => {
  it.each(['light', 'dark'])(
    'has the utilities of the sheet it is given, in the %s theme',
    (theme) => {
      document.documentElement.setAttribute('data-theme', theme);
      const outside = document.createElement('div');
      outside.className = CLASSES;
      const [styled, bare] = [new Styled(), new Bare()];
      document.body.append(outside, styled, bare);
      const look = lookOf(outside);
      expect(look['boxShadow']).not.toBe('none');
      expect(lookOf(partOf(styled))).toEqual(look);
      // Without it a class says nothing, and a token still does.
      expect(lookOf(partOf(bare))).toMatchObject({
        boxShadow: 'none',
        color: look['backgroundColor'],
      });
    }
  );
});

describe('the callout of the docs', () => {
  it('shows live children, toggles from the keyboard and tells the page with a state', async () => {
    const el = document.createElement('docs-notice');
    document.body.append(el);
    const body = el.shadowRoot!.querySelector<HTMLElement>('[part="body"]')!;
    const slot = body.querySelector('slot')!;
    expect(slot.assignedNodes()).toEqual([]);
    const text = document.createElement('p');
    el.append(text);
    expect(slot.assignedNodes()).toEqual([text]);

    const button = el.shadowRoot!.querySelector('button')!;
    button.focus();
    await userEvent.keyboard('{Enter}');
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(body.checkVisibility()).toBe(false);
    expect(el.matches(':state(closed)')).toBe(true);
    expect(getComputedStyle(el).borderTopStyle).toBe('dashed');
  });
});

describe('the field of the docs', () => {
  it('submits its form on Enter, after the change', async () => {
    const form = document.createElement('form');
    form.innerHTML = '<docs-code-field label="Code" name="code"></docs-code-field>';
    document.body.append(form);
    const heard: string[] = [];
    form.addEventListener('change', () => heard.push('change'));
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      heard.push(`submit ${String(new FormData(form).get('code'))}`);
    });
    form.querySelector<HTMLElement>('docs-code-field')!.focus();
    await userEvent.keyboard('ab{Enter}');
    await vi.waitFor(() => expect(heard).toEqual(['change', 'submit ab']));
  });
});
